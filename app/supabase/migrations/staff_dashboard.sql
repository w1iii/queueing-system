-- Apply after queue_route_rpcs.sql.
begin;

alter table staff add column display_name text
  check (char_length(btrim(display_name)) between 1 and 100);

-- Keep staff ownership separate from the publicly readable window status.
create table window_occupancies (
  window_id bigint primary key references windows(id) on delete cascade,
  user_id uuid not null unique references staff(user_id) on delete cascade
);
alter table window_occupancies enable row level security;
revoke all on window_occupancies from public, anon, authenticated;
grant select, insert, delete on window_occupancies to service_role;

-- One read snapshot for private dashboard and console data.
create function staff_queue_snapshot(p_user uuid, p_service int, p_window bigint)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  actor staff%rowtype;
  office services%rowtype;
  v_service int := p_service;
  v_claim bigint;
  v_windows jsonb;
  v_waiting int;
  v_up_next jsonb := '[]'::jsonb;
  v_offices jsonb := '[]'::jsonb;
begin
  select * into actor from staff where user_id = p_user and is_active;
  if not found or (actor.role = 'staff' and actor.service_id is null) then
    raise exception 'not_staff';
  end if;

  if p_window is not null then
    select service_id into v_service from windows where id = p_window;
    if not found then raise exception 'window_not_found'; end if;
  elsif actor.role = 'admin' then
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]')
    into v_offices from services;
  else
    v_service := coalesce(v_service, actor.service_id);
  end if;

  if actor.role = 'staff' and actor.service_id is distinct from v_service then
    raise exception 'forbidden';
  end if;

  if v_service is not null then
    select * into office from services where id = v_service;
    if not found then raise exception 'invalid_service'; end if;
    select window_id into v_claim from window_occupancies where user_id = p_user;

    select coalesce(jsonb_agg(jsonb_build_object(
      'id', w.id::text,
      'number', w.number,
      'status', w.status,
      'occupied', (o.user_id is not null or w.status = 'busy'),
      'manager', manager.display_name,
      'isMine', (o.user_id is not distinct from p_user),
      'canOccupy', (office.is_open and o.user_id is null and w.status <> 'busy'
                    and v_claim is null and allowed.at_window),
      'canServe', (o.user_id is not distinct from p_user
                   or (o.user_id is null and w.status = 'busy' and allowed.at_window)),
      'ticket', case when t.id is not null then jsonb_build_object(
        'id', t.id::text, 'number', t.number, 'studentId', t.student_id
      ) end
    ) order by w.number), '[]')
    into v_windows
    from windows w
    left join window_occupancies o on o.window_id = w.id
    left join staff manager on manager.user_id = o.user_id
    left join tickets t on t.id = w.current_ticket_id and t.status = 'serving'
    cross join lateral (select actor.role = 'admin' or actor.window_id is null
                              or actor.window_id = w.id as at_window) allowed
    where w.service_id = v_service and (p_window is null or w.id = p_window);

    select count(*)::int into v_waiting from tickets
    where service_id = v_service and date = today_manila() and status = 'waiting';

    if p_window is not null then
      select coalesce(jsonb_agg(jsonb_build_object(
        'number', t.number, 'studentId', t.student_id
      ) order by t.number), '[]')
      into v_up_next from (
        select number, student_id from tickets
        where service_id = v_service and date = today_manila() and status = 'waiting'
        order by number limit 3
      ) t;
    end if;
  end if;

  return jsonb_build_object(
    'displayName', actor.display_name,
    'role', actor.role,
    'offices', v_offices,
    'office', case when v_service is not null then jsonb_build_object(
      'id', office.id, 'name', office.name, 'isOpen', office.is_open,
      'windows', v_windows, 'waitingCount', v_waiting, 'upNext', v_up_next
    ) end
  );
end $$;

-- Every mutation locks the office before the window. Recheck claim ownership
-- under that lock; a stale console must not act on someone else's window.
create function lock_staff_window(p_window bigint, p_user uuid, p_require_claim boolean)
returns windows language plpgsql set search_path = public as $$
declare
  w windows%rowtype;
  v_service int;
  v_owner uuid;
begin
  select service_id into v_service from windows where id = p_window;
  if not found then raise exception 'window_not_found'; end if;
  perform pg_advisory_xact_lock(v_service);
  select * into w from windows where id = p_window for update;
  if not found then raise exception 'window_not_found'; end if;
  perform assert_staff(p_user, w.service_id, p_window);

  select user_id into v_owner from window_occupancies where window_id = p_window;
  if (v_owner is not null or p_require_claim) and v_owner is distinct from p_user then
    raise exception 'window_not_owned';
  end if;
  return w;
end $$;

create function occupy_window(p_window bigint, p_user uuid) returns void
language plpgsql set search_path = public as $$
declare
  w windows%rowtype;
begin
  w := lock_staff_window(p_window, p_user, false);
  if exists (select 1 from window_occupancies where window_id = p_window) then return; end if;
  if w.status = 'busy' then raise exception 'window_busy'; end if;
  if not exists (select 1 from services where id = w.service_id and is_open) then
    raise exception 'office_closed';
  end if;

  insert into window_occupancies (window_id, user_id) values (p_window, p_user)
  on conflict (user_id) do nothing;
  if not found then raise exception 'already_occupying'; end if;
  update windows set status = 'available', updated_at = now() where id = p_window;
  insert into audit_logs (user_id, action, details)
  values (p_user, 'window_occupied', jsonb_build_object('window_id', p_window));
end $$;

create function vacate_window(p_window bigint, p_user uuid) returns void
language plpgsql set search_path = public as $$
declare
  w windows%rowtype;
begin
  w := lock_staff_window(p_window, p_user, true);
  if w.status = 'busy' then raise exception 'window_busy'; end if;
  delete from window_occupancies where window_id = p_window;
  update windows set status = 'closed', updated_at = now() where id = p_window;
  insert into audit_logs (user_id, action, details)
  values (p_user, 'window_vacated', jsonb_build_object('window_id', p_window));
end $$;

create function call_next_window(p_window bigint, p_user uuid) returns void
language plpgsql set search_path = public as $$
declare
  w windows%rowtype;
  t tickets%rowtype;
begin
  w := lock_staff_window(p_window, p_user, true);
  if w.status = 'busy' then raise exception 'window_busy'; end if;
  if w.status = 'closed' then raise exception 'window_paused'; end if;
  if not exists (select 1 from services where id = w.service_id and is_open) then
    raise exception 'office_closed';
  end if;

  select * into t from tickets
  where service_id = w.service_id and date = today_manila() and status = 'waiting'
  order by number limit 1 for update;
  if not found then raise exception 'no_waiting_tickets'; end if;

  update tickets set status = 'serving', window_id = p_window, called_at = now() where id = t.id;
  update windows set status = 'busy', current_number = t.number,
    current_ticket_id = t.id, updated_at = now() where id = p_window;
  insert into audit_logs (user_id, action, ticket_id) values (p_user, 'call_next', t.id);
end $$;

-- Legacy open counters still auto-dispatch; claimed counters are manual.
create or replace function assign_waiting(p_service int) returns void
language plpgsql set search_path = public as $$
declare
  v_window bigint;
  v_ticket bigint;
  v_number int;
begin
  perform pg_advisory_xact_lock(p_service);
  loop
    select w.id into v_window from windows w
    where w.service_id = p_service and w.status = 'available'
      and not exists (select 1 from window_occupancies o where o.window_id = w.id)
    order by w.number limit 1 for update;
    exit when not found;

    select id, number into v_ticket, v_number from tickets
    where service_id = p_service and date = today_manila() and status = 'waiting'
    order by number limit 1 for update;
    exit when not found;

    update tickets set status = 'serving', window_id = v_window, called_at = now() where id = v_ticket;
    update windows set status = 'busy', current_number = v_number,
      current_ticket_id = v_ticket, updated_at = now() where id = v_window;
  end loop;
end $$;

drop function set_window_status(bigint, uuid, text);
create function set_window_status(
  p_window bigint, p_user uuid, p_status text, p_require_claim boolean default false
) returns void language plpgsql set search_path = public as $$
declare
  w windows%rowtype;
begin
  if p_status is null or p_status not in ('available', 'closed') then
    raise exception 'invalid_status';
  end if;
  w := lock_staff_window(p_window, p_user, p_require_claim);
  if w.status = 'busy' then raise exception 'window_busy'; end if;
  if p_status = 'available'
     and not exists (select 1 from services where id = w.service_id and is_open) then
    raise exception 'office_closed';
  end if;

  update windows set status = p_status, updated_at = now() where id = p_window;
  insert into audit_logs (user_id, action, details)
  values (p_user, 'window_' || p_status, jsonb_build_object('window_id', p_window));

  if p_status = 'available'
     and not exists (select 1 from window_occupancies where window_id = p_window) then
    perform assign_waiting(w.service_id);
  end if;
end $$;

create or replace function release_window(p_window bigint, p_user uuid, p_action text, p_ticket bigint)
returns void language plpgsql set search_path = public as $$
declare
  w windows%rowtype;
begin
  if p_action is null or p_action not in ('done', 'skip') then raise exception 'invalid_action'; end if;
  w := lock_staff_window(p_window, p_user, false);
  if w.current_ticket_id is null then raise exception 'no_active_ticket'; end if;
  if w.current_ticket_id is distinct from p_ticket then raise exception 'ticket_changed'; end if;

  update tickets set status = case p_action when 'done' then 'done' else 'skipped' end,
    finished_at = now() where id = p_ticket;
  update windows set status = 'available', current_ticket_id = null, updated_at = now() where id = p_window;
  insert into audit_logs (user_id, action, ticket_id) values (p_user, p_action, p_ticket);

  if not exists (select 1 from window_occupancies where window_id = p_window) then
    perform assign_waiting(w.service_id);
  end if;
end $$;

create or replace function recall_window(p_window bigint, p_user uuid, p_ticket bigint)
returns void language plpgsql set search_path = public as $$
declare
  w windows%rowtype;
  v_called timestamptz;
  v_now timestamptz;
begin
  w := lock_staff_window(p_window, p_user, false);
  if w.current_ticket_id is null then raise exception 'no_active_ticket'; end if;
  if w.current_ticket_id is distinct from p_ticket then raise exception 'ticket_changed'; end if;

  select called_at into v_called from tickets where id = p_ticket;
  v_now := clock_timestamp();
  if v_called > v_now - interval '10 seconds' then raise exception 'recall_too_soon'; end if;

  update tickets set called_at = v_now where id = p_ticket;
  update windows set updated_at = v_now where id = p_window;
  insert into audit_logs (user_id, action, ticket_id) values (p_user, 'recall', p_ticket);
end $$;

create or replace function daily_reset() returns void language plpgsql set search_path = public as $$
declare
  v_service int;
begin
  for v_service in select id from services order by id loop
    perform pg_advisory_xact_lock(v_service);
    update tickets set status = 'cancelled', finished_at = now()
    where service_id = v_service and date < today_manila() and status in ('waiting', 'serving');
    -- If this job runs late, do not drop a ticket already being served today.
    update windows w set status = 'closed', current_ticket_id = null,
      current_number = 0, updated_at = now()
    where w.service_id = v_service and not exists (
      select 1 from tickets t where t.id = w.current_ticket_id
        and t.date = today_manila() and t.status = 'serving'
    );
    delete from window_occupancies o using windows w
    where o.window_id = w.id and w.service_id = v_service and w.status = 'closed';
  end loop;
  delete from rate_limits where window_start < now() - interval '1 day';
end $$;

revoke execute on function
  staff_queue_snapshot(uuid, int, bigint),
  lock_staff_window(bigint, uuid, boolean), occupy_window(bigint, uuid),
  vacate_window(bigint, uuid), call_next_window(bigint, uuid),
  set_window_status(bigint, uuid, text, boolean)
from public, anon, authenticated;

grant execute on function
  staff_queue_snapshot(uuid, int, bigint),
  lock_staff_window(bigint, uuid, boolean), occupy_window(bigint, uuid),
  vacate_window(bigint, uuid), call_next_window(bigint, uuid),
  set_window_status(bigint, uuid, text, boolean)
to service_role;

notify pgrst, 'reload schema';
commit;
