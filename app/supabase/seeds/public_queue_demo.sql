-- Run manually in a development or test database after applying the schema.
-- Five demo windows make all five numbers visible in one public queue response.
do $$
declare
  demo_service_id int;
  demo_student_id text;
begin
  insert into services (name)
  values ('Demo Queue')
  on conflict (name) do nothing
  returning id into demo_service_id;

  -- Do not change an existing office or reseed an existing demo.
  if demo_service_id is null then
    return;
  end if;

  insert into windows (service_id, number, status)
  select demo_service_id, n, 'available'
  from generate_series(1, 5) as g(n);

  for ticket_number in 1..5 loop
    demo_student_id := 'queue-demo-' || gen_random_uuid();
    insert into students (student_id, email)
    values (demo_student_id, demo_student_id || '@example.test');

    -- Use the normal ticket creation and window assignment logic.
    perform create_ticket(demo_service_id, demo_student_id, gen_random_uuid());
  end loop;
end $$;

select format('/api/queue?serviceId=%s', id) as public_queue_url
from services
where name = 'Demo Queue';
