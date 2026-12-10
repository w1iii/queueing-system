-- School Queue System: initial schema for Supabase (PostgreSQL)
-- Run in the Supabase SQL editor, or as a migration.

-- ============================================================
-- 1. TABLES
-- ============================================================

create table services (
  id        int generated always as identity primary key,
  name      text not null unique,
  is_open   boolean not null default true
);

create table students (
  student_id text primary key,
  email      text not null unique check (email = lower(email))
);

create table windows (
  id                bigint generated always as identity primary key,
  service_id        int not null references services(id),
  number            smallint not null check (number > 0),
  status            text not null default 'closed'
                      check (status in ('available', 'busy', 'closed')),
  current_number    int not null default 0,
  current_ticket_id bigint,                      -- foreign key added below
  updated_at        timestamptz not null default now(),
  unique (service_id, number)
);

create table daily_queues (
  service_id  int not null references services(id),
  date        date not null,
  last_number int not null default 0,
  primary key (service_id, date)
);

create table tickets (
  id          bigint generated always as identity primary key,
  service_id  int not null references services(id),
  date        date not null,
  number      int not null,
  student_id  text not null references students(student_id),
  token       uuid not null unique,
  status      text not null default 'waiting'
                check (status in ('waiting', 'serving', 'done', 'skipped', 'cancelled')),
  window_id   bigint references windows(id),
  created_by  uuid references auth.users(id),    -- staff member for manual adds
  created_at  timestamptz not null default now(),
  called_at   timestamptz,
  finished_at timestamptz,
  unique (service_id, date, number)
);

alter table windows
  add constraint windows_current_ticket_fk
  foreign key (current_ticket_id) references tickets(id);

-- One active ticket per student, office and day
create unique index one_active_ticket
  on tickets (service_id, date, student_id)
  where status in ('waiting', 'serving');

-- Fast lookup of the oldest waiting ticket
create index waiting_tickets
  on tickets (service_id, date, number)
  where status = 'waiting';

create table staff (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  service_id int references services(id),         -- empty for admins
  window_id  bigint references windows(id),       -- empty if staff can use any window
  role       text not null default 'staff' check (role in ('staff', 'admin')),
  is_active  boolean not null default true
);

create table audit_logs (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id    uuid,
  action     text not null,
  ticket_id  bigint,
  details    jsonb
);

create table rate_limits (
  key          text not null,
  window_start timestamptz not null,
  hits         int not null default 1,
  primary key (key, window_start)
);

-- ============================================================
-- 2. HELPER FUNCTIONS
-- ============================================================

create function today_manila() returns date
language sql stable as $$
  select (now() at time zone 'Asia/Manila')::date
$$;

-- Ticket details, including how many people are ahead
create function ticket_info(p_id bigint)
returns table (out_id bigint, out_number int, out_status text,
               out_window int, out_ahead int)
language sql stable as $$
  select t.id, t.number, t.status, w.number::int,
         (select count(*)::int from tickets x
           where x.service_id = t.service_id and x.date = t.date
             and x.status = 'waiting' and x.number < t.number)
  from tickets t
  left join windows w on w.id = t.window_id
  where t.id = p_id
$$;

-- Stops anyone who is not an active staff member for this office or window
create function assert_staff(p_user uuid, p_service int, p_window bigint default null)
returns void language plpgsql as $$
declare s staff%rowtype;
begin
  select * into s from staff where user_id = p_user and is_active;
  if not found then raise exception 'not_staff'; end if;
  if s.role <> 'admin' and (
       s.service_id is distinct from p_service
       or (s.window_id is not null and p_window is not null and s.window_id <> p_window)
     ) then
    raise exception 'forbidden';
  end if;
end $$;

-- Gives each waiting ticket (oldest first) to a free window (lowest first).
-- Called after every change that can free a window or add a ticket.
create function assign_waiting(p_service int) returns void
language plpgsql as $$
declare
  v_window bigint;
  v_ticket bigint;
  v_number int;
begin
  perform pg_advisory_xact_lock(p_service);   -- one assignment at a time per office
  loop
    select id into v_window from windows
     where service_id = p_service and status = 'available'
     order by number limit 1 for update;
    exit when not found;

    select id, number into v_ticket, v_number from tickets
     where service_id = p_service and date = today_manila() and status = 'waiting'
     order by number limit 1 for update;
    exit when not found;

    update tickets set status = 'serving', window_id = v_window, called_at = now()
     where id = v_ticket;
    update windows set status = 'busy', current_number = v_number,
                       current_ticket_id = v_ticket, updated_at = now()
     where id = v_window;
  end loop;
end $$;

-- ============================================================
-- 3. MAIN FUNCTIONS (called by your Next.js API with the server key)
-- ============================================================

-- Create a ticket. Used for self-service and for manual add (p_created_by = staff id).
-- Safe to retry with the same token.
create function create_ticket(p_service int, p_student text, p_token uuid,
                              p_created_by uuid default null)
returns table (out_id bigint, out_number int, out_status text,
               out_window int, out_ahead int)
language plpgsql as $$
declare
  v_date date := today_manila();
  v_open boolean;
  v_existing tickets%rowtype;
  v_number int;
  v_id bigint;
begin
  if p_created_by is not null then
    perform assert_staff(p_created_by, p_service);
  end if;

  -- A retry returns the same ticket
  select * into v_existing from tickets where token = p_token;
  if found then
    if v_existing.student_id <> p_student then raise exception 'token_conflict'; end if;
    return query select * from ticket_info(v_existing.id);
    return;
  end if;

  select is_open into v_open from services where id = p_service;
  if not found then raise exception 'invalid_service'; end if;
  if not v_open then raise exception 'office_closed'; end if;

  if exists (select 1 from tickets
              where service_id = p_service and date = v_date and student_id = p_student
                and status in ('waiting', 'serving')) then
    raise exception 'already_queued';
  end if;

  -- Atomic counter: simultaneous requests line up here
  insert into daily_queues (service_id, date, last_number)
  values (p_service, v_date, 1)
  on conflict (service_id, date)
  do update set last_number = daily_queues.last_number + 1
  returning last_number into v_number;

  insert into tickets (service_id, date, number, student_id, token, created_by)
  values (p_service, v_date, v_number, p_student, p_token, p_created_by)
  returning id into v_id;

  if p_created_by is not null then
    insert into audit_logs (user_id, action, ticket_id)
    values (p_created_by, 'manual_add', v_id);
  end if;

  perform assign_waiting(p_service);
  return query select * from ticket_info(v_id);
end $$;

-- Staff finishes or skips the current ticket, then the next one is assigned
create function release_window(p_window bigint, p_user uuid, p_action text)
returns void language plpgsql as $$
declare
  v_service int;
  w windows%rowtype;
begin
  if p_action not in ('done', 'skip') then raise exception 'invalid_action'; end if;

  select service_id into v_service from windows where id = p_window;
  if not found then raise exception 'window_not_found'; end if;
  perform assert_staff(p_user, v_service, p_window);

  perform pg_advisory_xact_lock(v_service);   -- same lock order as assign_waiting
  select * into w from windows where id = p_window for update;
  if w.current_ticket_id is null then raise exception 'no_active_ticket'; end if;

  update tickets
     set status = case p_action when 'done' then 'done' else 'skipped' end,
         finished_at = now()
   where id = w.current_ticket_id;

  update windows set status = 'available', current_ticket_id = null, updated_at = now()
   where id = p_window;

  insert into audit_logs (user_id, action, ticket_id)
  values (p_user, p_action, w.current_ticket_id);

  perform assign_waiting(v_service);
end $$;

-- Call the current student again (10-second cooldown)
create function recall_window(p_window bigint, p_user uuid)
returns void language plpgsql as $$
declare
  w windows%rowtype;
  v_called timestamptz;
begin
  select * into w from windows where id = p_window for update;
  if not found then raise exception 'window_not_found'; end if;
  perform assert_staff(p_user, w.service_id, p_window);
  if w.current_ticket_id is null then raise exception 'no_active_ticket'; end if;

  select called_at into v_called from tickets where id = w.current_ticket_id;
  if v_called > now() - interval '10 seconds' then raise exception 'recall_too_soon'; end if;

  update tickets set called_at = now() where id = w.current_ticket_id;
  update windows set updated_at = now() where id = p_window;  -- wakes up live pages

  insert into audit_logs (user_id, action, ticket_id)
  values (p_user, 'recall', w.current_ticket_id);
end $$;

-- Open or pause a window
create function set_window_status(p_window bigint, p_user uuid, p_status text)
returns void language plpgsql as $$
declare
  v_service int;
  w windows%rowtype;
begin
  if p_status not in ('available', 'closed') then raise exception 'invalid_status'; end if;

  select service_id into v_service from windows where id = p_window;
  if not found then raise exception 'window_not_found'; end if;
  perform assert_staff(p_user, v_service, p_window);

  perform pg_advisory_xact_lock(v_service);
  select * into w from windows where id = p_window for update;
  if w.status = 'busy' then raise exception 'window_busy'; end if;  -- finish the ticket first

  update windows set status = p_status, updated_at = now() where id = p_window;

  insert into audit_logs (user_id, action, details)
  values (p_user, 'window_' || p_status, jsonb_build_object('window_id', p_window));

  if p_status = 'available' then perform assign_waiting(v_service); end if;
end $$;

-- A student cancels their own waiting ticket
create function cancel_ticket(p_ticket bigint, p_student text)
returns void language plpgsql as $$
declare t tickets%rowtype;
begin
  select * into t from tickets where id = p_ticket for update;
  if not found or t.student_id <> p_student then raise exception 'ticket_not_found'; end if;
  if t.status <> 'waiting' then raise exception 'cannot_cancel'; end if;

  update tickets set status = 'cancelled', finished_at = now() where id = p_ticket;
end $$;

-- Request counter for rate limiting. Returns true while under the limit.
create function check_rate_limit(p_key text, p_max int)
returns boolean language sql as $$
  insert into rate_limits (key, window_start)
  values (p_key, date_trunc('minute', now()))
  on conflict (key, window_start)
  do update set hits = rate_limits.hits + 1
  returning hits <= p_max
$$;

-- Run once a day after midnight (Philippine time), for example with pg_cron.
-- Leftover tickets from earlier days are cancelled and every window is closed.
create function daily_reset() returns void language plpgsql as $$
begin
  update tickets set status = 'cancelled', finished_at = now()
   where date < today_manila() and status in ('waiting', 'serving');
  update windows set status = 'closed', current_ticket_id = null,
                     current_number = 0, updated_at = now();
  delete from rate_limits where window_start < now() - interval '1 day';
end $$;

-- ============================================================
-- 4. STUDENT-FACING FUNCTIONS (called directly from the phone)
-- ============================================================

-- The logged-in student's ID, found from their confirmed email
create function my_student_id() returns text
language sql stable security definer set search_path = public as $$
  select student_id from students where email = lower(auth.jwt() ->> 'email')
$$;

-- The student's active tickets, with people ahead and window
create function my_tickets()
returns table (out_service int, out_id bigint, out_number int,
               out_status text, out_window int, out_ahead int)
language sql stable security definer set search_path = public as $$
  select t.service_id, i.out_id, i.out_number, i.out_status, i.out_window, i.out_ahead
  from tickets t, lateral ticket_info(t.id) i
  where t.student_id = my_student_id()
    and t.date = today_manila()
    and t.status in ('waiting', 'serving')
$$;

-- ============================================================
-- 5. ACCESS RULES
-- ============================================================

alter table services     enable row level security;
alter table students     enable row level security;
alter table windows      enable row level security;
alter table daily_queues enable row level security;
alter table tickets      enable row level security;
alter table staff        enable row level security;
alter table audit_logs   enable row level security;
alter table rate_limits  enable row level security;

-- Live numbers contain no personal data, so they are readable
create policy "read services" on services for select to anon, authenticated using (true);
create policy "read windows"  on windows  for select to anon, authenticated using (true);

-- Students see only their own tickets. All other tables have no policy,
-- so only the server key can use them.
create policy "read own tickets" on tickets for select to authenticated
  using (student_id = my_student_id());

-- Table permissions (Row Level Security still applies on top of these)
grant select on services, windows to anon, authenticated;
grant select on tickets to authenticated;

-- Functions: server only, except the two student functions
revoke execute on function
  today_manila(), ticket_info(bigint), assert_staff(uuid, int, bigint),
  assign_waiting(int), create_ticket(int, text, uuid, uuid),
  release_window(bigint, uuid, text), recall_window(bigint, uuid),
  set_window_status(bigint, uuid, text), cancel_ticket(bigint, text),
  check_rate_limit(text, int), daily_reset(), my_student_id(), my_tickets()
from public, anon, authenticated;

grant execute on function
  today_manila(), ticket_info(bigint), assert_staff(uuid, int, bigint),
  assign_waiting(int), create_ticket(int, text, uuid, uuid),
  release_window(bigint, uuid, text), recall_window(bigint, uuid),
  set_window_status(bigint, uuid, text), cancel_ticket(bigint, text),
  check_rate_limit(text, int), daily_reset()
to service_role;

grant execute on function my_student_id(), my_tickets() to authenticated;

-- Live updates: pages listen to window changes
alter publication supabase_realtime add table windows;

-- ============================================================
-- 6. STARTING DATA
-- ============================================================

insert into services (name) values ('Student Accounts'), ('Business Office');

insert into windows (service_id, number)
select s.id, n from services s, generate_series(1, 3) as n;

-- Add students and staff separately, for example:
--   insert into students (student_id, email) values ('2302407', 'name@school.edu.ph');
--   insert into staff (user_id, service_id, role) values ('<auth user id>', 1, 'staff');
