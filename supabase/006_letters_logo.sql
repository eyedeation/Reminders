-- ============================================================================
--  Reminders (web) - update 6: reminders by letter, and the practice logo
--
--  Run once after 005_client_categories.sql: SQL Editor > New query > paste > Run.
--  Safe to run again.
--
--  Letters
--  * a client can be sent reminders by 'letter' (rm_clients.contact_by), and a
--    reminder can be sent by letter (rm_reminders.channel)
--  * a letter is queued in rm_messages (channel 'letter'): to_address = the
--    client's postal address (one line each), subject = the letter template's name,
--    body = the letter text with the words filled in. It waits in the Outbox
--    ("Letters to print") until someone prints it and marks it printed.
--  * templates live in settings.letterTemplates, e.g.
--      [{"name": "Recall letter", "body": "Dear {first_name}, ...", "showLogo": true}]
--    a kind of reminder can pick one ("letterTemplate": "Recall letter");
--    otherwise the first template is used, or the built-in letter wording
--
--  Logo
--  * the "rm-logos" storage bucket (public, images up to 1 MB): each practice's
--    logo is kept at <practice id>/..., uploaded by its practice admin;
--    settings.logoUrl is its address, settings.emailLogo = show it on e-mails
-- ============================================================================

-- ---------------------------------------------------------------- 'letter' allowed
alter table public.rm_clients drop constraint if exists rm_clients_contact_by_check;
alter table public.rm_clients add constraint rm_clients_contact_by_check
    check (contact_by in ('email','sms','both','letter','none'));
alter table public.rm_reminders drop constraint if exists rm_reminders_channel_check;
alter table public.rm_reminders add constraint rm_reminders_channel_check
    check (channel in ('client','email','sms','both','letter'));
alter table public.rm_messages drop constraint if exists rm_messages_channel_check;
alter table public.rm_messages add constraint rm_messages_channel_check
    check (channel in ('email','sms','letter'));

-- ---------------------------------------------------------------- wording
create or replace function public._rm_default(p_key text) returns text
language sql immutable as $$
    select case p_key
        when 'emailSubject' then 'Reminder from {practice}: your {type} is due'
        when 'emailBody' then E'Dear {first_name},\n\nThis is a reminder from {practice} that your {type}{for} is due on {due_date}.\n\nPlease call us on {practice_phone} to book an appointment.\n\nKind regards,\n{practice}'
        when 'smsBody' then 'Hi {first_name}, your {type}{for} at {practice} is due on {due_short}. Please call {practice_phone} to book.'
        when 'apptEmailSubject' then 'Your appointment at {practice} on {due_date}{at_time}'
        when 'apptEmailBody' then E'Dear {first_name},\n\nThis is a reminder of your {type}{for} at {practice} on {due_date}{at_time}.\n\nIf you can no longer come, please call us on {practice_phone} so we can offer the time to someone else.\n\nKind regards,\n{practice}'
        when 'apptSmsBody' then 'Hi {first_name}, reminder of your {type}{for} at {practice} on {due_short}{at_time}. Can''t make it? Please call {practice_phone}.'
        when 'letter' then E'Dear {first_name},\n\nOur records show that your {type}{for} is due on {due_date}.\n\nPlease telephone us on {practice_phone} to arrange an appointment at a time that suits you.\n\nYours sincerely,\n\n\n{practice}'
        when 'apptLetter' then E'Dear {first_name},\n\nThis is to remind you of your {type}{for} at {practice} on {due_date}{at_time}.\n\nIf you are unable to attend, please telephone us on {practice_phone} so that we can offer the time to someone else.\n\nYours sincerely,\n\n\n{practice}'
        else '' end;
$$;

-- A client's postal address, one line each (empty lines left out).
create or replace function public._rm_postal(c public.rm_clients) returns text
language sql immutable as $$
    select concat_ws(E'\n',
        nullif(trim(concat_ws(' ', nullif(trim(c.title), ''), nullif(trim(c.first_name), ''), nullif(trim(c.last_name), ''))), ''),
        nullif(trim(c.address1), ''), nullif(trim(c.address2), ''), nullif(trim(c.town), ''),
        nullif(trim(c.county), ''), nullif(upper(trim(c.postcode)), ''));
$$;

-- The letter template for a kind of reminder: the one it names, else the practice's first.
create or replace function public._rm_letter_template(p_settings jsonb, p_kind jsonb) returns jsonb
language sql immutable as $$
    with t as (
        select x, ord from jsonb_array_elements(case when jsonb_typeof(p_settings -> 'letterTemplates') = 'array'
                                                     then p_settings -> 'letterTemplates' else '[]'::jsonb end)
                           with ordinality as a(x, ord)
         where jsonb_typeof(x) = 'object' and coalesce(trim(x ->> 'name'), '') <> ''
    )
    select x from t
     order by (lower(trim(x ->> 'name')) = lower(trim(coalesce(p_kind ->> 'letterTemplate', '')))) desc, ord
     limit 1;
$$;

-- Queue the e-mail, text and / or letter for one reminder (as update 4, plus letters).
create or replace function public._rm_queue(r public.rm_reminders, p_by text) returns integer
language plpgsql security definer set search_path = public as $$
declare c rm_clients; p rm_practices; v_ch text; n integer := 0; v_body text; v_subject text; v_mobile text;
        t jsonb; v_appt boolean; lt jsonb; v_addr text;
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
    if v_ch = 'letter' then
        lt := public._rm_letter_template(p.settings, t);
        v_addr := public._rm_postal(c);
        v_body := coalesce(nullif(r.message, ''), nullif(lt ->> 'body', ''), _rm_default(case when v_appt then 'apptLetter' else 'letter' end));
        insert into rm_messages(practice_id, client_id, reminder_id, channel, to_address, subject, body, status, error, created_by)
        values (p.id, c.id, r.id, 'letter', v_addr, coalesce(nullif(trim(lt ->> 'name'), ''), 'Letter'), _rm_fill(v_body, c, r, p),
                case when trim(c.address1) <> '' and trim(c.postcode) <> '' then 'queued' else 'failed' end,
                case when trim(c.address1) <> '' and trim(c.postcode) <> '' then '' else 'No postal address for this client' end, p_by);
        n := n + 1;
    end if;
    return n;
end $$;

-- ---------------------------------------------------------------- the outbox
-- Try again / cancel (as update 1; a letter picks up a corrected postal address).
create or replace function public.rm_message_action(p_message bigint, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare m rm_messages; c rm_clients;
begin
    select * into m from rm_messages where id = p_message;
    if m.id is null or not public.rm_is_member(m.practice_id) then raise exception 'Not allowed'; end if;
    if p_action = 'cancel' then
        update rm_messages set status = 'cancelled' where id = m.id and status = 'queued';
    elsif p_action = 'retry' then
        select * into c from rm_clients where id = m.client_id;
        if m.channel = 'letter' and c.id is not null and (trim(c.address1) = '' or trim(c.postcode) = '') then
            raise exception 'This client still has no postal address - add it on their page first.';
        end if;
        update rm_messages set status = 'queued', error = '', attempts = 0, taken_at = null,
               to_address = case when c.id is null then to_address
                                 when channel = 'email' then trim(c.email)
                                 when channel = 'letter' then public._rm_postal(c)
                                 else regexp_replace(coalesce(c.phone, ''), '[^0-9+]', '', 'g') end
         where id = m.id and status in ('failed','cancelled');
    else
        raise exception 'Unknown action %', p_action;
    end if;
end $$;

-- Letters that have been printed (they move from "Letters to print" to Sent). Returns how many.
create or replace function public.rm_letters_printed(p_ids bigint[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
    update rm_messages set status = 'sent', sent_at = now(), attempts = attempts + 1
     where id = any(p_ids) and channel = 'letter' and status = 'queued' and public.rm_is_member(practice_id);
    get diagnostics n = row_count;
    return n;
end $$;

-- E-mails to send (as update 1, plus the practice logo when "show logo on e-mails" is on).
create or replace function public.rm_email_claim(p_practice uuid default null, p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
    update rm_messages set status = 'queued' where channel = 'email' and status = 'sending' and taken_at < now() - interval '15 minutes'
       and (p_practice is null or practice_id = p_practice);
    with m as (
        update rm_messages set status = 'sending', taken_at = now(), attempts = attempts + 1
         where id in (select x.id from rm_messages x
                       where x.channel = 'email' and x.status = 'queued' and (p_practice is null or x.practice_id = p_practice)
                         and public.rm_licensed(x.practice_id)
                       order by x.id limit greatest(1, least(coalesce(p_limit, 50), 200)) for update skip locked)
         returning id, practice_id, to_address, subject, body
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'to', m.to_address, 'subject', m.subject, 'body', m.body,
               'from_name', coalesce(nullif(p.settings ->> 'displayName', ''), p.name),
               'reply_to', coalesce(p.settings ->> 'replyTo', ''),
               'logo_url', case when p.settings ->> 'emailLogo' = 'true' then coalesce(p.settings ->> 'logoUrl', '') else '' end)
               order by m.id), '[]'::jsonb)
      into r from m join rm_practices p on p.id = m.practice_id;
    return r;
end $$;

revoke execute on function public._rm_default(text), public._rm_postal(public.rm_clients), public._rm_letter_template(jsonb, jsonb),
    public._rm_queue(public.rm_reminders, text), public.rm_email_claim(uuid, integer) from public, anon, authenticated;
revoke execute on function public.rm_message_action(bigint, text), public.rm_letters_printed(bigint[]) from public, anon;
grant execute on function public.rm_message_action(bigint, text), public.rm_letters_printed(bigint[]) to authenticated;
grant execute on function public.rm_email_claim(uuid, integer) to service_role;

-- ---------------------------------------------------------------- logo storage
-- Is this storage path inside a practice the signed-in person is the admin of? ("<practice id>/logo-....png")
create or replace function public.rm_logo_path_ok(p_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
    return public.rm_is_admin(split_part(coalesce(p_name, ''), '/', 1)::uuid);
exception when others then
    return false;
end $$;
revoke execute on function public.rm_logo_path_ok(text) from public, anon;
grant execute on function public.rm_logo_path_ok(text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rm-logos', 'rm-logos', true, 1048576, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists rm_logos_select on storage.objects;
create policy rm_logos_select on storage.objects for select to authenticated
    using (bucket_id = 'rm-logos' and public.rm_logo_path_ok(name));
drop policy if exists rm_logos_insert on storage.objects;
create policy rm_logos_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'rm-logos' and public.rm_logo_path_ok(name));
drop policy if exists rm_logos_update on storage.objects;
create policy rm_logos_update on storage.objects for update to authenticated
    using (bucket_id = 'rm-logos' and public.rm_logo_path_ok(name))
    with check (bucket_id = 'rm-logos' and public.rm_logo_path_ok(name));
drop policy if exists rm_logos_delete on storage.objects;
create policy rm_logos_delete on storage.objects for delete to authenticated
    using (bucket_id = 'rm-logos' and public.rm_logo_path_ok(name));
-- (anyone can view the logos - the bucket is public - so e-mails can show them)

notify pgrst, 'reload schema';
select 'Reminders update 6 done.' as result;
