-- Apply after staff_dashboard.sql. The existing unique user_id constraint
-- in window_occupancies is the one-session rule, including across offices.
begin;

create or replace function staff_queue_snapshot(p_user uuid, p_service int, p_window bigint)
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
  select window_id into v_claim from window_occupancies where user_id = p_user;

  if p_window is not null then
    select service_id into v_service from windows where id = p_window;
    if not found then raise exception 'window_not_found'; end if;
    perform assert_staff(p_user, v_service, p_window);
    if v_claim is distinct from p_window then raise exception 'forbidden'; end if;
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

    select coalesce(jsonb_agg(jsonb_build_object(
      'id', w.id::text,
      'number', w.number,
      'status', w.status,
      'occupied', o.user_id is not null,
      'manager', manager.display_name,
      'isMine', o.user_id is not distinct from p_user,
      'canOccupy', (o.user_id is null and v_claim is null
                    and (office.is_open or w.status = 'busy')
                    and (actor.role = 'admin' or actor.window_id is null or actor.window_id = w.id)),
      'canServe', o.user_id is not distinct from p_user,
      'ticket', case when t.id is not null then jsonb_build_object(
        'id', t.id::text, 'number', t.number, 'studentId', t.student_id
      ) end
    ) order by w.number), '[]')
    into v_windows
    from windows w
    left join window_occupancies o on o.window_id = w.id
    left join staff manager on manager.user_id = o.user_id
    left join tickets t on t.id = w.current_ticket_id and t.status = 'serving'
      and t.window_id = w.id and t.service_id = w.service_id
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
    'activeWindowId', v_claim::text,
    'offices', v_offices,
    'office', case when v_service is not null then jsonb_build_object(
      'id', office.id, 'name', office.name, 'isOpen', office.is_open,
      'windows', v_windows, 'waitingCount', v_waiting, 'upNext', v_up_next
    ) end
  );
end $$;

create or replace function occupy_window(p_window bigint, p_user uuid) returns void
language plpgsql set search_path = public as $$
declare
  w windows%rowtype;
begin
  w := lock_staff_window(p_window, p_user, false);
  if exists (select 1 from window_occupancies where window_id = p_window) then return; end if;
  -- Let staff take over a ticket that was dispatched before anyone claimed its window.
  if w.status <> 'busy'
     and not exists (select 1 from services where id = w.service_id and is_open) then
    raise exception 'office_closed';
  end if;

  insert into window_occupancies (window_id, user_id) values (p_window, p_user)
  on conflict (user_id) do nothing;
  if not found then raise exception 'already_occupying'; end if;
  if w.status <> 'busy' then
    update windows set status = 'available', updated_at = now() where id = p_window;
  end if;
  insert into audit_logs (user_id, action, details)
  values (p_user, 'window_occupied', jsonb_build_object('window_id', p_window));
end $$;

create or replace function release_window(p_window bigint, p_user uuid, p_action text, p_ticket bigint)
returns void language plpgsql set search_path = public as $$
declare
  w windows%rowtype;
begin
  if p_action is null or p_action not in ('done', 'skip') then raise exception 'invalid_action'; end if;
  w := lock_staff_window(p_window, p_user, true);
  if w.current_ticket_id is null then raise exception 'no_active_ticket'; end if;
  if w.current_ticket_id is distinct from p_ticket then raise exception 'ticket_changed'; end if;

  update tickets set status = case p_action when 'done' then 'done' else 'skipped' end,
    finished_at = now() where id = p_ticket and status = 'serving'
    and window_id = w.id and service_id = w.service_id;
  if not found then raise exception 'ticket_changed'; end if;
  update windows set status = 'available', current_ticket_id = null, current_number = 0,
    updated_at = now() where id = p_window;
  insert into audit_logs (user_id, action, ticket_id) values (p_user, p_action, p_ticket);
end $$;

create or replace function recall_window(p_window bigint, p_user uuid, p_ticket bigint)
returns void language plpgsql set search_path = public as $$
declare
  w windows%rowtype;
  v_called timestamptz;
  v_now timestamptz;
begin
  w := lock_staff_window(p_window, p_user, true);
  if w.current_ticket_id is null then raise exception 'no_active_ticket'; end if;
  if w.current_ticket_id is distinct from p_ticket then raise exception 'ticket_changed'; end if;

  select called_at into v_called from tickets where id = p_ticket and status = 'serving'
    and window_id = w.id and service_id = w.service_id for update;
  if not found then raise exception 'ticket_changed'; end if;
  v_now := clock_timestamp();
  if v_called > v_now - interval '10 seconds' then raise exception 'recall_too_soon'; end if;

  update tickets set called_at = v_now where id = p_ticket;
  update windows set updated_at = v_now where id = p_window;
  insert into audit_logs (user_id, action, ticket_id) values (p_user, 'recall', p_ticket);
end $$;

notify pgrst, 'reload schema';
commit;
