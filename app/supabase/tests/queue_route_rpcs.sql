begin;

create function pg_temp.expect_queue_error(statement text, expected text)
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
  active_window bigint;
  other_window bigint;
  first_ticket bigint;
  second_ticket bigint;
  caller uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  first_token uuid := gen_random_uuid();
  second_token uuid := gen_random_uuid();
  first_student text := gen_random_uuid()::text;
  second_student text := gen_random_uuid()::text;
begin
  insert into services (name) values ('test-' || gen_random_uuid()) returning id into office;
  insert into services (name) values ('test-' || gen_random_uuid()) returning id into other_office;
  insert into windows (service_id, number) values (office, 1) returning id into active_window;
  insert into windows (service_id, number) values (office, 2) returning id into other_window;
  insert into auth.users (id) values (caller), (outsider);
  insert into staff (user_id, service_id, window_id)
  values (caller, office, active_window), (outsider, other_office, null);
  insert into students (student_id, email)
  values (first_student, first_student || '@example.test'),
         (second_student, second_student || '@example.test');

  assert not has_function_privilege('anon', 'release_window(bigint,uuid,text,bigint)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'recall_window(bigint,uuid,bigint)', 'EXECUTE');
  assert has_function_privilege('service_role', 'release_window(bigint,uuid,text,bigint)', 'EXECUTE');
  assert has_function_privilege('service_role', 'recall_window(bigint,uuid,bigint)', 'EXECUTE');

  select out_id into strict first_ticket from create_ticket(office, first_student, first_token);
  assert first_ticket = (select out_id from create_ticket(office, first_student, first_token));
  perform pg_temp.expect_queue_error(
    format('select create_ticket(%L, %L, %L)', other_office, first_student, first_token),
    'token_conflict');
  perform pg_temp.expect_queue_error(
    format('select create_ticket(%L, %L, %L)', office, second_student, first_token),
    'token_conflict');
  perform pg_temp.expect_queue_error(
    format('select create_ticket(%L, %L, %L)', office, first_student, gen_random_uuid()),
    'already_queued');
  select out_id into strict second_ticket from create_ticket(office, second_student, second_token);
  assert 1 = (select out_ahead from ticket_info(second_ticket));

  perform pg_temp.expect_queue_error(
    format('select set_window_status(%L, %L, ''available'')', active_window, outsider),
    'forbidden');
  perform pg_temp.expect_queue_error(
    format('select set_window_status(%L, %L, ''available'')', other_window, caller),
    'forbidden');
  perform set_window_status(active_window, caller, 'available');
  assert first_ticket = (select current_ticket_id from windows where id = active_window);
  perform pg_temp.expect_queue_error(
    format('select set_window_status(%L, %L, ''closed'')', active_window, caller),
    'window_busy');
  perform pg_temp.expect_queue_error(
    format('select recall_window(%L, %L, %L)', active_window, caller, first_ticket),
    'window_not_owned');
  perform occupy_window(active_window, caller);
  perform pg_temp.expect_queue_error(
    format('select recall_window(%L, %L, %L)', active_window, caller, first_ticket),
    'recall_too_soon');
  update tickets set called_at = now() - interval '11 seconds' where id = first_ticket;
  perform recall_window(active_window, caller, first_ticket);
  assert 'serving' = (select status from tickets where id = first_ticket);
  assert 1 = (select count(*) from audit_logs where ticket_id = first_ticket and action = 'recall');

  perform release_window(active_window, caller, 'done', first_ticket);
  assert 'done' = (select status from tickets where id = first_ticket);
  assert 'waiting' = (select status from tickets where id = second_ticket);
  perform call_next_window(active_window, caller);
  assert second_ticket = (select current_ticket_id from windows where id = active_window);
  perform pg_temp.expect_queue_error(
    format('select release_window(%L, %L, ''skip'', %L)', active_window, caller, first_ticket),
    'ticket_changed');
  perform pg_temp.expect_queue_error(
    format('select recall_window(%L, %L, %L)', active_window, caller, first_ticket),
    'ticket_changed');
  perform release_window(active_window, caller, 'skip', second_ticket);
  assert 'skipped' = (select status from tickets where id = second_ticket);
  perform vacate_window(active_window, caller);
  assert 'closed' = (select status from windows where id = active_window);
end $$;

rollback;
