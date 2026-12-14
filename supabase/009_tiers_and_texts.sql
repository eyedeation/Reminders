-- ============================================================================
--  Reminders (web) - update 9: price tiers, monthly allowances, and texts sent
--  for the practice through The SMS Works (paid for by EyeDeation)
--
--  Run once after 008_phone_link_email.sql: SQL Editor > New query > paste > Run.
--  Safe to run again.
--
--  Tiers (the Reminders plans in the CRM, app_plans.limits):
--    Tier 1 - Own phone        GBP15/month  100 e-mails, texts from the practice's own Android phone (unlimited)
--    Tier 2 - Texts included   GBP25/month  100 e-mails + 100 texts sent by EyeDeation (or their own phone)
--    Tier 3 - More texts       GBP35/month  200 e-mails + 200 texts sent by EyeDeation (or their own phone)
--  A practice's tier comes from its organisation's Reminders licence (its plan, or a plan
--  of the same name). No matching plan = Tier 1's allowances. EyeDeation can give one
--  practice different allowances with rm_practices.limits_override, e.g. {"texts": 300}.
--
--  Allowances run per calendar month (the practice's time zone). Over the allowance,
--  messages are "held" in the Outbox and go at the start of next month. Test messages
--  and phone set-up e-mails don't count. Letters and the phone's own texts are unlimited.
--
--  Texts by EyeDeation ("service"): the reminders-send Edge Function collects them with
--  rm_sms_service_claim and reports with rm_sms_service_done. Practices on Tier 2/3 can
--  choose their own phone instead (settings.textsVia = 'phone'); then rm_sms_next hands
--  them to the phone as before. settings.smsSender = the name texts come from (max 11).
-- ============================================================================

-- ---------------------------------------------------------------- plans and allowances
alter table public.app_plans add column if not exists limits jsonb not null default '{}'::jsonb;
alter table public.rm_practices add column if not exists limits_override jsonb null;

do $$
declare t record;
begin
    for t in select * from (values
        ('Tier 1 - Own phone', 'Up to 100 e-mails a month, and unlimited texts sent from your own Android phone. Letters and labels included.', 1500, 10, '{"emails": 100, "texts": 0}'::jsonb),
        ('Tier 2 - Texts included', 'Up to 100 e-mails and 100 texts a month, sent for you - no phone needed. Letters and labels included.', 2500, 20, '{"emails": 100, "texts": 100}'::jsonb),
        ('Tier 3 - More texts', 'Up to 200 e-mails and 200 texts a month, sent for you - no phone needed. Letters and labels included.', 3500, 30, '{"emails": 200, "texts": 200}'::jsonb)
    ) v(name, description, price, sort, limits)
    loop
        if exists (select 1 from app_plans where app_code = 'reminders' and name = t.name) then
            update app_plans set limits = t.limits where app_code = 'reminders' and name = t.name;
        else
            insert into app_plans(app_code, name, description, licence_model, billing_period, price_pence, max_devices, trial_days, active, sort_order, limits)
            values ('reminders', t.name, t.description, 'subscription', 'monthly', t.price, 1, 30, true, t.sort, t.limits);
        end if;
    end loop;
end $$;

-- ---------------------------------------------------------------- messages: held, and how texts went
alter table public.rm_messages add column if not exists via text not null default '';   -- texts: 'service' or 'phone'
alter table public.rm_messages drop constraint if exists rm_messages_status_check;
alter table public.rm_messages add constraint rm_messages_status_check
    check (status in ('queued','held','sending','sent','failed','cancelled','skipped'));

-- ---------------------------------------------------------------- helpers

-- This practice's plan and monthly allowances: {"plan": "...", "emails": 100, "texts": 0}
create or replace function public._rm_limits(p_practice uuid) returns jsonb
language sql stable security definer set search_path = public as $$
    with p as (select * from rm_practices where id = p_practice),
    l as (select l.* from licences l join p on p.organisation_id = l.organisation_id
           where l.app_code = 'reminders' and l.status in ('trial','active')
             and l.starts_on <= current_date and (l.ends_on is null or l.ends_on >= current_date)
           order by l.starts_on desc, l.created_at desc limit 1),
    ap as (select ap.* from l join app_plans ap on ap.app_code = 'reminders'
            and (ap.id = l.plan_id or (l.plan_id is null and lower(ap.name) = lower(l.plan)))
           order by (ap.id = l.plan_id) desc limit 1),
    b as (select jsonb_build_object('plan', coalesce((select name from ap), (select plan from l), ''), 'emails', 100, 'texts', 0)
                 || coalesce((select limits from ap), '{}'::jsonb)
                 || coalesce((select limits_override from p), '{}'::jsonb) as j)
    select jsonb_build_object('plan', b.j ->> 'plan',
                              'emails', coalesce((b.j ->> 'emails')::integer, 100),
                              'texts', coalesce((b.j ->> 'texts')::integer, 0))
      from b;
$$;

-- The practice's time zone, and the start of its current month.
create or replace function public._rm_tz(p_practice uuid) returns text
language sql stable security definer set search_path = public as $$
    select coalesce((select tz from (select coalesce(nullif(settings ->> 'timeZone', ''), 'Europe/London') tz
                                       from rm_practices where id = p_practice) x
                      where exists (select 1 from pg_timezone_names where name = x.tz)), 'Europe/London');
$$;
create or replace function public._rm_month_start(p_practice uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
    select date_trunc('month', now() at time zone public._rm_tz(p_practice)) at time zone public._rm_tz(p_practice);
$$;

-- Messages that don't count towards the allowance.
create or replace function public._rm_free(p_created_by text) returns boolean
language sql immutable as $$ select coalesce(p_created_by, '') in ('Test', 'Phone set-up') $$;

-- How many e-mails / service texts have gone this month.
create or replace function public._rm_used(p_practice uuid, p_kind text) returns integer
language sql stable security definer set search_path = public as $$
    select count(*)::integer from rm_messages
     where practice_id = p_practice and status in ('sending','sent') and not public._rm_free(created_by)
       and coalesce(sent_at, taken_at) >= public._rm_month_start(p_practice)
       and case p_kind when 'email' then channel = 'email' else channel = 'sms' and via = 'service' end;
$$;

-- How this practice's texts go: 'service' (EyeDeation) or 'phone' (their own Android phone).
create or replace function public._rm_texts_via(p_practice uuid) returns text
language sql stable security definer set search_path = public as $$
    select case when (public._rm_limits(p_practice) ->> 'texts')::integer > 0
                 and coalesce((select settings ->> 'textsVia' from rm_practices where id = p_practice), 'service') <> 'phone'
                then 'service' else 'phone' end;
$$;

-- The name texts come from: letters and numbers only, 11 at most (what UK networks accept).
create or replace function public._rm_sender(p_practice uuid) returns text
language sql stable security definer set search_path = public as $$
    select case when s ~ '[A-Za-z]' and length(s) >= 3 then s else 'Reminders' end
      from (select left(regexp_replace(coalesce(nullif(settings ->> 'smsSender', ''), nullif(settings ->> 'displayName', ''), name),
                                       '[^A-Za-z0-9]', '', 'g'), 11) s
              from rm_practices where id = p_practice) x;
$$;

-- "1 January"
create or replace function public._rm_next_month(p_practice uuid) returns text
language sql stable security definer set search_path = public as $$
    select to_char(date_trunc('month', now() at time zone public._rm_tz(p_practice)) + interval '1 month', 'FMDD FMMonth');
$$;

-- Take a practice's waiting messages of one kind, within its allowance; hold the rest.
-- p_kind: 'email' or 'service' (texts by EyeDeation). Returns the ids taken.
create or replace function public._rm_take(p_practice uuid, p_kind text, p_limit integer) returns bigint[]
language plpgsql security definer set search_path = public as $$
declare
    v_ch text := case when p_kind = 'email' then 'email' else 'sms' end;
    v_allow integer := (public._rm_limits(p_practice) ->> case when p_kind = 'email' then 'emails' else 'texts' end)::integer;
    v_left integer := greatest(0, v_allow - public._rm_used(p_practice, p_kind));
    v_ids bigint[];
begin
    with c as materialized (
        select id, created_by from rm_messages
         where practice_id = p_practice and channel = v_ch and status in ('queued','held')
         order by id for update skip locked),
    n as (select id, public._rm_free(created_by) free,
                 sum(case when public._rm_free(created_by) then 0 else 1 end) over (order by id) paid_n
            from c),
    take as (select id from n where free or paid_n <= v_left order by id limit greatest(1, least(coalesce(p_limit, 50), 200))),
    held as (update rm_messages set status = 'held',
                    error = format('Over this month''s allowance of %s %s - it will go on %s',
                                   v_allow, case when p_kind = 'email' then 'e-mails' else 'texts' end, public._rm_next_month(p_practice))
              where id in (select id from n where not free and paid_n > v_left) and status = 'queued'
              returning id),
    upd as (update rm_messages set status = 'sending', taken_at = now(), attempts = attempts + 1, error = '',
                   via = case when p_kind = 'service' then 'service' else via end
             where id in (select id from take)
             returning id)
    select coalesce(array_agg(id order by id), '{}') into v_ids from upd;
    return v_ids;
end $$;

-- ---------------------------------------------------------------- e-mails (Edge Function, service role)
create or replace function public.rm_email_claim(p_practice uuid default null, p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_p uuid; v_ids bigint[] := '{}'; r jsonb;
begin
    update rm_messages set status = 'queued' where channel = 'email' and status = 'sending' and taken_at < now() - interval '15 minutes'
       and (p_practice is null or practice_id = p_practice);
    for v_p in select distinct practice_id from rm_messages
                where channel = 'email' and status in ('queued','held') and (p_practice is null or practice_id = p_practice) loop
        continue when not public.rm_licensed(v_p);
        v_ids := v_ids || public._rm_take(v_p, 'email', greatest(1, coalesce(p_limit, 50) - coalesce(array_length(v_ids, 1), 0)));
        exit when coalesce(array_length(v_ids, 1), 0) >= coalesce(p_limit, 50);
    end loop;
    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'to', m.to_address, 'subject', m.subject, 'body', m.body,
               'from_name', coalesce(nullif(p.settings ->> 'displayName', ''), p.name),
               'reply_to', coalesce(p.settings ->> 'replyTo', ''),
               'logo_url', case when p.settings ->> 'emailLogo' = 'true' then coalesce(p.settings ->> 'logoUrl', '') else '' end)
               order by m.id), '[]'::jsonb)
      into r from rm_messages m join rm_practices p on p.id = m.practice_id where m.id = any(v_ids);
    return r;
end $$;

-- ---------------------------------------------------------------- texts by EyeDeation (Edge Function, service role)
create or replace function public.rm_sms_service_claim(p_practice uuid default null, p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_p uuid; v_ids bigint[] := '{}'; r jsonb;
begin
    update rm_messages set status = 'queued' where channel = 'sms' and via = 'service' and status = 'sending'
       and taken_at < now() - interval '15 minutes' and (p_practice is null or practice_id = p_practice);
    for v_p in select distinct practice_id from rm_messages
                where channel = 'sms' and status in ('queued','held') and (p_practice is null or practice_id = p_practice) loop
        continue when not public.rm_licensed(v_p) or public._rm_texts_via(v_p) <> 'service';
        v_ids := v_ids || public._rm_take(v_p, 'service', greatest(1, coalesce(p_limit, 50) - coalesce(array_length(v_ids, 1), 0)));
        exit when coalesce(array_length(v_ids, 1), 0) >= coalesce(p_limit, 50);
    end loop;
    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'to', m.to_address, 'body', m.body,
               'sender', public._rm_sender(m.practice_id)) order by m.id), '[]'::jsonb)
      into r from rm_messages m where m.id = any(v_ids);
    return r;
end $$;

create or replace function public.rm_sms_service_done(p_message bigint, p_ok boolean, p_error text default '', p_ref text default '') returns void
language sql security definer set search_path = public as $$
    update rm_messages set status = case when p_ok then 'sent' else 'failed' end,
                           sent_at = case when p_ok then now() end,
                           error = left(coalesce(p_error, ''), 300), provider_ref = left(coalesce(p_ref, ''), 100)
     where id = p_message and channel = 'sms' and via = 'service';
$$;

-- ---------------------------------------------------------------- the practice's own phone (as update 4, only when it is the phone's job)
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
    if public._rm_texts_via(v_p) <> 'phone' then   -- EyeDeation sends this practice's texts
        return jsonb_build_object('practice', (select name from rm_practices where id = v_p), 'licensed', true, 'mode', 'service', 'messages', '[]'::jsonb);
    end if;
    update rm_messages set status = 'queued' where practice_id = v_p and channel = 'sms' and status = 'sending'
       and taken_at < now() - interval '15 minutes';
    with m as (
        update rm_messages set status = 'sending', taken_at = now(), attempts = attempts + 1, via = 'phone', error = ''
         where id in (select id from rm_messages where practice_id = v_p and channel = 'sms' and status in ('queued','held')
                       order by id limit greatest(1, least(coalesce(p_limit, 5), 20)) for update skip locked)
         returning id, to_address, body
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'to', m.to_address, 'body', m.body) order by m.id), '[]'::jsonb) into r from m;
    return jsonb_build_object('practice', (select name from rm_practices where id = v_p), 'licensed', true, 'mode', 'phone', 'messages', r);
end $$;

-- ---------------------------------------------------------------- the app: this month's use
create or replace function public.rm_usage(p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_l jsonb; v_from timestamptz;
begin
    if not public.rm_is_member(p_practice) then raise exception 'Not allowed'; end if;
    v_l := public._rm_limits(p_practice);
    v_from := public._rm_month_start(p_practice);
    return v_l || jsonb_build_object(
        'emails_used', public._rm_used(p_practice, 'email'),
        'texts_used', public._rm_used(p_practice, 'service'),
        'phone_texts', (select count(*) from rm_messages where practice_id = p_practice and channel = 'sms' and via = 'phone'
                          and status = 'sent' and sent_at >= v_from),
        'held_emails', (select count(*) from rm_messages where practice_id = p_practice and channel = 'email' and status = 'held'),
        'held_texts', (select count(*) from rm_messages where practice_id = p_practice and channel = 'sms' and status = 'held'),
        'texts_via', public._rm_texts_via(p_practice),
        'sender', public._rm_sender(p_practice),
        'next_month', public._rm_next_month(p_practice));
end $$;

-- ---------------------------------------------------------------- Outbox: a held message can be cancelled too
create or replace function public.rm_message_action(p_message bigint, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare m rm_messages; c rm_clients;
begin
    select * into m from rm_messages where id = p_message;
    if m.id is null or not public.rm_is_member(m.practice_id) then raise exception 'Not allowed'; end if;
    if p_action = 'cancel' then
        update rm_messages set status = 'cancelled' where id = m.id and status in ('queued','held');
    elsif p_action = 'retry' then
        select * into c from rm_clients where id = m.client_id;
        if m.channel = 'letter' and c.id is not null and (trim(c.address1) = '' or trim(c.postcode) = '') then
            raise exception 'This client still has no postal address - add it on their page first.';
        end if;
        update rm_messages set status = 'queued', error = '', attempts = 0, taken_at = null, via = '',
               to_address = case when c.id is null then to_address
                                 when channel = 'email' then trim(c.email)
                                 when channel = 'letter' then public._rm_postal(c)
                                 else regexp_replace(coalesce(c.phone, ''), '[^0-9+]', '', 'g') end
         where id = m.id and status in ('failed','cancelled');
    else
        raise exception 'Unknown action %', p_action;
    end if;
end $$;

-- ---------------------------------------------------------------- the CRM: plan and this month's use per practice
create or replace function public.rm_practice_summaries(p_org uuid) returns jsonb
language sql stable security definer set search_path = public as $$
    select case when not public.is_platform_admin() then null else coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'created_at', p.created_at,
        'users', (select count(*) from rm_members m where m.practice_id = p.id),
        'invites', (select count(*) from rm_invites i where i.practice_id = p.id),
        'clients', (select count(*) from rm_clients c where c.practice_id = p.id and c.active),
        'reminders', (select count(*) from rm_reminders r where r.practice_id = p.id and r.status = 'active'),
        'emails_30', (select count(*) from rm_messages x where x.practice_id = p.id and x.channel = 'email' and x.status = 'sent' and x.sent_at > now() - interval '30 days'),
        'texts_30', (select count(*) from rm_messages x where x.practice_id = p.id and x.channel = 'sms' and x.status = 'sent' and x.sent_at > now() - interval '30 days'),
        'plan', public._rm_limits(p.id),
        'emails_month', public._rm_used(p.id, 'email'),
        'service_texts_month', public._rm_used(p.id, 'service'),
        'texts_via', public._rm_texts_via(p.id),
        'sms_seen_at', p.sms_seen_at) order by p.name), '[]'::jsonb) end
      from rm_practices p where p.organisation_id = p_org;
$$;

-- ---------------------------------------------------------------- permissions
revoke execute on function public._rm_limits(uuid), public._rm_tz(uuid), public._rm_month_start(uuid), public._rm_free(text),
    public._rm_used(uuid, text), public._rm_texts_via(uuid), public._rm_sender(uuid), public._rm_next_month(uuid),
    public._rm_take(uuid, text, integer), public.rm_email_claim(uuid, integer),
    public.rm_sms_service_claim(uuid, integer), public.rm_sms_service_done(bigint, boolean, text, text),
    public.rm_sms_next(text, text, integer), public.rm_usage(uuid), public.rm_message_action(bigint, text),
    public.rm_practice_summaries(uuid)
    from public, anon, authenticated;
grant execute on function public.rm_email_claim(uuid, integer), public.rm_sms_service_claim(uuid, integer),
    public.rm_sms_service_done(bigint, boolean, text, text) to service_role;
grant execute on function public.rm_sms_next(text, text, integer) to anon, authenticated;
grant execute on function public.rm_usage(uuid), public.rm_message_action(bigint, text), public.rm_practice_summaries(uuid) to authenticated;

notify pgrst, 'reload schema';
select 'Reminders update 9 done.' as result;
