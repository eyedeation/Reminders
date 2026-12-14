-- ============================================================================
--  Reminders (web) - update 7: connect the text phone with a code
--
--  Run once after 006_letters_logo.sql: SQL Editor > New query > paste > Run.
--  Safe to run again.
--
--  The practice admin (on a PC) makes a connection code, e.g. "K7MP-4QX2", and
--  sends the practice the link remind.eyedeation.com/phone.html?c=K7MP4QX2.
--  On the phone, that page has the app to download and a "Connect" button; the
--  app swaps the code for its own key (rm_sms_pair). Nobody signs in on the phone.
--  * a code lasts 7 days and works once; a new code replaces an unused one
--  * the phone that is connected now keeps working until the code is used
--  * too many wrong codes in 10 minutes (from anyone) pauses connecting for a while
-- ============================================================================

alter table public.rm_practices add column if not exists sms_code_hash    text null;
alter table public.rm_practices add column if not exists sms_code_expires timestamptz null;
alter table public.rm_practices add column if not exists sms_code_used_at timestamptz null;

create table if not exists public.rm_sms_pair_fails (at timestamptz not null default now());
alter table public.rm_sms_pair_fails enable row level security;   -- no policies: functions only

-- "k7mp-4qx2 " -> "K7MP4QX2"
create or replace function public._rm_code(p text) returns text
language sql immutable as $$ select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) $$;

-- Practice admin: a new connection code (shown once, as XXXX-XXXX).
create or replace function public.rm_new_sms_code(p_practice uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
    v_abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   -- no 0/O, 1/I
    v_b bytea := extensions.gen_random_bytes(8);
    v_code text := '';
begin
    if not public.rm_is_admin(p_practice) then raise exception 'Only the practice admin can do that'; end if;
    for i in 0..7 loop
        v_code := v_code || substr(v_abc, (get_byte(v_b, i) % 32) + 1, 1);
    end loop;
    update rm_practices set sms_code_hash = public._hash_secret(v_code), sms_code_expires = now() + interval '7 days',
                            sms_code_used_at = null
     where id = p_practice;
    return substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4);
end $$;

-- The phone app: swap a connection code for the phone's own key. Replies {key, practice} or {error}.
create or replace function public.rm_sms_pair(p_code text, p_info text default '') returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
    v_code text := public._rm_code(p_code);
    v_p rm_practices;
    v_key text := 'rmsms_' || encode(extensions.gen_random_bytes(24), 'hex');
begin
    delete from rm_sms_pair_fails where at < now() - interval '1 hour';
    if (select count(*) from rm_sms_pair_fails where at > now() - interval '10 minutes') >= 30 then
        return jsonb_build_object('error', 'Too many tries - please wait 10 minutes and try again.');
    end if;
    if length(v_code) = 8 then
        select * into v_p from rm_practices
         where sms_code_hash = public._hash_secret(v_code) and sms_code_used_at is null and sms_code_expires > now();
    end if;
    if v_p.id is null then
        insert into rm_sms_pair_fails default values;   -- (kept: a reply, not an error, so this isn't undone)
        return jsonb_build_object('error', 'That connection code is not right, has been used, or has run out. Ask for a new one.');
    end if;
    update rm_practices set sms_key_hash = public._hash_secret(v_key), sms_seen_at = now(),
                            sms_info = left(coalesce(p_info, ''), 200), sms_code_used_at = now()
     where id = v_p.id;
    return jsonb_build_object('key', v_key, 'practice', v_p.name);
end $$;

-- The phone set-up page: what this code is for, and has the phone connected yet?
create or replace function public.rm_sms_code_status(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_code text := public._rm_code(p_code); v_p rm_practices;
begin
    if length(v_code) = 8 then
        select * into v_p from rm_practices where sms_code_hash = public._hash_secret(v_code);
    end if;
    if v_p.id is null then return jsonb_build_object('state', 'unknown'); end if;
    return jsonb_build_object(
        'practice', coalesce(nullif(v_p.settings ->> 'displayName', ''), v_p.name),
        'state', case when v_p.sms_code_used_at is not null then 'connected'
                      when v_p.sms_code_expires <= now() then 'expired' else 'waiting' end,
        'seen_at', case when v_p.sms_code_used_at is not null then v_p.sms_seen_at end,
        'expires', v_p.sms_code_expires);
end $$;

revoke execute on function public._rm_code(text), public.rm_new_sms_code(uuid), public.rm_sms_pair(text, text),
    public.rm_sms_code_status(text) from public, anon, authenticated;
grant execute on function public.rm_new_sms_code(uuid) to authenticated;
grant execute on function public.rm_sms_pair(text, text), public.rm_sms_code_status(text) to anon, authenticated;

notify pgrst, 'reload schema';
select 'Reminders update 7 done.' as result;
