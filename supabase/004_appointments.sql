-- ============================================================================
--  Reminders (web) - update 4: appointment reminders (with a time), and
--  automatic sending waits until the morning
--
--  Run once after 003_reminder_types.sql: SQL Editor > New query > paste > Run.
--  Safe to run again.
--
--  * rm_reminders.due_time   the appointment's time (null = "please book" reminders)
--  * a kind of reminder (settings.reminderTypes) can have "purpose": "appointment";
--    appointment reminders use the appointment wording below unless the kind has its own
--  * new words for the wording: {time} = "2:30pm", {at_time} = " at 2:30pm"
--    (both empty when there's no time); {Type} = the kind as typed ("Check-up", for the
--    start of a sentence) - {type} now gives "check-up" (names like "MOT" are left alone)
--  * the daily check (schedule and SMS phone) now waits until settings.sendHour
--    at the practice (default 9 = 9am), so nobody gets a text at midnight.
--    Saving a reminder or "Check & send now" in the app still sends straight away.
-- ============================================================================

alter table public.rm_reminders add column if not exists due_time time null;

-- The built-in wording, now with appointment wording too.
create or replace function public._rm_default(p_key text) returns text
language sql immutable as $$
    select case p_key
        when 'emailSubject' then 'Reminder from {practice}: your {type} is due'
        when 'emailBody' then E'Dear {first_name},\n\nThis is a reminder from {practice} that your {type}{for} is due on {due_date}.\n\nPlease call us on {practice_phone} to book an appointment.\n\nKind regards,\n{practice}'
        when 'smsBody' then 'Hi {first_name}, your {type}{for} at {practice} is due on {due_short}. Please call {practice_phone} to book.'
        when 'apptEmailSubject' then 'Your appointment at {practice} on {due_date}{at_time}'
        when 'apptEmailBody' then E'Dear {first_name},\n\nThis is a reminder of your {type}{for} at {practice} on {due_date}{at_time}.\n\nIf you can no longer come, please call us on {practice_phone} so we can offer the time to someone else.\n\nKind regards,\n{practice}'
        when 'apptSmsBody' then 'Hi {first_name}, reminder of your {type}{for} at {practice} on {due_short}{at_time}. Can''t make it? Please call {practice_phone}.'
        else '' end;
$$;

-- Fill in the words (as update 1, plus {time} and {at_time}).
create or replace function public._rm_fill(p_text text, c public.rm_clients, r public.rm_reminders, p public.rm_practices) returns text
language plpgsql stable set search_path = public as $$
declare t text := coalesce(p_text, ''); v_due date := coalesce(r.due_on, current_date);
        v_time text := case when r.due_time is null then '' else lower(to_char(r.due_time, 'FMHH12:MIam')) end;
begin
    t := replace(t, '{title}',          coalesce(c.title, ''));
    t := replace(t, '{first_name}',     coalesce(nullif(c.first_name, ''), nullif(trim(c.title || ' ' || c.last_name), ''), 'there'));
    t := replace(t, '{last_name}',      coalesce(c.last_name, ''));
    t := replace(t, '{full_name}',      trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')));
    -- {Type} as typed (start of a sentence); {type} with a small first letter, unless it is like "MOT"
    t := replace(t, '{Type}',           coalesce(nullif(r.reminder_type, ''), 'Appointment'));
    t := replace(t, '{type}',           case when coalesce(r.reminder_type, '') = '' then 'appointment'
                                             when r.reminder_type ~ '^[A-Z][a-z]' then lower(left(r.reminder_type, 1)) || substr(r.reminder_type, 2)
                                             else r.reminder_type end);
    t := replace(t, '{for}',            case when coalesce(r.about, '') = '' then '' else ' for ' || r.about end);
    t := replace(t, '{about}',          coalesce(r.about, ''));
    t := replace(t, '{due_date}',       to_char(v_due, 'FMDay FMDD FMMonth YYYY'));
    t := replace(t, '{due_short}',      to_char(v_due, 'DD/MM/YYYY'));
    t := replace(t, '{at_time}',        case when v_time = '' then '' else ' at ' || v_time end);
    t := replace(t, '{time}',           v_time);
    t := replace(t, '{practice}',       coalesce(nullif(p.settings ->> 'displayName', ''), p.name));
    t := replace(t, '{practice_phone}', coalesce(p.settings ->> 'phone', ''));
    t := replace(t, '{practice_email}', coalesce(p.settings ->> 'replyTo', ''));
    return t;
end $$;

-- Queue the e-mail and / or text for one reminder (as update 3; appointment reminders
-- fall back to the appointment wording, not the practice's "please book" wording).
create or replace function public._rm_queue(r public.rm_reminders, p_by text) returns integer
language plpgsql security definer set search_path = public as $$
declare c rm_clients; p rm_practices; v_ch text; n integer := 0; v_body text; v_subject text; v_mobile text; t jsonb; v_appt boolean;
begin
    select * into c from rm_clients where id = r.client_id;
    select * into p from rm_practices where id = r.practice_id;
    if c.id is null or p.id is null then return 0; end if;
    t := coalesce(public._rm_type(p.settings, r.reminder_type), '{}'::jsonb);
    v_appt := r.due_time is not null or coalesce(t ->> 'purpose', '') = 'appointment';
    v_ch := case when r.channel = 'client' then c.contact_by else r.channel end;
    v_mobile := regexp_replace(coalesce(c.phone, ''), '[^0-9+]', '', 'g');

    if v_ch = 'none' or not c.active then
        insert into rm_messages(practice_id, client_id, reminder_id, channel, to_address, status, error, created_by)
        values (p.id, c.id, r.id, case when c.email <> '' then 'email' else 'sms' end, '', 'skipped',
                case when not c.active then 'Client is archived' else 'Client does not want reminders' end, p_by);
        return 0;
    end if;

    if v_ch in ('email','both') then
        v_subject := coalesce(nullif(t ->> 'emailSubject', ''),
                              case when v_appt then _rm_default('apptEmailSubject')
                                   else coalesce(nullif(p.settings ->> 'emailSubject', ''), _rm_default('emailSubject')) end);
        v_body := coalesce(nullif(r.message, ''), nullif(t ->> 'emailBody', ''),
                           case when v_appt then _rm_default('apptEmailBody')
                                else coalesce(nullif(p.settings ->> 'emailBody', ''), _rm_default('emailBody')) end);
        insert into rm_messages(practice_id, client_id, reminder_id, channel, to_address, subject, body, status, error, created_by)
        values (p.id, c.id, r.id, 'email', trim(c.email), _rm_fill(v_subject, c, r, p), _rm_fill(v_body, c, r, p),
                case when trim(c.email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then 'queued' else 'failed' end,
                case when trim(c.email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then '' else 'No e-mail address for this client' end, p_by);
        n := n + 1;
    end if;
    if v_ch in ('sms','both') then
        v_body := coalesce(nullif(r.message, ''), nullif(t ->> 'smsBody', ''),
                           case when v_appt then _rm_default('apptSmsBody')
                                else coalesce(nullif(p.settings ->> 'smsBody', ''), _rm_default('smsBody')) end);
        insert into rm_messages(practice_id, client_id, reminder_id, channel, to_address, body, status, error, created_by)
        values (p.id, c.id, r.id, 'sms', v_mobile, left(_rm_fill(v_body, c, r, p), 1000),
                case when length(v_mobile) >= 10 then 'queued' else 'failed' end,
                case when length(v_mobile) >= 10 then '' else 'No mobile number for this client' end, p_by);
        n := n + 1;
    end if;
    return n;
end $$;

-- Has the practice's sending hour come yet today? (settings.sendHour, default 9 = 9am)
create or replace function public._rm_send_time(p_practice uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_tz text; v_hour integer;
begin
    select coalesce(nullif(settings ->> 'timeZone', ''), 'Europe/London'),
           coalesce(nullif(settings ->> 'sendHour', '')::integer, 9)
      into v_tz, v_hour from rm_practices where id = p_practice;
    if v_tz is null or not exists (select 1 from pg_timezone_names where name = v_tz) then v_tz := 'Europe/London'; end if;
    return extract(hour from (now() at time zone v_tz)) >= greatest(0, least(coalesce(v_hour, 9), 23));
exception when others then
    return extract(hour from (now() at time zone 'Europe/London')) >= 9;
end $$;

-- The daily check (schedule): each practice once a day, from its sending hour.
create or replace function public.rm_run_due() returns integer
language plpgsql security definer set search_path = public as $$
declare p record; n integer := 0;
begin
    for p in select id from rm_practices where last_run_on is distinct from public.rm_today(id) loop
        if public._rm_send_time(p.id) then n := n + public._rm_run(p.id); end if;
    end loop;
    return n;
end $$;

-- The SMS phone (as update 1; the daily check it starts also waits for the sending hour).
create or replace function public.rm_sms_next(p_key text, p_info text default '', p_limit integer default 5) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_p uuid; r jsonb; v_lic boolean;
begin
    select id into v_p from rm_practices where sms_key_hash is not null and sms_key_hash = public._hash_secret(p_key);
    if v_p is null then raise exception 'Unknown SMS gateway key'; end if;
    update rm_practices set sms_seen_at = now(), sms_info = left(coalesce(p_info, ''), 200) where id = v_p;
    v_lic := public.rm_licensed(v_p);
    if not v_lic then
        return jsonb_build_object('practice', (select name from rm_practices where id = v_p), 'licensed', false, 'messages', '[]'::jsonb);
    end if;
    if (select last_run_on from rm_practices where id = v_p) is distinct from public.rm_today(v_p) and public._rm_send_time(v_p) then
        perform public._rm_run(v_p);
    end if;
    update rm_messages set status = 'queued' where practice_id = v_p and channel = 'sms' and status = 'sending'
       and taken_at < now() - interval '15 minutes';
    with m as (
        update rm_messages set status = 'sending', taken_at = now(), attempts = attempts + 1
         where id in (select id from rm_messages where practice_id = v_p and channel = 'sms' and status = 'queued'
                       order by id limit greatest(1, least(coalesce(p_limit, 5), 20)) for update skip locked)
         returning id, to_address, body
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'to', m.to_address, 'body', m.body) order by m.id), '[]'::jsonb) into r from m;
    return jsonb_build_object('practice', (select name from rm_practices where id = v_p), 'licensed', true, 'messages', r);
end $$;

revoke execute on function public._rm_default(text), public._rm_fill(text, public.rm_clients, public.rm_reminders, public.rm_practices),
    public._rm_queue(public.rm_reminders, text), public._rm_send_time(uuid), public.rm_run_due(),
    public.rm_sms_next(text, text, integer) from public, anon, authenticated;
grant execute on function public.rm_sms_next(text, text, integer) to anon, authenticated;
grant execute on function public.rm_run_due() to service_role;

notify pgrst, 'reload schema';
select 'Reminders update 4 done.' as result;
