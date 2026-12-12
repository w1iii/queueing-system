begin;

create function pg_temp.expect_admin_queue_error(statement text, expected text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Expected %, but the statement succeeded', expected;
exception when raise_exception then
  if sqlerrm <> expected then raise; end if;
end $$;

do $$
declare
  office int;
  other_office int;
  hidden_office int;
  counter bigint;
  second_counter bigint;
  admin uuid := gen_random_uuid();
  inactive_admin uuid := gen_random_uuid();
  worker uuid := gen_random_uuid();
  student text := gen_random_uuid()::text;
  first_guest uuid;
  second_guest uuid;
  third_guest uuid;
  token uuid := gen_random_uuid();
  receipt jsonb;
  first_ticket bigint;
  second_ticket bigint;
  notice_id bigint;
  replacement_id bigint;
  office_revision bigint;
  other_revision bigint;
begin
  assert not has_table_privilege('anon', 'queue_notices', 'SELECT');
  assert not has_function_privilege('authenticated', 'publish_queue_notice(uuid,int,text)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'take_over_queue_window(uuid,bigint)', 'EXECUTE');
  assert not has_function_privilege('anon', 'set_queue_joins_paused(uuid,int,boolean)', 'EXECUTE');
  assert not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'queue_notices');

  update services set public_slug = null where public_slug is not null;
  insert into services (name, public_slug) values ('test-' || gen_random_uuid(), 'students-account') returning id into office;
  insert into services (name, public_slug) values ('test-' || gen_random_uuid(), 'business-office') returning id into other_office;
  insert into services (name) values ('test-' || gen_random_uuid()) returning id into hidden_office;
  insert into windows (service_id, number) values (office, 1) returning id into counter;
  insert into windows (service_id, number) values (other_office, 1) returning id into second_counter;
  insert into auth.users (id) values (admin), (worker), (inactive_admin);
  insert into staff (user_id, service_id) values (worker, office);
  insert into staff (user_id, role, is_active) values (admin, 'admin', true), (inactive_admin, 'admin', false);
  insert into students (student_id, email) values (student, student || '@example.test');
  insert into guest_sessions (secret_hash)
    values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) returning id into first_guest;
  insert into guest_sessions (secret_hash)
    values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) returning id into second_guest;
  insert into guest_sessions (secret_hash)
    values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) returning id into third_guest;

  set local role service_role;
  perform pg_temp.expect_admin_queue_error(format('select admin_queue_controls(%L)', worker), 'forbidden');
  perform pg_temp.expect_admin_queue_error(
    format('select publish_queue_notice(%L, null, %L)', worker, 'Test'), 'forbidden');
  perform pg_temp.expect_admin_queue_error(
    format('select publish_queue_notice(%L, null, %L)', inactive_admin, 'Test'), 'forbidden');
  perform pg_temp.expect_admin_queue_error(
    format('select publish_queue_notice(%L, null, %L)', admin, repeat('x', 241)), 'invalid_notice');
  perform pg_temp.expect_admin_queue_error(
    format('select set_queue_joins_paused(%L, %L, true)', worker, office), 'forbidden');
  perform pg_temp.expect_admin_queue_error(
    format('select take_over_queue_window(%L, %L)', worker, counter), 'forbidden');

  select revision into office_revision from queue_revisions where service_id = office;
  select revision into other_revision from queue_revisions where service_id = other_office;
  perform publish_queue_notice(admin, office, 'Power interruption');
  select (n->>'id')::bigint into notice_id from jsonb_array_elements(active_queue_notices(true)) n
    where (n->>'serviceId')::int = office;
  assert notice_id is not null;
  assert (select revision > office_revision from queue_revisions where service_id = office);
  assert (select revision = other_revision from queue_revisions where service_id = other_office);
  perform publish_queue_notice(admin, office, 'Power interruption');
  assert (select count(*) from queue_notices where service_id = office) = 1;
  perform publish_queue_notice(admin, office, 'Service continues from another device');
  select (n->>'id')::bigint into replacement_id from jsonb_array_elements(active_queue_notices(true)) n
    where (n->>'serviceId')::int = office;
  assert replacement_id <> notice_id;
  perform clear_queue_notice(admin, notice_id);
  assert (select cleared_at is null from queue_notices where id = replacement_id);
  perform pg_temp.expect_admin_queue_error(
    format('select clear_queue_notice(%L, %L)', worker, replacement_id), 'forbidden');
  perform clear_queue_notice(admin, replacement_id);
  assert not exists (select 1 from jsonb_array_elements(active_queue_notices(true)) n
    where (n->>'serviceId')::int = office);

  perform publish_queue_notice(admin, hidden_office, 'Private office');
  assert not active_queue_notices(true)::text like '%Private office%';
  assert admin_queue_controls(admin)::text like '%Private office%';
  perform publish_queue_notice(admin, null, 'Campus update');
  assert active_queue_notices(true)::text like '%Campus update%';
  assert (select revision > other_revision from queue_revisions where service_id = other_office);
  assert not active_queue_notices(true)::text like '%' || admin::text || '%';

  perform occupy_window(counter, worker);
  receipt := create_guest_ticket('students-account', first_guest, 'First', token);
  first_ticket := (receipt->>'id')::bigint;
  second_ticket := (create_guest_ticket('students-account', second_guest, 'Second', gen_random_uuid())->>'id')::bigint;
  perform call_next_window(counter, worker);
  perform set_queue_joins_paused(admin, office, true);
  assert (admin_queue_controls(admin)->'pausedServiceIds') @> jsonb_build_array(office);
  assert exists (select 1 from jsonb_array_elements(public_queue_offices()) o
    where (o->>'serviceId')::int = office and (o->>'joinsPaused')::boolean and (o->>'isOpen')::boolean);
  perform pg_temp.expect_admin_queue_error(
    format('select create_guest_ticket(%L, %L, %L, %L)', 'students-account', third_guest, 'Third', gen_random_uuid()),
    'joins_paused');
  perform pg_temp.expect_admin_queue_error(
    format('select create_ticket(%L, %L, %L)', office, student, gen_random_uuid()), 'joins_paused');
  assert (create_guest_ticket('students-account', first_guest, 'First', token)->>'id')::bigint = first_ticket;
  assert (create_guest_ticket('students-account', second_guest, 'Second', gen_random_uuid())->>'id')::bigint = second_ticket;
  assert create_guest_ticket('business-office', third_guest, 'Third', gen_random_uuid()) is not null;

  perform occupy_window(second_counter, admin);
  perform pg_temp.expect_admin_queue_error(
    format('select take_over_queue_window(%L, %L)', admin, counter), 'already_occupying');
  assert (select user_id = worker from window_occupancies where window_id = counter);
  perform vacate_window(second_counter, admin);

  perform take_over_queue_window(admin, counter);
  perform take_over_queue_window(admin, counter); -- retry
  assert (select current_ticket_id = first_ticket from windows where id = counter);
  assert (select user_id = admin from window_occupancies where window_id = counter);
  perform pg_temp.expect_admin_queue_error(
    format('select release_window(%L, %L, %L, %L)', counter, worker, 'done', first_ticket), 'window_not_owned');
  perform release_window(counter, admin, 'done', first_ticket);
  perform call_next_window(counter, admin);
  assert (select current_ticket_id = second_ticket from windows where id = counter);
  assert (select status = 'done' from tickets where id = first_ticket);
  assert (select count(*) from audit_logs where user_id = admin and action = 'window_taken_over') = 1;
  perform set_queue_joins_paused(admin, office, false);
  assert (select out_number from create_ticket(office, student, gen_random_uuid())) = 3;
end $$;

rollback;
