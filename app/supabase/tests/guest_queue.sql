begin;

create function pg_temp.expect_guest_error(statement text, expected text)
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
  counter bigint;
  another_counter bigint;
  worker uuid := gen_random_uuid();
  colleague uuid := gen_random_uuid();
  owner_id uuid;
  visitor uuid;
  enrolled text := gen_random_uuid()::text;
  token uuid := gen_random_uuid();
  receipt jsonb;
  other_receipt jsonb;
  ticket_id bigint;
  rejoined_id bigint;
  earlier_revision bigint;
  next_revision bigint;
  baseline int;
  tested_office jsonb;
begin
  assert (select count(*) = 2 from services where public_slug is not null);
  assert not has_table_privilege('anon', 'guest_sessions', 'SELECT');
  assert not has_table_privilege('authenticated', 'guest_sessions', 'SELECT');
  assert not has_function_privilege('anon', 'create_guest_ticket(text,uuid,text,uuid)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'guest_ticket_snapshot(uuid,bigint)', 'EXECUTE');
  assert has_table_privilege('anon', 'queue_revisions', 'SELECT');
  assert not has_table_privilege('authenticated', 'queue_revisions', 'UPDATE');
  assert not exists (
    select 1 from pg_publication_tables where pubname = 'supabase_realtime'
      and tablename in ('tickets', 'guest_sessions')
  );
  assert exists (
    select 1 from pg_publication_tables where pubname = 'supabase_realtime'
      and tablename = 'queue_revisions'
  );

  update services set public_slug = null where public_slug is not null;
  insert into services (name, public_slug) values ('test-' || gen_random_uuid(), 'students-account') returning id into office;
  insert into services (name, public_slug) values ('test-' || gen_random_uuid(), 'business-office') returning id into other_office;
  insert into windows (service_id, number) values (office, 1) returning id into counter;
  insert into windows (service_id, number) values (office, 2) returning id into another_counter;
  insert into auth.users (id) values (worker), (colleague);
  insert into staff (user_id, service_id) values (worker, office), (colleague, office);
  perform occupy_window(counter, worker);
  insert into students (student_id, email) values (enrolled, enrolled || '@example.test');
  insert into guest_sessions (secret_hash)
    values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) returning id into owner_id;
  insert into guest_sessions (secret_hash)
    values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) returning id into visitor;

  select revision into earlier_revision from queue_revisions where service_id = office;
  receipt := create_guest_ticket('students-account', owner_id, enrolled, token);
  ticket_id := (receipt->>'id')::bigint;
  assert ticket_id is not null;
  assert receipt->>'label' = enrolled and receipt->>'status' = 'waiting';
  assert (select student_id is null from tickets where id = ticket_id);
  assert (select revision > earlier_revision from queue_revisions where service_id = office);
  assert (select status = 'available' from windows where id = counter);
  assert (select guest_ticket_snapshot(visitor, ticket_id)) = '[]'::jsonb;
  assert (select guest_ticket_snapshot(owner_id, null) -> 0 ->> 'id') = ticket_id::text;

  select last_number into baseline from daily_queues where service_id = office and date = today_manila();
  select revision into next_revision from queue_revisions where service_id = office;
  assert (create_guest_ticket('students-account', owner_id, enrolled, token)->>'id') = ticket_id::text;
  assert (create_guest_ticket('students-account', owner_id, 'Alternate name', gen_random_uuid())->>'id') = ticket_id::text;
  assert (select last_number = baseline from daily_queues where service_id = office and date = today_manila());
  assert (select revision = next_revision from queue_revisions where service_id = office);
  perform pg_temp.expect_guest_error(
    format('select create_guest_ticket(%L, %L, %L, %L)', 'students-account', visitor, enrolled, token),
    'token_conflict');
  perform pg_temp.expect_guest_error(format('select cancel_ticket(%L, %L)', ticket_id, enrolled), 'ticket_not_found');

  -- A verified student with the same ID does not own the guest ticket.
  perform set_config('request.jwt.claims', jsonb_build_object('email', enrolled || '@example.test')::text, true);
  set local role authenticated;
  assert not exists (select 1 from tickets where id = ticket_id);
  reset role;
  assert (select out_number from create_ticket(office, enrolled, gen_random_uuid())) = baseline + 1;

  other_receipt := create_guest_ticket('business-office', owner_id, 'Alex', gen_random_uuid());
  assert jsonb_array_length(guest_ticket_snapshot(owner_id, null)) = 2;
  assert (staff_queue_snapshot(worker, null, counter) #>> '{office,upNext,0,guestLabel}') = enrolled;
  select entry into tested_office from jsonb_array_elements(public_queue_offices()) entry
    where entry->>'office' = 'students-account';
  assert (tested_office->>'waitingCount')::int >= 2 and tested_office->'serving' = '[]'::jsonb;
  assert not tested_office::text like '%' || enrolled || '%';

  perform call_next_window(counter, worker);
  assert (guest_ticket_snapshot(owner_id, ticket_id) -> 0 ->> 'status') = 'serving';
  assert (guest_ticket_snapshot(owner_id, ticket_id) -> 0 ->> 'window') = '1';
  assert (staff_queue_snapshot(worker, null, counter) #>> '{office,windows,0,ticket,guestLabel}') = enrolled;
  select entry into tested_office from jsonb_array_elements(public_queue_offices()) entry
    where entry->>'office' = 'students-account';
  assert (tested_office #>> '{serving,0,number}')::int = baseline;

  perform release_window(counter, worker, 'done', ticket_id);
  assert (guest_ticket_snapshot(owner_id, ticket_id) -> 0 ->> 'status') = 'done';
  assert jsonb_array_length(guest_ticket_snapshot(owner_id, null)) = 1;
  assert (guest_ticket_snapshot(owner_id, null) -> 0 ->> 'id') = other_receipt->>'id';

  -- Windows can serve different tickets concurrently; Skip updates only its own receipt.
  rejoined_id := (create_guest_ticket('students-account', owner_id, 'Alex', gen_random_uuid())->>'id')::bigint;
  perform occupy_window(another_counter, colleague);
  perform call_next_window(another_counter, colleague);
  perform call_next_window(counter, worker);
  select entry into tested_office from jsonb_array_elements(public_queue_offices()) entry
    where entry->>'office' = 'students-account';
  assert jsonb_array_length(tested_office->'serving') = 2;
  assert (tested_office #>> '{serving,0,number}')::int = baseline + 2;
  assert (tested_office #>> '{serving,1,number}')::int = baseline + 1;
  perform release_window(counter, worker, 'skip', rejoined_id);
  assert (guest_ticket_snapshot(owner_id, rejoined_id) -> 0 ->> 'status') = 'skipped';
  assert jsonb_array_length(guest_ticket_snapshot(owner_id, null)) = 1;

  -- The other office has its own sequence; the prior day's ticket disappears at midnight.
  update tickets set date = today_manila() - 1 where id = (other_receipt->>'id')::bigint;
  assert (guest_ticket_snapshot(owner_id, (other_receipt->>'id')::bigint) -> 0 ->> 'status') = 'expired';
  assert guest_ticket_snapshot(owner_id, null) = '[]'::jsonb;
  update services set is_open = false where id = other_office;
  perform pg_temp.expect_guest_error(
    format('select create_guest_ticket(%L, %L, %L, %L)', 'business-office', visitor, 'Alex', gen_random_uuid()),
    'office_closed');
  update guest_sessions set expires_at = now() where id = owner_id;
  assert guest_ticket_snapshot(owner_id, ticket_id) = '[]'::jsonb;
  perform pg_temp.expect_guest_error(
    format('select create_guest_ticket(%L, %L, %L, %L)', 'students-account', owner_id, 'Alex', gen_random_uuid()),
    'guest_session_required');
end $$;

rollback;
