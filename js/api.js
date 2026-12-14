// ============================================================================
//  All talk with Supabase lives here.
// ============================================================================
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const configured = !SUPABASE_URL.includes('YOUR-PROJECT') && !SUPABASE_ANON_KEY.includes('YOUR-');

export const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'eyedeation-reminders-auth' },
}) : null;

/** Throw the Supabase error if there is one, otherwise return data. */
function ok({ data, error }) {
    if (error) throw error;
    return data;
}

// ---------------------------------------------------------------- auth (same logins as every EyeDeation app)

export async function currentUser() {
    const { data } = await sb.auth.getSession();
    return data.session ? data.session.user : null;
}
export const signIn = (email, password) => sb.auth.signInWithPassword({ email, password }).then(ok);
export const signUp = (email, password, name) =>
    sb.auth.signUp({ email, password, options: { data: { name }, emailRedirectTo: location.href.split('#')[0] } }).then(ok);
export const signOut = () => sb.auth.signOut();
export const resetPassword = email =>
    sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split('#')[0] }).then(ok);
export const setPassword = password => sb.auth.updateUser({ password }).then(ok);
export const onAuthChange = cb => sb.auth.onAuthStateChange((event, session) => cb(event, session));

// ---------------------------------------------------------------- practices & staff

export const acceptInvites = () => sb.rpc('rm_accept_invites').then(ok);
/** My practices with my role in each and whether its licence is live (licensed: false = can't be used). */
export const myPractices = async () => (await sb.rpc('rm_my_practices').then(ok)) || [];
export const loadPractice = id => sb.from('rm_practices').select('id, name, settings, organisation_id, sms_seen_at, sms_info, sms_key_hash').eq('id', id).single().then(ok);
export const updatePractice = (id, patch) => sb.from('rm_practices').update(patch).eq('id', id).then(ok);

export const members = pid => sb.from('rm_members').select('*').eq('practice_id', pid).order('display_name').then(ok);
export const updateMember = (pid, userId, patch) => sb.from('rm_members').update(patch).eq('practice_id', pid).eq('user_id', userId).then(ok);
export const removeMember = (pid, userId) => sb.from('rm_members').delete().eq('practice_id', pid).eq('user_id', userId).then(ok);
export const invites = pid => sb.from('rm_invites').select('*').eq('practice_id', pid).order('email').then(ok);
export const invite = (pid, email, role, displayName) =>
    sb.from('rm_invites').upsert({ practice_id: pid, email: email.trim().toLowerCase(), role, display_name: displayName || '' },
        { onConflict: 'practice_id,email' }).then(ok);
export const removeInvite = id => sb.from('rm_invites').delete().eq('id', id).then(ok);

// ---------------------------------------------------------------- clients

export const CLIENT_FIELDS = ['title', 'first_name', 'last_name', 'address1', 'address2', 'town', 'county', 'postcode',
    'email', 'phone', 'other_phone', 'contact_by', 'reference', 'notes', 'active', 'category'];

/** Clients, optionally filtered by a search (name, e-mail, phone, postcode, reference or category) and a category ('-' = none). */
export function clients(pid, { search = '', archived = false, category = '', limit = 500 } = {}) {
    let q = sb.from('rm_clients').select('*').eq('practice_id', pid).eq('active', !archived);
    if (category) q = q.eq('category', category === '-' ? '' : category);
    const s = search.trim().replace(/[%,()]/g, ' ').trim();
    if (s) {
        const parts = s.split(/\s+/);
        if (parts.length > 1) q = q.ilike('first_name', parts[0] + '%').ilike('last_name', parts.slice(1).join(' ') + '%');
        else q = q.or(['first_name', 'last_name', 'email', 'phone', 'postcode', 'reference', 'category'].map(f => `${f}.ilike.%${s}%`).join(','));
    }
    return q.order('last_name').order('first_name').limit(limit).then(ok);
}
export const clientCount = pid => sb.from('rm_clients').select('id', { count: 'exact', head: true }).eq('practice_id', pid).eq('active', true)
    .then(({ count, error }) => { if (error) throw error; return count; });
export const loadClient = id => sb.from('rm_clients').select('*').eq('id', id).single().then(ok);
export const insertClient = row => sb.from('rm_clients').insert(row).select().single().then(ok);
export const insertClients = rows => sb.from('rm_clients').insert(rows).then(ok);
export const updateClient = (id, patch) => sb.from('rm_clients').update(patch).eq('id', id).then(ok);
export const deleteClient = id => sb.from('rm_clients').delete().eq('id', id).then(ok);
/** Rename a client category on every client (newName '' clears it). Practice admins only. Returns how many clients. */
export const renameCategory = (pid, oldName, newName) =>
    sb.rpc('rm_rename_category', { p_practice: pid, p_old: oldName, p_new: newName || '' }).then(ok);

// ---------------------------------------------------------------- reminders

export const REMINDER_FIELDS = ['reminder_type', 'about', 'due_on', 'repeat_every', 'repeat_unit', 'notify_days_before',
    'channel', 'message', 'status', 'notes'];

export const remindersFor = clientId => sb.from('rm_reminders').select('*').eq('client_id', clientId)
    .order('status').order('due_on').then(ok);
/** Active reminders due between two dates, with their client. */
export const upcoming = (pid, from, to) => sb.from('rm_reminders')
    .select('*, rm_clients(id, title, first_name, last_name, email, phone, contact_by, address1, postcode)')
    .eq('practice_id', pid).eq('status', 'active').gte('due_on', from).lte('due_on', to)
    .order('due_on').order('id').limit(1000).then(ok);
export const insertReminder = row => sb.from('rm_reminders').insert(row).select().single().then(ok);
export const updateReminder = (id, patch) => sb.from('rm_reminders').update(patch).eq('id', id).then(ok);
export const deleteReminder = id => sb.from('rm_reminders').delete().eq('id', id).then(ok);

/** Check the practice's reminders now (queues anything due). Returns how many messages were queued. */
export const run = pid => sb.rpc('rm_run', { p_practice: pid }).then(ok);
export const sendNow = reminderId => sb.rpc('rm_send_now', { p_reminder: reminderId }).then(ok);

/**
 * Ask the reminders-send function to send this practice's queued e-mails now.
 * Quietly does nothing if the function isn't set up yet (the 15-minute schedule sends them anyway).
 */
export async function sendEmailsNow(pid) {
    try {
        const { data, error } = await sb.functions.invoke('reminders-send', { body: { practice_id: pid } });
        if (error) return { configured: false, missing: true };
        return data;
    } catch { return { configured: false, missing: true }; }
}

// ---------------------------------------------------------------- outbox

export const messages = (pid, { status = '', channel = '', clientId = null, limit = 300 } = {}) => {
    let q = sb.from('rm_messages').select('*, rm_clients(id, first_name, last_name)').eq('practice_id', pid);
    if (channel) q = q.eq('channel', channel);
    if (status === 'problems') q = q.in('status', ['failed', 'skipped']);
    else if (status === 'waiting') q = q.in('status', ['queued', 'held', 'sending']);
    else if (status) q = q.eq('status', status);
    if (clientId) q = q.eq('client_id', clientId);
    return q.order('id', { ascending: false }).limit(limit).then(ok);
};
export const messageCounts = async pid => {
    const count = st => sb.from('rm_messages').select('id', { count: 'exact', head: true }).eq('practice_id', pid).in('status', st)
        .then(({ count: n, error }) => { if (error) throw error; return n || 0; });
    const letters = sb.from('rm_messages').select('id', { count: 'exact', head: true }).eq('practice_id', pid).eq('channel', 'letter').eq('status', 'queued')
        .then(({ count: n, error }) => { if (error) throw error; return n || 0; });
    const [waiting, problems, toPrint, held] = await Promise.all([count(['queued', 'sending']), count(['failed']), letters, count(['held'])]);
    return { waiting: waiting - toPrint, problems, letters: toPrint, held };
};
/**
 * This month's use against the plan's allowances:
 * {plan, emails, texts, emails_used, texts_used, phone_texts, held_emails, held_texts, texts_via: 'service'|'phone', sender, next_month}
 */
export const usage = pid => sb.rpc('rm_usage', { p_practice: pid }).then(ok);
/** Letters that have been printed: they move to Sent. Returns how many. */
export const lettersPrinted = ids => sb.rpc('rm_letters_printed', { p_ids: ids }).then(ok);
export const messageAction = (id, action) => sb.rpc('rm_message_action', { p_message: id, p_action: action }).then(ok);
export const sendTest = (pid, channel, to) => sb.rpc('rm_send_test', { p_practice: pid, p_channel: channel, p_to: to }).then(ok);

// ---------------------------------------------------------------- the practice logo (storage bucket "rm-logos")

/** Upload a logo image; returns its public address. Practice admins only. */
export async function uploadLogo(pid, file) {
    const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' })[file.type];
    if (!ext) throw new Error('Please choose a PNG, JPG, WebP or GIF picture.');
    if (file.size > 1024 * 1024) throw new Error('That picture is over 1 MB - please use a smaller one.');
    const path = `${pid}/logo-${Date.now()}.${ext}`;
    const { error } = await sb.storage.from('rm-logos').upload(path, file, { contentType: file.type, cacheControl: '31536000' });
    if (error) throw error;
    return sb.storage.from('rm-logos').getPublicUrl(path).data.publicUrl;
}
/** Remove an old logo file (by its public address); quietly ignores anything else. */
export async function removeLogoFile(url) {
    const m = String(url || '').match(/\/rm-logos\/(.+)$/);
    if (m) await sb.storage.from('rm-logos').remove([decodeURIComponent(m[1])]).catch(() => {});
}

// ---------------------------------------------------------------- SMS gateway phone

export const newSmsKey = pid => sb.rpc('rm_new_sms_key', { p_practice: pid }).then(ok);
/** Practice admin: a connection code for a new text phone (XXXX-XXXX, lasts 7 days, works once). */
export const newSmsCode = pid => sb.rpc('rm_new_sms_code', { p_practice: pid }).then(ok);
/** Anyone with the code (the phone set-up page): {state: waiting|connected|expired|unknown, practice, ...}. */
/** Practice admin: e-mail the phone set-up link (the wording is made in the database). */
export const sendPhoneLink = (pid, to, code, link) =>
    sb.rpc('rm_send_phone_link', { p_practice: pid, p_to: to, p_code: code, p_link: link }).then(ok);
export const smsCodeStatus = code => sb.rpc('rm_sms_code_status', { p_code: code }).then(ok);

// ---------------------------------------------------------------- live updates

/** Call back when messages change (sent, failed...) on any device. */
export function subscribe(pid, onMessages) {
    const ch = sb.channel('rm-' + pid)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'rm_messages', filter: 'practice_id=eq.' + pid }, () => onMessages())
        .subscribe();
    return () => sb.removeChannel(ch);
}
