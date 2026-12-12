-- Apply after guest_queue.sql. A paused intake does not close any windows.
begin;

alter table services add column joins_paused boolean not null default false;

create table queue_notices (
  id bigint generated always as identity primary key,
  service_id int references services(id) on delete cascade,
  message text not null check (
    char_length(btrim(message)) between 1 and 240 and message !~ '[[:cntrl:]]'
  ),
  published_at timestamptz not null default now(),
  cleared_at timestamptz
);
-- Null scope is a campus-wide notice.
create unique index one_active_queue_notice_per_scope
  on queue_notices (service_id) nulls not distinct where cleared_at is null;
alter table queue_notices enable row level security;
revoke all on queue_notices from public, anon, authenticated;
grant select, insert, update on queue_notices to service_role;

create function assert_queue_admin(p_user uuid) returns void
language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from staff where user_id = p_user and is_active and role = 'admin') then
    raise exception 'forbidden';
  end if;
end $$;

create function active_queue_notices(p_public_only boolean) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', n.id::text, 'serviceId', n.service_id,
    'message', n.message, 'publishedAt', n.published_at
  ) order by n.id desc), '[]'::jsonb)
  from queue_notices n
  left join services s on s.id = n.service_id
  where n.cleared_at is null
    and (not p_public_only or n.service_id is null or s.public_slug is not null)
$$;

create function admin_queue_controls(p_user uuid) returns jsonb
language plpgsql stable set search_path = public as $$
begin
  perform assert_queue_admin(p_user);
  return jsonb_build_object(
    'notices', active_queue_notices(false),
    'pausedServiceIds', (select coalesce(jsonb_agg(id order by id), '[]'::jsonb)
                          from services where joins_paused)
  );
end $$;

-- Realtime carries revision signals only. Publish/clear bumps the applicable
-- offices, including every office for a campus-wide notice.
create function refresh_notice_scope(p_service int) returns void
language sql set search_path = public as $$
  insert into queue_revisions (service_id)
  select id from services where p_service is null or id = p_service order by id
  on conflict (service_id) do update set revision = queue_revisions.revision + 1
$$;

create function publish_queue_notice(p_user uuid, p_service int, p_message text) returns void
language plpgsql set search_path = public as $$
declare
  v_message text := btrim(p_message);
  v_current queue_notices%rowtype;
  v_id bigint;
begin
  perform assert_queue_admin(p_user);
  if v_message is null or char_length(v_message) not between 1 and 240
     or v_message ~ '[[:cntrl:]]' then raise exception 'invalid_notice'; end if;
  if p_service is not null and not exists (select 1 from services where id = p_service) then
    raise exception 'invalid_service';
  end if;

  perform pg_advisory_xact_lock(1792402, coalesce(p_service, 0));
  select * into v_current from queue_notices
    where service_id is not distinct from p_service and cleared_at is null;
  if found and v_current.message = v_message then return; end if;
  update queue_notices set cleared_at = now() where id = v_current.id;
  insert into queue_notices (service_id, message) values (p_service, v_message) returning id into v_id;
  insert into audit_logs (user_id, action, details) values (p_user, 'queue_notice_published',
    jsonb_build_object('notice_id', v_id, 'service_id', p_service, 'replaced_notice_id', v_current.id));
  perform refresh_notice_scope(p_service);
end $$;

create function clear_queue_notice(p_user uuid, p_notice bigint) returns void
language plpgsql set search_path = public as $$
declare v_service int;
begin
  perform assert_queue_admin(p_user);
  select service_id into v_service from queue_notices where id = p_notice;
  if not found then raise exception 'notice_not_found'; end if;
  perform pg_advisory_xact_lock(1792402, coalesce(v_service, 0));
  update queue_notices set cleared_at = now() where id = p_notice and cleared_at is null;
  if not found then return; end if;
  insert into audit_logs (user_id, action, details) values (p_user, 'queue_notice_cleared',
    jsonb_build_object('notice_id', p_notice, 'service_id', v_service));
  perform refresh_notice_scope(v_service);
end $$;

create function set_queue_joins_paused(p_user uuid, p_service int, p_paused boolean) returns void
language plpgsql set search_path = public as $$
begin
  perform assert_queue_admin(p_user);
  if p_paused is null then raise exception 'invalid_action'; end if;
  perform pg_advisory_xact_lock(p_service);
  update services set joins_paused = p_paused where id = p_service and joins_paused <> p_paused;
  if not found then
    if not exists (select 1 from services where id = p_service) then raise exception 'invalid_service'; end if;
    return;
  end if;
  insert into audit_logs (user_id, action, details) values (p_user, 'queue_joins_changed',
    jsonb_build_object('service_id', p_service, 'paused', p_paused));
end $$;

create function take_over_queue_window(p_user uuid, p_window bigint) returns void
language plpgsql set search_path = public as $$
declare
  v_service int;
  v_previous uuid;
begin
  perform assert_queue_admin(p_user);
  select service_id into v_service from windows where id = p_window;
  if not found then raise exception 'window_not_found'; end if;
  perform pg_advisory_xact_lock(v_service);
  perform 1 from windows where id = p_window for update;
  if not found then raise exception 'window_not_found'; end if;

  select user_id into v_previous from window_occupancies where window_id = p_window;
  if v_previous = p_user then return; end if;
  if v_previous is null then raise exception 'window_unclaimed'; end if;
  if exists (select 1 from window_occupancies where user_id = p_user) then raise exception 'already_occupying'; end if;

  -- The unique owner constraint also protects simultaneous claims in other
  -- offices. If the insert fails, the deletion rolls back with the transfer.
  delete from window_occupancies where window_id = p_window;
  insert into window_occupancies (window_id, user_id) values (p_window, p_user)
  on conflict (user_id) do nothing;
  if not found then raise exception 'already_occupying'; end if;

  insert into audit_logs (user_id, action, details) values (p_user, 'window_taken_over',
    jsonb_build_object('window_id', p_window, 'previous_user_id', v_previous));
end $$;

-- Continue honoring retries and recovering existing guest tickets while paused.
create or replace function issue_queue_ticket(
  p_service int, p_student text, p_token uuid, p_created_by uuid,
  p_guest uuid, p_label text
) returns bigint language plpgsql set search_path = public as $$
declare
  v_date date := today_manila();
  v_open boolean;
  v_paused boolean;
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

  select is_open, joins_paused into v_open, v_paused from services where id = p_service for share;
  if not found then raise exception 'invalid_service'; end if;

  if p_guest is not null then
    select id into v_id from tickets
      where guest_session_id = p_guest and service_id = p_service
        and date = v_date and status in ('waiting', 'serving');
    if found then return v_id; end if;
  end if;
  if not v_open then raise exception 'office_closed'; end if;
  if v_paused then raise exception 'joins_paused'; end if;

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

create or replace function public_queue_offices()
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'serviceId', s.id,
    'office', s.public_slug,
    'isOpen', s.is_open,
    'joinsPaused', s.joins_paused,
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

revoke execute on function assert_queue_admin(uuid), active_queue_notices(boolean),
  admin_queue_controls(uuid), refresh_notice_scope(int), publish_queue_notice(uuid,int,text),
  clear_queue_notice(uuid,bigint), set_queue_joins_paused(uuid,int,boolean),
  take_over_queue_window(uuid,bigint) from public, anon, authenticated;
grant execute on function assert_queue_admin(uuid), active_queue_notices(boolean),
  admin_queue_controls(uuid), refresh_notice_scope(int), publish_queue_notice(uuid,int,text),
  clear_queue_notice(uuid,bigint), set_queue_joins_paused(uuid,int,boolean),
  take_over_queue_window(uuid,bigint) to service_role;

notify pgrst, 'reload schema';
commit;
