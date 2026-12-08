-- ============================================================================
--  Reminders (web) - update 3: each kind of reminder can have its own wording
--
--  Run once after 001_reminders.sql: SQL Editor > New query > paste > Run.
--  Safe to run again.
--
--  settings.reminderTypes is now a list of kinds such as
--    {"name": "Hygienist", "every": 6, "unit": "month", "daysBefore": 14,
--     "emailSubject": "", "emailBody": "", "smsBody": ""}
--  (older practices have plain names - they still work). When a message is made,
--  the wording comes from, in order:
--    1. the reminder's own wording (for one client)
--    2. the kind of reminder's wording (Settings > Kinds of reminder)
--    3. the practice's standard wording (Settings > Standard wording)
--    4. the built-in wording
-- ============================================================================

-- The kind of reminder called p_name in a practice's settings (null if none / only a plain name).
create or replace function public._rm_type(p_settings jsonb, p_name text) returns jsonb
language sql immutable as $$
    select x from jsonb_array_elements(case when jsonb_typeof(p_settings -> 'reminderTypes') = 'array'
                                            then p_settings -> 'reminderTypes' else '[]'::jsonb end) x
     where jsonb_typeof(x) = 'object' and lower(trim(x ->> 'name')) = lower(trim(coalesce(p_name, '')))
     limit 1;
$$;

-- Queue the e-mail and / or text for one reminder (as update 1, with the kind's own wording).
create or replace function public._rm_queue(r public.rm_reminders, p_by text) returns integer
language plpgsql security definer set search_path = public as $$
declare c rm_clients; p rm_practices; v_ch text; n integer := 0; v_body text; v_subject text; v_mobile text; t jsonb;
begin
    select * into c from rm_clients where id = r.client_id;
    select * into p from rm_practices where id = r.practice_id;
    if c.id is null or p.id is null then return 0; end if;
    t := coalesce(public._rm_type(p.settings, r.reminder_type), '{}'::jsonb);
    v_ch := case when r.channel = 'client' then c.contact_by else r.channel end;
    v_mobile := regexp_replace(coalesce(c.phone, ''), '[^0-9+]', '', 'g');

    if v_ch = 'none' or not c.active then
        insert into rm_messages(practice_id, client_id, reminder_id, channel, to_address, status, error, created_by)
        values (p.id, c.id, r.id, case when c.email <> '' then 'email' else 'sms' end, '', 'skipped',
                case when not c.active then 'Client is archived' else 'Client does not want reminders' end, p_by);
        return 0;
    end if;

    if v_ch in ('email','both') then
        v_subject := coalesce(nullif(t ->> 'emailSubject', ''), nullif(p.settings ->> 'emailSubject', ''), _rm_default('emailSubject'));
        v_body := coalesce(nullif(r.message, ''), nullif(t ->> 'emailBody', ''), nullif(p.settings ->> 'emailBody', ''), _rm_default('emailBody'));
        insert into rm_messages(practice_id, client_id, reminder_id, channel, to_address, subject, body, status, error, created_by)
        values (p.id, c.id, r.id, 'email', trim(c.email), _rm_fill(v_subject, c, r, p), _rm_fill(v_body, c, r, p),
                case when trim(c.email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then 'queued' else 'failed' end,
                case when trim(c.email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then '' else 'No e-mail address for this client' end, p_by);
        n := n + 1;
    end if;
    if v_ch in ('sms','both') then
        v_body := coalesce(nullif(r.message, ''), nullif(t ->> 'smsBody', ''), nullif(p.settings ->> 'smsBody', ''), _rm_default('smsBody'));
        insert into rm_messages(practice_id, client_id, reminder_id, channel, to_address, body, status, error, created_by)
        values (p.id, c.id, r.id, 'sms', v_mobile, left(_rm_fill(v_body, c, r, p), 1000),
                case when length(v_mobile) >= 10 then 'queued' else 'failed' end,
                case when length(v_mobile) >= 10 then '' else 'No mobile number for this client' end, p_by);
        n := n + 1;
    end if;
    return n;
end $$;

revoke execute on function public._rm_type(jsonb, text), public._rm_queue(public.rm_reminders, text) from public, anon, authenticated;

notify pgrst, 'reload schema';
select 'Reminders update 3 done.' as result;
