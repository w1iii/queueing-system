begin;

create function pg_temp.expect_staff_error(statement text, expected text)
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
  first_window bigint;
  second_window bigint;
  legacy_window bigint;
  other_window bigint;
  first_ticket bigint;
  second_ticket bigint;
  third_ticket bigint;
  owner_id uuid := gen_random_uuid();
  coworker uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  administrator uuid := gen_random_uuid();
  first_student text := gen_random_uuid()::text;
  second_student text := gen_random_uuid()::text;
  third_student text := gen_random_uuid()::text;
  snapshot jsonb;
begin
  insert into services (name) values ('test-' || gen_random_uuid()) returning id into office;
  insert into services (name) values ('test-' || gen_random_uuid()) returning id into other_office;
  insert into windows (service_id, number) values (office, 1) returning id into first_window;
  insert into windows (service_id, number) values (office, 2) returning id into second_window;
  insert into windows (service_id, number) values (office, 3) returning id into legacy_window;
  insert into windows (service_id, number) values (other_office, 1) returning id into other_window;
  insert into auth.users (id) values (owner_id), (coworker), (outsider), (administrator);
  insert into staff (user_id, service_id, window_id, display_name) values
    (owner_id, office, null, 'Taylor'),
    (coworker, office, first_window, null),
    (outsider, other_office, null, null);
  insert into staff (user_id, role) values (administrator, 'admin');
  insert into students (student_id, email) values
    (first_student, first_student || '@example.test'),
    (second_student, second_student || '@example.test'),
    (third_student, third_student || '@example.test');

  assert not has_table_privilege('anon', 'window_occupancies', 'SELECT');
  assert not has_function_privilege('authenticated', 'staff_queue_snapshot(uuid,int,bigint)', 'EXECUTE');
  assert not has_function_privilege('anon', 'call_next_window(bigint,uuid)', 'EXECUTE');
  assert has_function_privilege('service_role', 'occupy_window(bigint,uuid)', 'EXECUTE');
  assert 'null'::jsonb = (staff_queue_snapshot(administrator, null, null) -> 'office');
  snapshot := staff_queue_snapshot(owner_id, null, null);
  assert 'Taylor' = snapshot ->> 'displayName';
  assert 'true' = snapshot #>> '{office,windows,0,canOccupy}';
  assert 'false' = staff_queue_snapshot(coworker, null, null) #>> '{office,windows,1,canOccupy}';
  perform pg_temp.expect_staff_error(
    format('select staff_queue_snapshot(%L, null, %L)', owner_id, first_window), 'forbidden');
  perform pg_temp.expect_staff_error(
    format('select staff_queue_snapshot(%L, null, %L)', outsider, first_window), 'forbidden');
  perform pg_temp.expect_staff_error(
    format('select occupy_window(%L, %L)', second_window, coworker), 'forbidden');

  perform occupy_window(first_window, owner_id);
  perform occupy_window(first_window, owner_id);
  perform pg_temp.expect_staff_error(
    format('select occupy_window(%L, %L)', first_window, coworker), 'window_not_owned');
  perform pg_temp.expect_staff_error(
    format('select occupy_window(%L, %L)', second_window, owner_id), 'already_occupying');
  perform pg_temp.expect_staff_error(
    format('select staff_queue_snapshot(%L, null, %L)', coworker, first_window), 'forbidden');
  assert 'Taylor' = staff_queue_snapshot(coworker, null, null) #>> '{office,windows,0,manager}';
  assert 'false' = staff_queue_snapshot(coworker, null, null) #>> '{office,windows,0,canServe}';
  assert 'false' = staff_queue_snapshot(owner_id, null, null) #>> '{office,windows,1,canOccupy}';
  assert first_window::text = staff_queue_snapshot(owner_id, null, null) ->> 'activeWindowId';

  perform occupy_window(other_window, administrator);
  assert other_window::text = staff_queue_snapshot(administrator, office, null) ->> 'activeWindowId';
  perform pg_temp.expect_staff_error(
    format('select occupy_window(%L, %L)', second_window, administrator), 'already_occupying');
  perform vacate_window(other_window, administrator);

  select out_id into strict first_ticket from create_ticket(office, first_student, gen_random_uuid());
  select out_id into strict second_ticket from create_ticket(office, second_student, gen_random_uuid());
  assert 'available' = (select status from windows where id = first_window);
  snapshot := staff_queue_snapshot(owner_id, null, first_window);
  assert '2' = snapshot #>> '{office,waitingCount}';
  assert first_student = snapshot #>> '{office,upNext,0,studentId}';
  assert '[]'::jsonb = (staff_queue_snapshot(owner_id, null, null) #> '{office,upNext}');

  perform set_window_status(first_window, owner_id, 'closed', true);
  perform pg_temp.expect_staff_error(
    format('select call_next_window(%L, %L)', first_window, owner_id), 'window_paused');
  perform set_window_status(first_window, owner_id, 'available', true);
  perform call_next_window(first_window, owner_id);
  update windows set current_number = 999 where id = first_window;
  snapshot := staff_queue_snapshot(owner_id, null, first_window);
  assert first_ticket::text = snapshot #>> '{office,windows,0,ticket,id}';
  assert '1' = snapshot #>> '{office,windows,0,ticket,number}';
  assert first_student = snapshot #>> '{office,windows,0,ticket,studentId}';
  assert '1' = snapshot #>> '{office,waitingCount}';
  assert '2' = snapshot #>> '{office,upNext,0,number}';
  assert second_student = snapshot #>> '{office,upNext,0,studentId}';
  perform pg_temp.expect_staff_error(
    format('select release_window(%L, %L, ''done'', %L)', first_window, coworker, first_ticket),
    'window_not_owned');
  perform pg_temp.expect_staff_error(
    format('select vacate_window(%L, %L)', first_window, owner_id), 'window_busy');
  perform pg_temp.expect_staff_error(
    format('select call_next_window(%L, %L)', first_window, owner_id), 'window_busy');
  perform release_window(first_window, owner_id, 'done', first_ticket);
  assert 'done' = (select status from tickets where id = first_ticket);
  assert 'waiting' = (select status from tickets where id = second_ticket);
  snapshot := staff_queue_snapshot(owner_id, null, first_window);
  assert 'available' = snapshot #>> '{office,windows,0,status}';
  assert 'true' = snapshot #>> '{office,windows,0,isMine}';
  assert 'null'::jsonb = snapshot #> '{office,windows,0,ticket}';
  assert '2' = snapshot #>> '{office,upNext,0,number}';

  perform call_next_window(first_window, owner_id);
  perform release_window(first_window, owner_id, 'skip', second_ticket);
  assert 'skipped' = (select status from tickets where id = second_ticket);
  snapshot := staff_queue_snapshot(owner_id, null, first_window);
  assert 'null'::jsonb = snapshot #> '{office,windows,0,ticket}';
  assert '0' = snapshot #>> '{office,waitingCount}';
  assert '[]'::jsonb = snapshot #> '{office,upNext}';
  perform pg_temp.expect_staff_error(
    format('select call_next_window(%L, %L)', first_window, owner_id), 'no_waiting_tickets');
  perform vacate_window(first_window, owner_id);
  assert 'null'::jsonb = staff_queue_snapshot(owner_id, null, null) -> 'activeWindowId';
  assert 'true' = staff_queue_snapshot(coworker, null, null) #>> '{office,windows,0,canOccupy}';
  perform pg_temp.expect_staff_error(
    format('select staff_queue_snapshot(%L, null, %L)', owner_id, first_window), 'forbidden');
  perform pg_temp.expect_staff_error(
    format('select set_window_status(%L, %L, ''available'', true)', first_window, owner_id),
    'window_not_owned');

  perform occupy_window(first_window, coworker);
  perform set_window_status(legacy_window, owner_id, 'available');
  select out_id into strict third_ticket from create_ticket(office, third_student, gen_random_uuid());
  assert third_ticket = (select current_ticket_id from windows where id = legacy_window);
  assert 'available' = (select status from windows where id = first_window);
  perform pg_temp.expect_staff_error(
    format('select release_window(%L, %L, ''skip'', %L)', legacy_window, owner_id, third_ticket),
    'window_not_owned');
  assert 'true' = staff_queue_snapshot(owner_id, null, null) #>> '{office,windows,2,canOccupy}';
  perform occupy_window(legacy_window, owner_id);
  assert third_ticket::text = staff_queue_snapshot(owner_id, null, legacy_window) #>> '{office,windows,0,ticket,id}';
  perform daily_reset();
  assert 'null'::jsonb = staff_queue_snapshot(coworker, null, null) -> 'activeWindowId';
  assert third_ticket = (select current_ticket_id from windows where id = legacy_window);
end $$;

rollback;
