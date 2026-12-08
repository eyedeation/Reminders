-- ============================================================================
--  Reminders (web) - update 1: practices, clients, reminders and the outbox
--
--  Run once in Supabase, in the SAME project as Virtual Waiter and the CRM
--  (qbofismwnhpugckwelir), after Virtual Waiter's updates up to 016:
--  SQL Editor > New query > paste > Run. Safe to run again.
--
--  It links to the CRM in the same way as Virtual Waiter:
--    * a practice (rm_practices) belongs to a CRM organisation
--    * it can only be used while that organisation has a live 'reminders'
--      licence (licence_ok) - every rule below checks this, in the database
--    * only EyeDeation admins create practices (in the CRM); they invite the
--      practice's admin, who invites the rest of the staff
--    * same logins as every other EyeDeation app
--
--  Tables (all start rm_ so they never clash with another app's):
--    rm_practices   a dentist / optician / vet practice; settings = message wording etc.
--    rm_members     who works there: 'admin' (settings, staff) or 'staff'
--    rm_invites     e-mail invitations, accepted when that person signs in
--    rm_clients     the practice's clients (name, address, e-mail, mobile...)
--    rm_reminders   one-off or repeating reminders for a client
--    rm_messages    the outbox: every e-mail and text, queued -> sent / failed
--
--  How a reminder is sent:
--    1. Each day (and whenever the app is opened or a reminder saved), _rm_run()
--       queues an e-mail and/or a text for each reminder that is due within its
--       "days before" notice. A repeating reminder then moves on to its next date.
--    2. E-mails: the "reminders-send" Edge Function sends queued e-mails.
--    3. Texts: the practice's Android phone (the SMS gateway app) collects queued
--       texts with its key and sends them from the phone's own SIM.
-- ============================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- the app in the CRM
insert into public.apps(code, name, description, url, active, sort_order, kind)
values ('reminders', 'Reminders', 'Appointment and recall reminders by e-mail and text, for dentists, opticians and vets', '', true, 30, 'web')
on conflict (code) do nothing;

-- ---------------------------------------------------------------- tables

create table if not exists public.rm_practices (
    id               uuid primary key default gen_random_uuid(),
    organisation_id  uuid null references public.organisations(id) on delete set null,
    name             text not null,
    settings         jsonb not null default '{}'::jsonb,
    last_run_on      date null,                      -- the last day reminders were checked
    sms_key_hash     text null,                      -- the SMS gateway phone's key (hashed)
    sms_seen_at      timestamptz null,
    sms_info         text not null default '',
    created_at       timestamptz not null default now()
);
create index if not exists ix_rm_practices_org on public.rm_practices(organisation_id);

create table if not exists public.rm_members (
    practice_id   uuid not null references public.rm_practices(id) on delete cascade,
    user_id       uuid not null references auth.users(id) on delete cascade,
    role          text not null default 'staff' check (role in ('admin','staff')),
    display_name  text not null default '',
    email         text not null default '',
    created_at    timestamptz not null default now(),
    primary key (practice_id, user_id)
);
create index if not exists ix_rm_members_user on public.rm_members(user_id);

create table if not exists public.rm_invites (
    id            uuid primary key default gen_random_uuid(),
    practice_id   uuid not null references public.rm_practices(id) on delete cascade,
    email         text not null,
    role          text not null default 'staff' check (role in ('admin','staff')),
    display_name  text not null default '',
    created_at    timestamptz not null default now(),
    unique (practice_id, email)
);
create index if not exists ix_rm_invites_email on public.rm_invites(lower(email));

create table if not exists public.rm_clients (
    id            bigint generated always as identity primary key,
    practice_id   uuid not null references public.rm_practices(id) on delete cascade,
    title         text not null default '',
    first_name    text not null default '',
    last_name     text not null default '',
    address1      text not null default '',
    address2      text not null default '',
    town          text not null default '',
    county        text not null default '',
    postcode      text not null default '',
    email         text not null default '',
    phone         text not null default '',             -- mobile, for texts
    other_phone   text not null default '',
    contact_by    text not null default 'both' check (contact_by in ('email','sms','both','none')),
    reference     text not null default '',             -- the practice's own record number
    notes         text not null default '',
    active        boolean not null default true,         -- false = archived (no reminders sent)
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now(),
    unique (practice_id, id)
);
create index if not exists ix_rm_clients_practice on public.rm_clients(practice_id, last_name, first_name);

create table if not exists public.rm_reminders (
    id                 bigint generated always as identity primary key,
    practice_id        uuid not null,
    client_id          bigint not null,
    reminder_type      text not null default '',         -- e.g. 'Check-up', 'Eye test', 'Booster'
    about              text not null default '',         -- who it's for if not the client, e.g. the pet's name
    due_on             date not null,
    repeat_every       integer null check (repeat_every is null or repeat_every between 1 and 120),  -- null = one-off
    repeat_unit        text null check (repeat_unit is null or repeat_unit in ('day','week','month','year')),
    notify_days_before integer not null default 7 check (notify_days_before between 0 and 365),
    channel            text not null default 'client' check (channel in ('client','email','sms','both')),
    message            text not null default '',         -- '' = the practice's standard wording
    status             text not null default 'active' check (status in ('active','finished','stopped')),
    last_sent_due      date null,                        -- the due date the last reminder was sent for
    last_sent_at       timestamptz null,
    notes              text not null default '',
    created_at         timestamptz not null default now(),
    created_by         uuid null default auth.uid(),
    foreign key (practice_id, client_id) references public.rm_clients(practice_id, id) on delete cascade,
    check ((repeat_every is null) = (repeat_unit is null))
);
create index if not exists ix_rm_reminders_due on public.rm_reminders(practice_id, status, due_on);
create index if not exists ix_rm_reminders_client on public.rm_reminders(client_id);

create table if not exists public.rm_messages (
    id            bigint generated always as identity primary key,
    practice_id   uuid not null references public.rm_practices(id) on delete cascade,
    client_id     bigint null references public.rm_clients(id) on delete set null,
    reminder_id   bigint null references public.rm_reminders(id) on delete set null,
    channel       text not null check (channel in ('email','sms')),
    to_address    text not null default '',
    subject       text not null default '',
    body          text not null default '',
    status        text not null default 'queued' check (status in ('queued','sending','sent','failed','cancelled','skipped')),
    error         text not null default '',
    provider_ref  text not null default '',
    attempts      integer not null default 0,
    created_by    text not null default '',            -- 'Automatic' or the person's name
    created_at    timestamptz not null default now(),
    taken_at      timestamptz null,
    sent_at       timestamptz null
);
create index if not exists ix_rm_messages_practice on public.rm_messages(practice_id, created_at desc);
create index if not exists ix_rm_messages_queue on public.rm_messages(channel, status, id);
create index if not exists ix_rm_messages_client on public.rm_messages(client_id);

-- ---------------------------------------------------------------- who may do what

-- Is this practice's organisation licensed for Reminders today?
create or replace function public.rm_licensed(p_practice uuid) returns boolean
language sql stable security definer set search_path = public as $$
    select coalesce((select public.licence_ok(organisation_id, 'reminders') from rm_practices where id = p_practice), false);
$$;
create or replace function public.rm_is_member(p_practice uuid) returns boolean
language sql stable security definer set search_path = public as $$
    select exists (select 1 from rm_members where practice_id = p_practice and user_id = auth.uid())
       and public.rm_licensed(p_practice);
$$;
create or replace function public.rm_is_admin(p_practice uuid) returns boolean
language sql stable security definer set search_path = public as $$
    select exists (select 1 from rm_members where practice_id = p_practice and user_id = auth.uid() and role = 'admin')
       and public.rm_licensed(p_practice);
$$;
-- Today's date where the practice is (default UK time).
create or replace function public.rm_today(p_practice uuid) returns date
language plpgsql stable security definer set search_path = public as $$
declare v_tz text;
begin
    select coalesce(nullif(settings ->> 'timeZone', ''), 'Europe/London') into v_tz from rm_practices where id = p_practice;
    if v_tz is null or not exists (select 1 from pg_timezone_names where name = v_tz) then v_tz := 'Europe/London'; end if;
    return (now() at time zone v_tz)::date;
end $$;

-- ---------------------------------------------------------------- row-level security

alter table public.rm_practices enable row level security;
alter table public.rm_members   enable row level security;
alter table public.rm_invites   enable row level security;
alter table public.rm_clients   enable row level security;
alter table public.rm_reminders enable row level security;
alter table public.rm_messages  enable row level security;

revoke all on public.rm_practices, public.rm_members, public.rm_invites, public.rm_clients,
    public.rm_reminders, public.rm_messages from anon, authenticated;

-- practices: staff see theirs; the practice admin can rename it and change its settings.
-- EyeDeation admins see and look after every practice (but not its clients or messages).
grant select, delete on public.rm_practices to authenticated;
grant update (name, settings) on public.rm_practices to authenticated;
drop policy if exists rm_practices_select on public.rm_practices;
create policy rm_practices_select on public.rm_practices for select to authenticated
    using (public.rm_is_member(id) or public.is_platform_admin());
drop policy if exists rm_practices_update on public.rm_practices;
create policy rm_practices_update on public.rm_practices for update to authenticated
    using (public.rm_is_admin(id) or public.is_platform_admin()) with check (public.rm_is_admin(id) or public.is_platform_admin());
drop policy if exists rm_practices_delete on public.rm_practices;
create policy rm_practices_delete on public.rm_practices for delete to authenticated using (public.is_platform_admin());

-- members: everyone at the practice sees the team; the practice admin changes roles / names and removes people.
-- People join only through an invitation (rm_accept_invites).
grant select, delete on public.rm_members to authenticated;
grant update (role, display_name) on public.rm_members to authenticated;
drop policy if exists rm_members_select on public.rm_members;
create policy rm_members_select on public.rm_members for select to authenticated
    using (public.rm_is_member(practice_id) or user_id = auth.uid() or public.is_platform_admin());
drop policy if exists rm_members_update on public.rm_members;
create policy rm_members_update on public.rm_members for update to authenticated
    using (public.rm_is_admin(practice_id) or public.is_platform_admin())
    with check (public.rm_is_admin(practice_id) or public.is_platform_admin());
drop policy if exists rm_members_delete on public.rm_members;
create policy rm_members_delete on public.rm_members for delete to authenticated
    using ((public.rm_is_admin(practice_id) and user_id <> auth.uid()) or public.is_platform_admin());

grant select, insert, update, delete on public.rm_invites to authenticated;
drop policy if exists rm_invites_all on public.rm_invites;
create policy rm_invites_all on public.rm_invites for all to authenticated
    using (public.rm_is_admin(practice_id) or public.is_platform_admin())
    with check (public.rm_is_admin(practice_id) or public.is_platform_admin());

-- clients and reminders: everyone at the practice (that is the job). Not EyeDeation staff.
grant select, insert, update, delete on public.rm_clients, public.rm_reminders to authenticated;
drop policy if exists rm_clients_all on public.rm_clients;
create policy rm_clients_all on public.rm_clients for all to authenticated
    using (public.rm_is_member(practice_id)) with check (public.rm_is_member(practice_id));
drop policy if exists rm_reminders_all on public.rm_reminders;
create policy rm_reminders_all on public.rm_reminders for all to authenticated
    using (public.rm_is_member(practice_id)) with check (public.rm_is_member(practice_id));

-- the outbox: read-only to the practice; written by the functions below.
grant select on public.rm_messages to authenticated;
drop policy if exists rm_messages_select on public.rm_messages;
create policy rm_messages_select on public.rm_messages for select to authenticated using (public.rm_is_member(practice_id));

grant usage on sequence public.rm_clients_id_seq, public.rm_reminders_id_seq to authenticated;

-- keep updated_at current
create or replace function public._rm_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists rm_clients_touch on public.rm_clients;
create trigger rm_clients_touch before update on public.rm_clients for each row execute function public._rm_touch();

-- ---------------------------------------------------------------- signing in (the app)

-- Join every practice I've been invited to (by my e-mail address). Returns how many.
create or replace function public.rm_accept_invites() returns integer
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(coalesce(auth.jwt() ->> 'email', '')); r record; n integer := 0;
        v_name text := coalesce(auth.jwt() -> 'user_metadata' ->> 'name', '');
begin
    if auth.uid() is null or v_email = '' then return 0; end if;
    for r in select * from rm_invites where lower(email) = v_email loop
        insert into rm_members(practice_id, user_id, role, display_name, email)
        values (r.practice_id, auth.uid(), r.role, coalesce(nullif(r.display_name, ''), v_name), v_email)
        on conflict (practice_id, user_id) do update set role = excluded.role;
        delete from rm_invites where id = r.id;
        n := n + 1;
    end loop;
    return n;
end $$;

-- My practices, my role in each, and whether each is licensed (licensed false = can't be used).
create or replace function public.rm_my_practices() returns jsonb
language sql stable security definer set search_path = public as $$
    select coalesce(jsonb_agg(jsonb_build_object(
               'role', m.role, 'display_name', m.display_name,
               'licensed', public.rm_licensed(p.id),
               'practice', jsonb_build_object('id', p.id, 'name', p.name, 'settings', p.settings,
                               'organisation_id', p.organisation_id))
               order by p.name), '[]'::jsonb)
      from rm_members m join rm_practices p on p.id = m.practice_id
     where m.user_id = auth.uid();
$$;

-- ---------------------------------------------------------------- making the messages

-- The standard wording (a practice can change it on Settings).
create or replace function public._rm_default(p_key text) returns text
language sql immutable as $$
    select case p_key
        when 'emailSubject' then 'Reminder from {practice}: your {type} is due'
        when 'emailBody' then E'Dear {first_name},\n\nThis is a reminder from {practice} that your {type}{for} is due on {due_date}.\n\nPlease call us on {practice_phone} to book an appointment.\n\nKind regards,\n{practice}'
        when 'smsBody' then 'Hi {first_name}, your {type}{for} at {practice} is due on {due_short}. Please call {practice_phone} to book.'
        else '' end;
$$;

-- Fill in {first_name}, {due_date} and the rest.
create or replace function public._rm_fill(p_text text, c public.rm_clients, r public.rm_reminders, p public.rm_practices) returns text
language plpgsql stable set search_path = public as $$
declare t text := coalesce(p_text, ''); v_due date := coalesce(r.due_on, current_date);
begin
    t := replace(t, '{title}',          coalesce(c.title, ''));
    t := replace(t, '{first_name}',     coalesce(nullif(c.first_name, ''), nullif(trim(c.title || ' ' || c.last_name), ''), 'there'));
    t := replace(t, '{last_name}',      coalesce(c.last_name, ''));
    t := replace(t, '{full_name}',      trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')));
    t := replace(t, '{type}',           coalesce(nullif(r.reminder_type, ''), 'appointment'));
    t := replace(t, '{for}',            case when coalesce(r.about, '') = '' then '' else ' for ' || r.about end);
    t := replace(t, '{about}',          coalesce(r.about, ''));
    t := replace(t, '{due_date}',       to_char(v_due, 'FMDay FMDD FMMonth YYYY'));
    t := replace(t, '{due_short}',      to_char(v_due, 'DD/MM/YYYY'));
    t := replace(t, '{practice}',       coalesce(nullif(p.settings ->> 'displayName', ''), p.name));
    t := replace(t, '{practice_phone}', coalesce(p.settings ->> 'phone', ''));
    t := replace(t, '{practice_email}', coalesce(p.settings ->> 'replyTo', ''));
    return t;
end $$;

-- Queue the e-mail and / or text for one reminder. Returns how many were queued.
create or replace function public._rm_queue(r public.rm_reminders, p_by text) returns integer
language plpgsql security definer set search_path = public as $$
declare c rm_clients; p rm_practices; v_ch text; n integer := 0; v_body text; v_mobile text;
begin
    select * into c from rm_clients where id = r.client_id;
    select * into p from rm_practices where id = r.practice_id;
    if c.id is null or p.id is null then return 0; end if;
    v_ch := case when r.channel = 'client' then c.contact_by else r.channel end;
    v_mobile := regexp_replace(coalesce(c.phone, ''), '[^0-9+]', '', 'g');

    if v_ch = 'none' or not c.active then
        insert into rm_messages(practice_id, client_id, reminder_id, channel, to_address, status, error, created_by)
        values (p.id, c.id, r.id, case when c.email <> '' then 'email' else 'sms' end, '', 'skipped',
                case when not c.active then 'Client is archived' else 'Client does not want reminders' end, p_by);
        return 0;
    end if;

    if v_ch in ('email','both') then
        v_body := coalesce(nullif(r.message, ''), nullif(p.settings ->> 'emailBody', ''), _rm_default('emailBody'));
        insert into rm_messages(practice_id, client_id, reminder_id, channel, to_address, subject, body, status, error, created_by)
        values (p.id, c.id, r.id, 'email', trim(c.email),
                _rm_fill(coalesce(nullif(p.settings ->> 'emailSubject', ''), _rm_default('emailSubject')), c, r, p),
                _rm_fill(v_body, c, r, p),
                case when trim(c.email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then 'queued' else 'failed' end,
                case when trim(c.email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then '' else 'No e-mail address for this client' end, p_by);
        n := n + 1;
    end if;
    if v_ch in ('sms','both') then
        v_body := coalesce(nullif(r.message, ''), nullif(p.settings ->> 'smsBody', ''), _rm_default('smsBody'));
        insert into rm_messages(practice_id, client_id, reminder_id, channel, to_address, body, status, error, created_by)
        values (p.id, c.id, r.id, 'sms', v_mobile, left(_rm_fill(v_body, c, r, p), 1000),
                case when length(v_mobile) >= 10 then 'queued' else 'failed' end,
                case when length(v_mobile) >= 10 then '' else 'No mobile number for this client' end, p_by);
        n := n + 1;
    end if;
    return n;
end $$;

-- The next date of a repeating reminder on or after p_today.
create or replace function public._rm_next_due(p_due date, p_every integer, p_unit text, p_today date) returns date
language plpgsql immutable as $$
declare d date := p_due; k integer := 0; step interval;
begin
    if p_every is null or p_unit is null then return p_due; end if;
    step := case p_unit when 'day' then make_interval(days => p_every) when 'week' then make_interval(weeks => p_every)
                        when 'month' then make_interval(months => p_every) else make_interval(years => p_every) end;
    while d < p_today and k < 10000 loop
        k := k + 1;
        d := (p_due + step * k)::date;          -- counted from the original date, so 31st stays 31st where it can
    end loop;
    return d;
end $$;

-- Check one practice's reminders: move repeating ones on, finish past one-offs, queue what's due.
create or replace function public._rm_run(p_practice uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare v_today date; r rm_reminders; n integer := 0;
begin
    if not public.rm_licensed(p_practice) then return 0; end if;
    v_today := public.rm_today(p_practice);

    update rm_reminders set due_on = public._rm_next_due(due_on, repeat_every, repeat_unit, v_today)
     where practice_id = p_practice and status = 'active' and repeat_every is not null and due_on < v_today;
    update rm_reminders set status = 'finished'
     where practice_id = p_practice and status = 'active' and repeat_every is null and due_on < v_today;

    for r in select x.* from rm_reminders x join rm_clients c on c.id = x.client_id
              where x.practice_id = p_practice and x.status = 'active' and c.active
                and x.due_on >= v_today and x.due_on - x.notify_days_before <= v_today
                and x.last_sent_due is distinct from x.due_on
              order by x.id for update of x skip locked loop
        n := n + public._rm_queue(r, 'Automatic');
        update rm_reminders set last_sent_due = r.due_on, last_sent_at = now() where id = r.id;
    end loop;

    update rm_practices set last_run_on = v_today where id = p_practice;
    return n;
end $$;

-- The app: check my practice's reminders now (also done daily). Returns how many messages were queued.
create or replace function public.rm_run(p_practice uuid) returns integer
language plpgsql security definer set search_path = public as $$
begin
    if not public.rm_is_member(p_practice) then raise exception 'Not allowed'; end if;
    return public._rm_run(p_practice);
end $$;

-- Every practice not yet checked today (the daily job: pg_cron or the reminders-send function).
create or replace function public.rm_run_due() returns integer
language plpgsql security definer set search_path = public as $$
declare p record; n integer := 0;
begin
    for p in select id from rm_practices where last_run_on is distinct from public.rm_today(id) loop
        n := n + public._rm_run(p.id);
    end loop;
    return n;
end $$;

-- "Send now" on a reminder: queue its messages straight away.
create or replace function public.rm_send_now(p_reminder bigint) returns integer
language plpgsql security definer set search_path = public as $$
declare r rm_reminders; v_name text; n integer;
begin
    select * into r from rm_reminders where id = p_reminder;
    if r.id is null or not public.rm_is_member(r.practice_id) then raise exception 'Not allowed'; end if;
    select coalesce(nullif(display_name, ''), email) into v_name from rm_members where practice_id = r.practice_id and user_id = auth.uid();
    n := public._rm_queue(r, coalesce(v_name, 'Staff'));
    if r.due_on >= public.rm_today(r.practice_id) then
        update rm_reminders set last_sent_due = due_on, last_sent_at = now() where id = r.id;
    end if;
    return n;
end $$;

-- Outbox: try a failed / cancelled message again, or cancel one that hasn't gone yet.
create or replace function public.rm_message_action(p_message bigint, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare m rm_messages; c rm_clients;
begin
    select * into m from rm_messages where id = p_message;
    if m.id is null or not public.rm_is_member(m.practice_id) then raise exception 'Not allowed'; end if;
    if p_action = 'cancel' then
        update rm_messages set status = 'cancelled' where id = m.id and status = 'queued';
    elsif p_action = 'retry' then
        -- pick up a corrected e-mail address / mobile number
        select * into c from rm_clients where id = m.client_id;
        update rm_messages set status = 'queued', error = '', attempts = 0, taken_at = null,
               to_address = case when c.id is null then to_address
                                 when channel = 'email' then trim(c.email)
                                 else regexp_replace(coalesce(c.phone, ''), '[^0-9+]', '', 'g') end
         where id = m.id and status in ('failed','cancelled');
    else
        raise exception 'Unknown action %', p_action;
    end if;
end $$;

-- Settings: send a test e-mail or text to the practice admin (or any address).
create or replace function public.rm_send_test(p_practice uuid, p_channel text, p_to text) returns bigint
language plpgsql security definer set search_path = public as $$
declare p rm_practices; v_id bigint; v_to text := trim(coalesce(p_to, ''));
begin
    if not public.rm_is_admin(p_practice) then raise exception 'Only the practice admin can do that'; end if;
    if p_channel not in ('email','sms') then raise exception 'Unknown channel'; end if;
    select * into p from rm_practices where id = p_practice;
    if p_channel = 'sms' then v_to := regexp_replace(v_to, '[^0-9+]', '', 'g'); end if;
    if v_to = '' then raise exception 'Please enter where to send it'; end if;
    insert into rm_messages(practice_id, channel, to_address, subject, body, created_by)
    values (p_practice, p_channel, v_to, 'Test message from ' || p.name,
            'This is a test message from ' || p.name || '''s reminder system. If you can read it, ' ||
            case when p_channel = 'email' then 'e-mails' else 'texts' end || ' are working.', 'Test')
    returning id into v_id;
    return v_id;
end $$;

-- ---------------------------------------------------------------- the SMS gateway (Android phone, its key only)

-- Practice admin: a new key for the SMS gateway phone (the old one stops working). Shown once.
create or replace function public.rm_new_sms_key(p_practice uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v_key text := 'rmsms_' || encode(extensions.gen_random_bytes(24), 'hex');
begin
    if not public.rm_is_admin(p_practice) then raise exception 'Only the practice admin can do that'; end if;
    update rm_practices set sms_key_hash = public._hash_secret(v_key), sms_seen_at = null, sms_info = '' where id = p_practice;
    return v_key;
end $$;

-- The phone collects texts waiting to go (they are marked as sending). Also checks the day's
-- reminders if that hasn't happened yet, and hands out again texts stuck "sending" for 15 minutes.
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
    if (select last_run_on from rm_practices where id = v_p) is distinct from public.rm_today(v_p) then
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

-- The phone reports how a text went.
create or replace function public.rm_sms_done(p_key text, p_message bigint, p_ok boolean, p_error text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v_p uuid;
begin
    select id into v_p from rm_practices where sms_key_hash is not null and sms_key_hash = public._hash_secret(p_key);
    if v_p is null then raise exception 'Unknown SMS gateway key'; end if;
    update rm_messages set status = case when p_ok then 'sent' else 'failed' end,
                           sent_at = case when p_ok then now() end, error = left(coalesce(p_error, ''), 300)
     where id = p_message and practice_id = v_p and channel = 'sms';
end $$;

-- ---------------------------------------------------------------- e-mail (the reminders-send Edge Function, service role only)

-- Take queued e-mails to send (for one practice, or all). Licensed practices only.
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
               'reply_to', coalesce(p.settings ->> 'replyTo', '')) order by m.id), '[]'::jsonb)
      into r from m join rm_practices p on p.id = m.practice_id;
    return r;
end $$;

create or replace function public.rm_email_done(p_message bigint, p_ok boolean, p_error text default '', p_ref text default '') returns void
language sql security definer set search_path = public as $$
    update rm_messages set status = case when p_ok then 'sent' else 'failed' end,
                           sent_at = case when p_ok then now() end,
                           error = left(coalesce(p_error, ''), 300), provider_ref = left(coalesce(p_ref, ''), 100)
     where id = p_message and channel = 'email';
$$;

-- ---------------------------------------------------------------- the CRM (EyeDeation staff)

-- An EyeDeation admin creates a practice for a customer organisation.
create or replace function public.rm_admin_create_practice(p_org uuid, p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
    if not public.is_platform_admin() then raise exception 'Only EyeDeation admins can create practices'; end if;
    if coalesce(trim(p_name), '') = '' then raise exception 'Please enter the practice name'; end if;
    if not exists (select 1 from organisations where id = p_org) then raise exception 'Unknown organisation'; end if;
    insert into rm_practices(organisation_id, name, settings)
    values (p_org, trim(p_name), jsonb_build_object('timeZone', 'Europe/London',
            'reminderTypes', jsonb_build_array('Check-up', 'Hygienist', 'Eye test', 'Vaccination', 'Booster'),
            'defaultDaysBefore', 14))
    returning id into v_id;
    return v_id;
end $$;

-- Each practice of an organisation, with team and activity counts (nothing about clients themselves).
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
        'sms_seen_at', p.sms_seen_at) order by p.name), '[]'::jsonb) end
      from rm_practices p where p.organisation_id = p_org;
$$;

-- My account (CRM): practice admins see their organisation's subscriptions, as Cafe admins do.
-- (Same as update 10's version, plus Reminders practice admins.)
create or replace function public._admin_orgs(p_user uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
    select distinct c.organisation_id
      from cafe_members m join cafes c on c.id = m.cafe_id
     where m.user_id = p_user and m.role in ('owner','manager') and c.organisation_id is not null
    union
    select organisation_id from org_users where user_id = p_user
    union
    select p.organisation_id from rm_members m join rm_practices p on p.id = m.practice_id
     where m.user_id = p_user and m.role = 'admin' and p.organisation_id is not null;
$$;

-- App admins list (CRM): same as update 11's version, plus Reminders practice admins.
create or replace function public.app_admins() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    if not public.is_platform_admin() then raise exception 'Only EyeDeation staff can do that'; end if;
    return coalesce((select jsonb_agg(x order by x.organisation_name, x.name) from (
        select m.user_id, coalesce(nullif(m.display_name, ''), m.email) as name, m.email,
               case when m.role = 'owner' then 'Cafe admin (owner)' else 'Cafe admin' end as role,
               'virtual-waiter' as app_code, coalesce((select name from apps where code = 'virtual-waiter'), 'Virtual Waiter') as app_name,
               c.id::text as site_id, c.name as site_name, o.id as organisation_id, coalesce(o.name, '(no organisation)') as organisation_name,
               coalesce(o.kind, 'organisation') as organisation_kind,
               coalesce((select public.licence_ok(o.id, 'virtual-waiter')), false) as licensed
          from cafe_members m join cafes c on c.id = m.cafe_id left join organisations o on o.id = c.organisation_id
         where m.role in ('owner','manager')
        union all
        select m.user_id, coalesce(nullif(m.display_name, ''), m.email), m.email, 'Practice admin',
               'reminders', coalesce((select name from apps where code = 'reminders'), 'Reminders'),
               p.id::text, p.name, o.id, coalesce(o.name, '(no organisation)'), coalesce(o.kind, 'organisation'),
               coalesce((select public.licence_ok(o.id, 'reminders')), false)
          from rm_members m join rm_practices p on p.id = m.practice_id left join organisations o on o.id = p.organisation_id
         where m.role = 'admin'
        union all
        -- one row per person per program (live if any of their licences for it is live)
        select ou.user_id, coalesce(nullif(u.raw_user_meta_data ->> 'name', ''), u.email), u.email,
               case when o.kind = 'individual' then 'Customer' else 'Customer (for ' || o.name || ')' end,
               l.app_code, coalesce(max(a.name), l.app_code), '', '', o.id, o.name, o.kind, bool_or(public._licence_live(l))
          from org_users ou join organisations o on o.id = ou.organisation_id join auth.users u on u.id = ou.user_id
          join licences l on l.organisation_id = o.id left join apps a on a.code = l.app_code
         where coalesce(a.kind, 'web') = 'desktop'
         group by ou.user_id, u.raw_user_meta_data, u.email, o.kind, o.name, o.id, l.app_code) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- permissions

revoke execute on function public.rm_licensed(uuid), public.rm_is_member(uuid), public.rm_is_admin(uuid), public.rm_today(uuid),
    public.rm_accept_invites(), public.rm_my_practices(), public._rm_default(text),
    public._rm_fill(text, public.rm_clients, public.rm_reminders, public.rm_practices),
    public._rm_queue(public.rm_reminders, text), public._rm_next_due(date, integer, text, date), public._rm_run(uuid),
    public.rm_run(uuid), public.rm_run_due(), public.rm_send_now(bigint), public.rm_message_action(bigint, text),
    public.rm_send_test(uuid, text, text), public.rm_new_sms_key(uuid),
    public.rm_sms_next(text, text, integer), public.rm_sms_done(text, bigint, boolean, text),
    public.rm_email_claim(uuid, integer), public.rm_email_done(bigint, boolean, text, text),
    public.rm_admin_create_practice(uuid, text), public.rm_practice_summaries(uuid), public._rm_touch()
    from public, anon, authenticated;

-- signed-in people (each function checks who they are)
grant execute on function public.rm_licensed(uuid), public.rm_is_member(uuid), public.rm_is_admin(uuid), public.rm_today(uuid),
    public.rm_accept_invites(), public.rm_my_practices(), public.rm_run(uuid), public.rm_send_now(bigint),
    public.rm_message_action(bigint, text), public.rm_send_test(uuid, text, text), public.rm_new_sms_key(uuid),
    public.rm_admin_create_practice(uuid, text), public.rm_practice_summaries(uuid), public.app_admins()
    to authenticated;
-- the SMS gateway phone signs in with its key only (the public key)
grant execute on function public.rm_sms_next(text, text, integer), public.rm_sms_done(text, bigint, boolean, text) to anon, authenticated;
-- the reminders-send Edge Function (service role) and the daily job
grant execute on function public.rm_run_due(), public.rm_email_claim(uuid, integer), public.rm_email_done(bigint, boolean, text, text)
    to service_role;

-- live updates: the outbox shows messages going out
do $$ begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rm_messages') then
        alter publication supabase_realtime add table public.rm_messages;
    end if;
end $$;

notify pgrst, 'reload schema';
select 'Reminders update 1 done.' as result;
