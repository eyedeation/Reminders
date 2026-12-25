-- ============================================================================
--  MyRemindersEZ (web) - update 10: the new name and address
--
--  Run once after 009_tiers_and_texts.sql: SQL Editor > New query > paste > Run.
--  Safe to run again.
--
--  * The app is now MyRemindersEZ at https://app.myremindersez.com
--    (remind.eyedeation.com still works and forwards there).
--  * The CRM's Apps list gets the new name and web address.
--  * The phone set-up e-mail ("E-mail it") accepts links on the new address
--    and is signed MyRemindersEZ.
-- ============================================================================

update public.apps
   set name = 'MyRemindersEZ',
       url  = 'https://app.myremindersez.com'
 where code = 'reminders';

create or replace function public.rm_send_phone_link(p_practice uuid, p_to text, p_code text, p_link text) returns bigint
language plpgsql security definer set search_path = public as $$
declare
    p rm_practices;
    v_id bigint;
    v_to text := trim(coalesce(p_to, ''));
    v_code text := public._rm_code(p_code);
    v_link text := trim(coalesce(p_link, ''));
    v_name text;
begin
    if not public.rm_is_admin(p_practice) then raise exception 'Only the practice admin can do that'; end if;
    if v_to !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Please enter an e-mail address'; end if;
    select * into p from rm_practices where id = p_practice;
    if length(v_code) <> 8 or p.sms_code_hash is distinct from public._hash_secret(v_code)
       or p.sms_code_used_at is not null or p.sms_code_expires <= now() then
        raise exception 'That set-up link has been used or has run out - make a new one';
    end if;
    -- only a link to this website (app.myremindersez.com, remind.eyedeation.com, or its Netlify address)
    if v_link !~ ('^https://([A-Za-z0-9-]+\.)*(myremindersez\.com|eyedeation\.com|netlify\.app)(/[A-Za-z0-9._-]+)*/phone\.html\?c=' || v_code || '$') then
        raise exception 'The set-up link doesn''t look right';
    end if;
    v_name := coalesce(nullif(p.settings ->> 'displayName', ''), p.name);
    insert into rm_messages(practice_id, channel, to_address, subject, body, created_by)
    values (p_practice, 'email', v_to, 'Set up ' || v_name || '''s text phone',
            'Hello,' || E'\n\n' ||
            'To send ' || v_name || '''s reminder texts from an Android phone:' || E'\n\n' ||
            '1. On the phone, open this link in Chrome:' || E'\n' || v_link || E'\n\n' ||
            '2. Follow the steps on that page: download the "Reminders SMS" app, install it, then tap "Connect this phone". ' ||
            'Nobody needs to sign in on the phone.' || E'\n\n' ||
            'Use a phone that stays at the practice, plugged in, switched on and with signal. Clients will see its number.' || E'\n\n' ||
            'If the app asks for a connection code, it is ' || substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4) || '. ' ||
            'The link works once and runs out on ' || to_char(p.sms_code_expires at time zone 'Europe/London', 'FMDay FMDD FMMonth') || '.' || E'\n\n' ||
            'MyRemindersEZ by EyeDeation',
            'Phone set-up')
    returning id into v_id;
    return v_id;
end $$;

revoke execute on function public.rm_send_phone_link(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.rm_send_phone_link(uuid, text, text, text) to authenticated;

notify pgrst, 'reload schema';
select 'MyRemindersEZ update 10 done.' as result;
