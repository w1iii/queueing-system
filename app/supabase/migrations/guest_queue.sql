-- Apply after staff_window_sessions.sql. No Supabase Auth user is needed for a guest.
begin;

alter table services add column public_slug text unique
  check (public_slug in ('students-account', 'business-office'));
update services set public_slug = case name
  when 'Student Accounts' then 'students-account'
  when 'Business Office' then 'business-office'
end where name in ('Student Accounts', 'Business Office');

create table guest_sessions (
  id uuid primary key default gen_random_uuid(),
  secret_hash text not null unique check (secret_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default (now() + interval '7 days')
);
alter table guest_sessions enable row level security;
revoke all on guest_sessions from public, anon, authenticated;
grant select, insert on guest_sessions to service_role;

alter table tickets
  alter column student_id drop not null,
  add column guest_session_id uuid references guest_sessions(id),
  add column guest_label text,
  add constraint ticket_has_one_owner check (
    (student_id is not null and guest_session_id is null and guest_label is null)
    or (student_id is null and guest_session_id is not null
      and guest_label is not null and char_length(btrim(guest_label)) between 1 and 80
      and guest_label !~ '[[:cntrl:]]')
  );
create unique index one_active_guest_ticket on tickets (guest_session_id, service_id, date)
  where guest_session_id is not null and status in ('waiting', 'serving');
create index guest_ticket_owner on tickets (guest_session_id) where guest_session_id is not null;

-- Both entry points use exactly the same allocator and lock ordering.
create function issue_queue_ticket(
  p_service int, p_student text, p_token uuid, p_created_by uuid,
  p_guest uuid, p_label text
) returns bigint language plpgsql set search_path = public as $$
declare
  v_date date := today_manila();
  v_open boolean;
  v_existing tickets%rowtype;
  v_number int;
  v_id bigint;
begin
  perform pg_advisory_xact_lock(1792401, hashtext(p_token::text));
  perform pg_advisory_xact_lock(p_service);

  select * into v_existing from tickets where token = p_token;
  if found then
    if v_existing.student_id is distinct from p_student
       or v_existing.guest_session_id is distinct from p_guest
       or v_existing.guest_label is distinct from p_label
       or v_existing.service_id is distinct from p_service then
      raise exception 'token_conflict';
    end if;
    return v_existing.id;
  end if;

  select is_open into v_open from services where id = p_service for share;
  if not found then raise exception 'invalid_service'; end if;

  if p_guest is not null then
    select id into v_id from tickets
      where guest_session_id = p_guest and service_id = p_service
        and date = v_date and status in ('waiting', 'serving');
    -- Recover the active ticket even if the browser lost the original retry token.
    if found then return v_id; end if;
  end if;
  if not v_open then raise exception 'office_closed'; end if;

  if p_student is not null and exists (
    select 1 from tickets where student_id = p_student and service_id = p_service
      and date = v_date and status in ('waiting', 'serving')
  ) then
    raise exception 'already_queued';
  end if;

  insert into daily_queues (service_id, date, last_number)
  values (p_service, v_date, 1)
  on conflict (service_id, date)
  do update set last_number = daily_queues.last_number + 1
  returning last_number into v_number;

  insert into tickets (service_id, date, number, student_id, token, created_by, guest_session_id, guest_label)
  values (p_service, v_date, v_number, p_student, p_token, p_created_by, p_guest, p_label)
  returning id into v_id;

  if p_created_by is not null then
    insert into audit_logs (user_id, action, ticket_id) values (p_created_by, 'manual_add', v_id);
  end if;
  perform assign_waiting(p_service);
  return v_id;
end $$;

create or replace function create_ticket(
  p_service int, p_student text, p_token uuid, p_created_by uuid default null
) returns table (out_id bigint, out_number int, out_status text, out_window int, out_ahead int)
language plpgsql set search_path = public as $$
declare v_ticket bigint;
begin
  if p_created_by is not null then perform assert_staff(p_created_by, p_service); end if;
  v_ticket := issue_queue_ticket(
    p_service, p_student, p_token, p_created_by, null, null
  );
  return query select * from ticket_info(v_ticket);
end $$;

-- With nullable student_id, comparisons must still reject guest-owned tickets here.
create or replace function cancel_ticket(p_ticket bigint, p_student text)
returns void language plpgsql set search_path = public as $$
declare
  t tickets%rowtype;
  v_service int;
begin
  select service_id into v_service from tickets where id = p_ticket;
  if not found then raise exception 'ticket_not_found'; end if;
  perform pg_advisory_xact_lock(v_service);
  select * into t from tickets where id = p_ticket for update;
  if not found or p_student is null or t.student_id is distinct from p_student then
    raise exception 'ticket_not_found';
  end if;
  if t.status <> 'waiting' then raise exception 'cannot_cancel'; end if;
  update tickets set status = 'cancelled', finished_at = now() where id = p_ticket;
end $$;

-- Active list if p_ticket is null; otherwise the owner's receipt, including terminal states.
create function guest_ticket_snapshot(p_guest uuid, p_ticket bigint)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id::text,
    'serviceId', t.service_id,
    'office', s.public_slug,
    'label', t.guest_label,
    'number', t.number,
    'status', case when t.date < today_manila() and t.status in ('waiting', 'serving')
                   then 'expired' else t.status end,
    'window', case when t.date = today_manila() and t.status = 'serving' then w.number end,
    'ahead', case when t.date = today_manila() and t.status = 'waiting' then (
      select count(*) from tickets a
       where a.service_id = t.service_id and a.date = t.date
         and a.status = 'waiting' and a.number < t.number
    ) end
  ) order by t.id desc), '[]'::jsonb)
  from guest_sessions g
  join tickets t on t.guest_session_id = g.id
  join services s on s.id = t.service_id
  left join windows w on w.id = t.window_id
  where g.id = p_guest and g.expires_at > now()
    and (case when p_ticket is null then
      t.date = today_manila() and t.status in ('waiting', 'serving')
    else t.id = p_ticket end)
$$;

create function create_guest_ticket(p_office text, p_guest uuid, p_label text, p_token uuid)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_service int;
  v_ticket bigint;
begin
  if not exists (select 1 from guest_sessions where id = p_guest and expires_at > now()) then
    raise exception 'guest_session_required';
  end if;
  if p_label is null or char_length(btrim(p_label)) not between 1 and 80
     or p_label ~ '[[:cntrl:]]' then
    raise exception 'invalid_guest_label';
  end if;
  select id into v_service from services where public_slug = p_office;
  if not found then raise exception 'invalid_service'; end if;
  v_ticket := issue_queue_ticket(v_service, null, p_token, null, p_guest, btrim(p_label));
  return guest_ticket_snapshot(p_guest, v_ticket) -> 0;
end $$;

create function public_queue_offices()
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'serviceId', s.id,
    'office', s.public_slug,
    'isOpen', s.is_open,
    'waitingCount', (select count(*) from tickets t
      where t.service_id = s.id and t.date = today_manila() and t.status = 'waiting'),
    'serving', (select coalesce(jsonb_agg(jsonb_build_object(
        'window', w.number, 'number', t.number
      ) order by w.number), '[]'::jsonb)
      from windows w join tickets t on t.id = w.current_ticket_id
      where w.service_id = s.id and w.status = 'busy' and t.service_id = s.id
        and t.window_id = w.id and t.date = today_manila() and t.status = 'serving')
  ) order by s.id), '[]'::jsonb)
  from services s where s.public_slug is not null
$$;

-- The browser only sees the service ID and revision, never the row that changed.
create table queue_revisions (
  service_id int primary key references services(id) on delete cascade,
  revision bigint not null default 1
);
alter table queue_revisions enable row level security;
revoke all on queue_revisions from public, anon, authenticated;
grant select on queue_revisions to anon, authenticated;
create policy "public queue revisions" on queue_revisions for select to anon, authenticated using (true);
alter publication supabase_realtime add table queue_revisions;

create function mark_queue_revision()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_service int;
begin
  if tg_table_name = 'services' then
    v_service := new.id;
  elsif tg_table_name = 'window_occupancies' then
    select service_id into v_service from windows where id = coalesce(new.window_id, old.window_id);
  else
    v_service := coalesce(new.service_id, old.service_id);
  end if;
  if v_service is not null then
    -- Do not recreate a revision after its parent was cascade-deleted.
    insert into queue_revisions (service_id)
    select id from services where id = v_service
    on conflict (service_id) do update set revision = queue_revisions.revision + 1;
  end if;
  return null;
end $$;

create trigger ticket_queue_revision after insert or update or delete on tickets
  for each row execute function mark_queue_revision();
create trigger window_queue_revision after insert or update or delete on windows
  for each row execute function mark_queue_revision();
create trigger service_queue_revision after insert or update on services
  for each row execute function mark_queue_revision();
create trigger occupancy_queue_revision after insert or delete on window_occupancies
  for each row execute function mark_queue_revision();

revoke execute on function issue_queue_ticket(int,text,uuid,uuid,uuid,text),
  guest_ticket_snapshot(uuid,bigint), create_guest_ticket(text,uuid,text,uuid),
  public_queue_offices(), mark_queue_revision() from public, anon, authenticated;
grant execute on function issue_queue_ticket(int,text,uuid,uuid,uuid,text),
  guest_ticket_snapshot(uuid,bigint), create_guest_ticket(text,uuid,text,uuid),
  public_queue_offices() to service_role;

-- Preserve staff response fields and authorization; add a separate unverified label.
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
        'id', t.id::text, 'number', t.number, 'studentId', t.student_id, 'guestLabel', t.guest_label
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
        'number', t.number, 'studentId', t.student_id, 'guestLabel', t.guest_label
      ) order by t.number), '[]')
      into v_up_next from (
        select number, student_id, guest_label from tickets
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

notify pgrst, 'reload schema';
commit;
