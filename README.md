# Reminders (web) - by EyeDeation

A simple reminder system for practices such as dentists, opticians and vets. The practice keeps a list
of its clients and gives each one reminders: one-off, or repeating (every 6 months, every year...).
When a reminder is due, the client gets an e-mail and/or a text.

* No build step: plain HTML, CSS and JavaScript modules, hosted on Netlify like Virtual Waiter and the CRM.
* Same Supabase project (`qbofismwnhpugckwelir`), the same logins, and the same licences as every EyeDeation app.
* E-mails go out through Resend (from the practice's name; replies go to the practice).
* Texts go from an ordinary **Android phone at the practice**, using its own SIM, with no SMS company in between
  (the `android-sms-gateway` folder; see `SMS-GATEWAY.md`).

## How it links to the CRM (the same as Virtual Waiter)

| Virtual Waiter | Reminders |
|---|---|
| `cafes` (each has an `organisation_id`) | `rm_practices` (each has an `organisation_id`) |
| `cafe_members`: owner / manager / staff | `rm_members`: admin / staff |
| `cafe_invites`, accepted at sign-in by `accept_invites()` | `rm_invites`, accepted at sign-in by `rm_accept_invites()` |
| `my_cafes()`: each cafe with my role and `licensed` | `rm_my_practices()`: each practice with my role and `licensed` |
| `is_member()` / `is_manager()` check `licence_ok(org, 'virtual-waiter')` | `rm_is_member()` / `rm_is_admin()` check `licence_ok(org, 'reminders')` |
| "Licence not active" screen, with a link to My account for Cafe admins | the same, for Practice admins |
| CRM: Cafes tab on the organisation, `admin_create_cafe()` | CRM: Practices tab on the organisation, `rm_admin_create_practice()` |

* Nobody creates their own practice. EyeDeation adds the organisation and a **Reminders** licence in the CRM, creates the
  practice, and invites its **Practice admin**, who adds the rest of the staff in the app.
* Every rule is enforced in the database (row-level security). If the licence is suspended, cancelled or out of date,
  nobody can open the practice and **no reminders are sent** (e-mail or text). Nothing is deleted, and everything
  comes back when the licence is live again.
* EyeDeation staff can see each practice, its team and counts (clients, reminders, messages sent), but **not** the
  clients themselves or their messages. That's the practice's personal data.
* Practice admins see their subscription on the CRM's **My account** page, and can renew it online with Stripe there,
  the same as Cafe admins.

### Pricing (a suggestion, set per customer in the CRM)

Prices live on each licence in the CRM (**Plan**, **Price**, **Billing period**, **Max sites** = practices), so
nothing in the app needs changing. A starting point: a 30-day **Trial**, then **£15 a month** or **£150 a year** per
practice. Texts cost nothing extra from EyeDeation (they use the practice's own SIM). E-mail is free up to
Resend's monthly allowance (3,000 on its free plan).

## What's in the app

| Screen | What it does |
|---|---|
| Due soon | Every active reminder due in the next 2 weeks to 12 months, and whether its message has gone. **Check & send now**. |
| Clients | Search, add, archive or delete clients; **Import from a spreadsheet** (CSV). |
| A client | Their details and how they want reminders (e-mail, text, both, none), their reminders (add, change, stop, **Send now**), and the messages they've been sent. |
| Outbox | Every e-mail and text: waiting, sent, or not sent and why (no mobile number...). **Try again** / **Cancel**. |
| Settings (admins) | Practice details, kinds of reminder, standard "days before", the e-mail and text **wording** (with a live example), the **text phone**, and **Send a test**. |
| Staff (admins) | Add people by e-mail as Staff or Practice admin. |

**How a reminder is sent.** Say a check-up is due on 14 June with "send 14 days before". On 31 May the e-mail and/or text are
queued and sent. If it repeats every 6 months, the reminder then moves on to 14 December. If it's a one-off, it is
marked Finished after 14 June. Reminders are checked every 15 minutes (the schedule), and also whenever someone opens
the app or saves a reminder. A reminder saved inside its "days before" window is sent straight away.

## Setting up

### 1. Database

In Supabase (the EyeDeation project), go to **SQL Editor → New query**, paste `supabase/001_reminders.sql`, and **Run** it.
It's safe to run again. It adds the **Reminders** app to the CRM's Apps list, the `rm_` tables and their rules. It also
updates two shared CRM functions (`_admin_orgs` and `app_admins`) so Practice admins appear on My account and in
**App admins**.

This has been tested against a local copy of the database built from Virtual Waiter's `schema.sql` and updates 002-018.

### 2. E-mail (Resend)

1. Create a free account at https://resend.com, add your sending domain (e.g. `eyedeation.com`), and add the DNS
   records it shows. Then create an **API key**.
2. Supabase → **Edge Functions → Secrets**: add
   * `RESEND_API_KEY` = the key (`re_...`)
   * `REMINDERS_FROM` = e.g. `reminders@eyedeation.com` (any address on the verified domain)
   * `REMINDERS_CRON_SECRET` = any long random text
3. Deploy the function from this folder (Supabase CLI):

       supabase functions deploy reminders-send --no-verify-jwt

   Or, in the dashboard: **Edge Functions → Deploy a new function → Via editor**, name it `reminders-send`, paste
   `supabase/functions/reminders-send/index.ts`, and turn **Verify JWT** off.
4. Open `supabase/002_schedule.sql`, put your `REMINDERS_CRON_SECRET` where it says `YOUR-SECRET`, then run it in the SQL
   Editor. From then on, reminders are checked and e-mails sent every 15 minutes.

Until this is done, e-mails wait in the Outbox. They're sent once it's set up.

### 3. Hosting

Put this folder on Netlify as its **own site** (drag it onto https://app.netlify.com/drop), set to **Public**. Logins
protect the data, not the site. Leave out `android-sms-gateway` and `supabase` (they aren't needed on the website).
Include `img/`. Then:

* Supabase → **Authentication → URL Configuration → Redirect URLs**: add `https://<reminders-site>.netlify.app/**`
  (so confirm and password-reset links come back here).
* CRM → **Apps** → Reminders: put the site's address in **URL**, so "Open app" links work.

### 4. A first practice

1. In the CRM, add the organisation and a **Reminders** licence (Trial or Active).
2. On the organisation's **Reminders** tab, choose **+ New practice**, then **+ Practice admin** with their e-mail.
3. Tell them (nothing is e-mailed automatically). They open the Reminders site, choose **Create an account** with that
   e-mail (or sign in with an existing EyeDeation login), and they're in.
4. They go to **Settings**: check the phone number and reply address, then connect the text phone (`SMS-GATEWAY.md`).
5. **Clients → Import from a spreadsheet**, or add clients one at a time, then add their reminders.

## Things to know

* **Consent and GDPR:** each client's "Send reminders by" can be set to **No reminders**. Reminders about a client's own
  care are normally fine to send, but each practice is the data controller and should be happy with its own wording
  and records. EyeDeation (as processor) can't see client data in the CRM.
* **Archived clients** keep their record, but nothing is sent to them. **Delete** removes the client and their reminders.
* **Texts:** about 160 characters make one text. Settings shows how long the wording is. Android may ask "allow this app
  to send a large number of messages?" the first time many go at once. Choose **Always allow** on the phone.
* Supabase's free plan pauses a project after a week with no activity. Daily use (and the 15-minute schedule) keeps it awake.

## Files

    index.html, css/app.css     the page and its look (EyeDeation sign-in style, as Virtual Waiter)
    js/config.js                Supabase URL + publishable key (the same as Virtual Waiter and the CRM)
    js/api.js                   every call to Supabase
    js/state.js                 who is signed in, which practice is open
    js/app.js                   sign-in, licence check, choosing the practice, navigation
    js/upcoming.js              Due soon
    js/clients.js               clients, a client's reminders, spreadsheet import
    js/outbox.js                Outbox
    js/settings.js              Settings (wording, text phone, tests) and Staff
    supabase/001_reminders.sql  tables, security rules and functions
    supabase/002_schedule.sql   the 15-minute schedule
    supabase/functions/reminders-send   the e-mail sender (Edge Function)
    android-sms-gateway/        the Android "Reminders SMS" app (see SMS-GATEWAY.md)
