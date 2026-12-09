// ============================================================================
//  Reminders - send queued e-mails (Supabase Edge Function "reminders-send")
//
//  Called two ways:
//   * every 15 minutes by the schedule in supabase/002_schedule.sql, with the
//     header  x-reminders-secret: <REMINDERS_CRON_SECRET>
//       -> checks each practice's reminders once a day, then sends every queued e-mail
//   * by the Reminders app straight after it queues something (signed-in person,
//     body {practice_id}) -> sends that practice's queued e-mails now
//
//  The practice logo goes at the top when Settings > Logo > "Show it at the top of e-mails" is on.
//
//  E-mails go out through Resend (https://resend.com - free for 3,000 a month).
//  They come "from" the practice's name at your sending address, and replies go
//  to the practice's own e-mail address (Settings > Practice details).
//
//  Secrets (Supabase > Edge Functions > Secrets):
//    RESEND_API_KEY          re_... from Resend > API Keys
//    REMINDERS_FROM          the sending address on a domain verified in Resend,
//                            e.g. reminders@eyedeation.com
//    REMINDERS_CRON_SECRET   any long random text; the same text goes in 002_schedule.sql
//  SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
//  Deploy with JWT checking off (the schedule has no Supabase login; the app's
//  calls are checked here):
//    supabase functions deploy reminders-send --no-verify-jwt
// ============================================================================
import { createClient } from 'npm:@supabase/supabase-js@2';

const RESEND_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const FROM = (Deno.env.get('REMINDERS_FROM') ?? '').trim();
const CRON_SECRET = Deno.env.get('REMINDERS_CRON_SECRET') ?? '';
const SB_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const admin = createClient(SB_URL, SERVICE_KEY, { auth: { persistSession: false } });

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-reminders-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Mail = { id: number; to: string; subject: string; body: string; from_name: string; reply_to: string; logo_url?: string };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Keep the practice name safe inside "Name <address>". */
const cleanName = (s: string) => (s || 'Reminders').replace(/["<>\r\n]/g, '').slice(0, 60);

const escHtml = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Plain text to simple HTML (keeps line breaks), with the practice logo on top if it has one. */
const toHtml = (t: string, logo = '') =>
    '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5">' +
    (/^https:\/\//.test(logo) ? `<div style="margin:0 0 18px"><img src="${escHtml(logo)}" alt="" style="max-width:220px;max-height:80px;height:auto"></div>` : '') +
    escHtml(t).replace(/\n/g, '<br>') + '</div>';

async function sendOne(m: Mail): Promise<{ ok: boolean; error?: string; ref?: string }> {
    const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            from: `"${cleanName(m.from_name)}" <${FROM}>`,
            to: [m.to],
            subject: m.subject || 'Reminder',
            text: m.body,
            html: toHtml(m.body, m.logo_url ?? ''),
            ...(m.reply_to ? { reply_to: m.reply_to } : {}),
        }),
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, ref: j.id ?? '' };
    return { ok: false, error: `${res.status}: ${j.message ?? j.name ?? 'could not send'}` };
}

async function sendQueued(practiceId: string | null) {
    const { data, error } = await admin.rpc('rm_email_claim', { p_practice: practiceId, p_limit: 100 });
    if (error) throw error;
    const mails = (data ?? []) as Mail[];
    let sent = 0, failed = 0;
    for (const m of mails) {
        let r: { ok: boolean; error?: string; ref?: string };
        try { r = await sendOne(m); } catch (e) { r = { ok: false, error: String((e as Error).message ?? e) }; }
        await admin.rpc('rm_email_done', { p_message: m.id, p_ok: r.ok, p_error: r.error ?? '', p_ref: r.ref ?? '' });
        if (r.ok) sent++; else failed++;
        await sleep(550);                        // Resend allows about 2 a second
    }
    return { sent, failed };
}

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    try {
        const configured = !!RESEND_KEY && !!FROM;

        // 1. The schedule: check every practice's reminders, then send all queued e-mails.
        const secret = req.headers.get('x-reminders-secret') ?? '';
        if (secret) {
            if (!CRON_SECRET || secret !== CRON_SECRET) return json({ error: 'Wrong secret' }, 401);
            const { data: queued, error } = await admin.rpc('rm_run_due');
            if (error) throw error;
            const result = configured ? await sendQueued(null) : { sent: 0, failed: 0 };
            return json({ configured, queued, ...result });
        }

        // 2. The app: a signed-in member of the practice asks for its e-mails to go now.
        const auth = req.headers.get('Authorization') ?? '';
        if (!auth.startsWith('Bearer ')) return json({ error: 'Please sign in' }, 401);
        const body = await req.json().catch(() => ({}));
        const practiceId = String(body.practice_id ?? '');
        if (!practiceId) return json({ error: 'Which practice?' }, 400);
        const asUser = createClient(SB_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
        const { data: member, error: mErr } = await asUser.rpc('rm_is_member', { p_practice: practiceId });
        if (mErr || member !== true) return json({ error: 'Not allowed' }, 403);
        if (!configured) return json({ configured: false, sent: 0, failed: 0 });
        return json({ configured: true, ...(await sendQueued(practiceId)) });
    } catch (e) {
        console.error(e);
        return json({ error: (e as Error).message ?? String(e) }, 500);
    }
});
