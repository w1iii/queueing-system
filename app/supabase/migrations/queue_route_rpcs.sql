-- Apply after migration.sql, before deploying the ticket and window routes.
begin;

create or replace function create_ticket(p_service int, p_student text, p_token uuid,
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

  -- Lock the token first (globally), then the office. The two-argument lock
  -- uses a separate key space from the office lock used by assign_waiting.
  perform pg_advisory_xact_lock(1792401, hashtext(p_token::text));
  perform pg_advisory_xact_lock(p_service);

  select * into v_existing from tickets where token = p_token;
  if found then
    if v_existing.student_id is distinct from p_student
       or v_existing.service_id is distinct from p_service then
      raise exception 'token_conflict';
    end if;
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

-- Remove the old signatures so callers cannot omit the expected ticket.
drop function release_window(bigint, uuid, text);
drop function recall_window(bigint, uuid);

create function release_window(p_window bigint, p_user uuid, p_action text, p_ticket bigint)
returns void language plpgsql as $$
declare
  v_service int;
  w windows%rowtype;
begin
  if p_action is null or p_action not in ('done', 'skip') then
    raise exception 'invalid_action';
  end if;

  select service_id into v_service from windows where id = p_window;
  if not found then raise exception 'window_not_found'; end if;
  perform assert_staff(p_user, v_service, p_window);

  perform pg_advisory_xact_lock(v_service);
  select * into w from windows where id = p_window for update;
  if w.current_ticket_id is null then raise exception 'no_active_ticket'; end if;
  if w.current_ticket_id is distinct from p_ticket then raise exception 'ticket_changed'; end if;

  update tickets
     set status = case p_action when 'done' then 'done' else 'skipped' end,
         finished_at = now()
   where id = p_ticket;

  update windows set status = 'available', current_ticket_id = null, updated_at = now()
   where id = p_window;

  insert into audit_logs (user_id, action, ticket_id)
  values (p_user, p_action, p_ticket);

  perform assign_waiting(v_service);
end $$;

create function recall_window(p_window bigint, p_user uuid, p_ticket bigint)
returns void language plpgsql as $$
declare
  w windows%rowtype;
  v_called timestamptz;
  v_now timestamptz;
begin
  select * into w from windows where id = p_window for update;
  if not found then raise exception 'window_not_found'; end if;
  perform assert_staff(p_user, w.service_id, p_window);
  if w.current_ticket_id is null then raise exception 'no_active_ticket'; end if;
  if w.current_ticket_id is distinct from p_ticket then raise exception 'ticket_changed'; end if;

  select called_at into v_called from tickets where id = p_ticket;
  v_now := clock_timestamp();
  if v_called > v_now - interval '10 seconds' then raise exception 'recall_too_soon'; end if;

  update tickets set called_at = v_now where id = p_ticket;
  update windows set updated_at = v_now where id = p_window;

  insert into audit_logs (user_id, action, ticket_id)
  values (p_user, 'recall', p_ticket);
end $$;

revoke execute on function
  release_window(bigint, uuid, text, bigint), recall_window(bigint, uuid, bigint)
from public, anon, authenticated;

grant execute on function
  release_window(bigint, uuid, text, bigint), recall_window(bigint, uuid, bigint)
to service_role;

notify pgrst, 'reload schema';

commit;
