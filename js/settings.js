// ============================================================================
//  Practice admin: Settings (details, wording, the text phone) and Staff.
// ============================================================================
import * as api from './api.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { S } from './state.js';
import { h, clear, toast, showError, modal, confirmBox, promptBox, niceTime } from './ui.js';

// The standard wording - the same as _rm_default() in supabase/001_reminders.sql.
export const DEFAULTS = {
    emailSubject: 'Reminder from {practice}: your {type} is due',
    emailBody: 'Dear {first_name},\n\nThis is a reminder from {practice} that your {type}{for} is due on {due_date}.\n\nPlease call us on {practice_phone} to book an appointment.\n\nKind regards,\n{practice}',
    smsBody: 'Hi {first_name}, your {type}{for} at {practice} is due on {due_short}. Please call {practice_phone} to book.',
};
const PLACEHOLDERS = [
    ['{first_name}', 'Ann'], ['{last_name}', 'Smith'], ['{full_name}', 'Ann Smith'], ['{title}', 'Mrs'],
    ['{type}', 'Check-up'], ['{for}', ' for Rex (only if "Who it\'s for" is filled in)'], ['{due_date}', 'Monday 14 June 2027'],
    ['{due_short}', '14/06/2027'], ['{practice}', 'the practice name'], ['{practice_phone}', 'the practice phone'],
    ['{practice_email}', 'the practice e-mail'],
];

/** Fill in the wording with an example client, as the database does. */
function sample(text) {
    const s = S.practice.settings || {};
    const v = { '{first_name}': 'Ann', '{last_name}': 'Smith', '{full_name}': 'Ann Smith', '{title}': 'Mrs', '{type}': (S.types()[0] || 'Check-up'),
        '{for}': '', '{about}': '', '{due_date}': 'Monday 14 June 2027', '{due_short}': '14/06/2027',
        '{practice}': s.displayName || S.practice.name, '{practice_phone}': s.phone || '', '{practice_email}': s.replyTo || '' };
    return text.replace(/\{[a-z_]+\}/g, k => (k in v ? v[k] : k));
}

const smsParts = n => n <= 160 ? 1 : Math.ceil(n / 153);

// ---------------------------------------------------------------- settings

export async function show(box) {
    try { S.practice = await api.loadPractice(S.practice.id); } catch (e) { showError(e); }
    const s = { ...(S.practice.settings || {}) };
    const inp = (val, opts = {}) => h('input.input', { value: val ?? '', ...opts });
    const name = inp(S.practice.name);
    const displayName = inp(s.displayName, { placeholder: S.practice.name });
    const phone = inp(s.phone, { type: 'tel', placeholder: 'e.g. 01234 567890' });
    const replyTo = inp(s.replyTo, { type: 'email', placeholder: 'e.g. reception@yourpractice.co.uk' });
    let zones = ['Europe/London'];
    try { zones = Intl.supportedValuesOf('timeZone'); } catch { /* old browser */ }
    const tz = h('select.input', zones.map(z => h('option', { value: z, selected: z === (s.timeZone || 'Europe/London') }, z.replace(/_/g, ' '))));
    const types = h('textarea.input', { rows: 5, value: (Array.isArray(s.reminderTypes) ? s.reminderTypes : []).join('\n') });
    const days = inp(s.defaultDaysBefore ?? 14, { type: 'number', min: 0, max: 365, class: 'tiny' });
    const subj = inp(s.emailSubject || DEFAULTS.emailSubject);
    const body = h('textarea.input', { rows: 9, value: s.emailBody || DEFAULTS.emailBody });
    const sms = h('textarea.input', { rows: 3, value: s.smsBody || DEFAULTS.smsBody });
    const prevMail = h('div.preview'), prevSms = h('div.preview'), smsLen = h('span.sub');
    const preview = () => {
        clear(prevMail, h('b', sample(subj.value)), h('pre.msgbody', sample(body.value)));
        const t = sample(sms.value);
        clear(prevSms, h('pre.msgbody', t));
        smsLen.textContent = `About ${t.length} characters - ${smsParts(t.length)} text${smsParts(t.length) === 1 ? '' : 's'} per reminder (names and dates vary).`;
    };
    for (const el of [subj, body, sms, displayName, phone]) el.addEventListener('input', preview);

    const smsBox = h('div');
    clear(box,
        h('div.screen-head', h('h1', 'Settings'), h('div.actions', h('button.btn.primary', { onclick: save }, 'Save settings'))),
        h('div.panel', h('h2', 'Practice details'),
            h('div.form',
                h('label.field', h('span.lbl', 'Practice name'), name),
                h('label.field', h('span.lbl', 'Name used in messages (if different)'), displayName),
                h('label.field', h('span.lbl', 'Phone number clients should call'), phone),
                h('label.field', h('span.lbl', 'E-mail address for replies'), replyTo),
                h('label.field', h('span.lbl', 'Time zone'), tz))),
        h('div.panel', h('h2', 'Reminders'),
            h('div.form',
                h('label.field', h('span.lbl', 'Kinds of reminder (one per line - offered when adding a reminder)'), types),
                h('label.field', h('span.lbl', 'Normally send the reminder'), h('div.inline', days, ' days before it is due')))),
        h('div.panel', h('h2', 'Wording'),
            h('p.help', 'These words are filled in for each client: ', PLACEHOLDERS.map(([k, d]) => h('span.ph', { title: d }, k)), ' (point at one to see what it becomes).'),
            h('div.two',
                h('div', h('label.lbl', 'E-mail subject'), subj, h('label.lbl', 'E-mail'), body,
                    h('button.btn.small', { onclick: () => { subj.value = DEFAULTS.emailSubject; body.value = DEFAULTS.emailBody; preview(); } }, 'Use the standard wording')),
                h('div', h('label.lbl', 'Example'), prevMail)),
            h('div.two',
                h('div', h('label.lbl', 'Text message'), sms, smsLen,
                    h('div', h('button.btn.small', { onclick: () => { sms.value = DEFAULTS.smsBody; preview(); } }, 'Use the standard wording'))),
                h('div', h('label.lbl', 'Example'), prevSms))),
        h('div.panel', h('h2', 'Texts: the practice\'s Android phone'), smsBox),
        h('div.panel', h('h2', 'Send a test'), testBox()));
    preview();
    drawSms();

    async function save() {
        const settings = {
            ...s, displayName: displayName.value.trim(), phone: phone.value.trim(), replyTo: replyTo.value.trim(), timeZone: tz.value,
            reminderTypes: types.value.split('\n').map(x => x.trim()).filter(Boolean),
            defaultDaysBefore: Math.max(0, Math.min(365, Number(days.value) || 0)),
            emailSubject: subj.value.trim() === DEFAULTS.emailSubject ? '' : subj.value.trim(),
            emailBody: body.value.trim() === DEFAULTS.emailBody ? '' : body.value.trim(),
            smsBody: sms.value.trim() === DEFAULTS.smsBody ? '' : sms.value.trim(),
        };
        if (!name.value.trim()) { toast('Please enter the practice name.', 'error'); return; }
        if (settings.replyTo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(settings.replyTo)) { toast('The reply e-mail address doesn\'t look right.', 'error'); return; }
        try {
            await api.updatePractice(S.practice.id, { name: name.value.trim(), settings });
            S.practice = { ...S.practice, name: name.value.trim(), settings };
            document.querySelector('.topbar .title').firstChild.textContent = S.practice.name;
            toast('Settings saved.', 'ok');
        } catch (e) { showError(e); }
    }

    function drawSms() {
        const p = S.practice;
        const seen = p.sms_seen_at;
        const live = seen && (Date.now() - new Date(seen)) < 30 * 60000;
        const isAndroid = /Android/i.test(navigator.userAgent);
        clear(smsBox,
            h('p.help', 'Texts are sent from an ordinary Android phone with a SIM card, kept at the practice and plugged in. ',
                'Clients see the phone\'s own number, and texts cost whatever that SIM\'s plan charges (many plans include unlimited texts). ',
                'The phone needs the "Reminders SMS" app (see SMS-GATEWAY.md).'),
            p.sms_key_hash
                ? h('p', live ? h('span.state.sent', 'Connected') : h('span.state.bad', 'Not connected'), ' ',
                    seen ? `Last checked in ${niceTime(seen)}` : 'The phone has not checked in yet.', p.sms_info ? ` · ${p.sms_info}` : '')
                : h('p', h('span.state.later', 'No phone set up yet')),
            h('div.row',
                isAndroid ? h('button.btn.primary', { onclick: () => connect(true) }, 'Connect THIS phone') : null,
                h('button.btn', { onclick: () => connect(false) }, p.sms_key_hash ? 'Connect a different phone (new key)' : 'Set up the text phone')));
    }

    async function connect(here) {
        if (S.practice.sms_key_hash && !await confirmBox('Make a new key? The phone that is connected now will stop sending texts until it has the new key.', 'Make a new key')) return;
        let key;
        try { key = await api.newSmsKey(S.practice.id); } catch (e) { showError(e); return; }
        S.practice.sms_key_hash = 'set'; S.practice.sms_seen_at = null;
        const link = `rmsms://setup?url=${encodeURIComponent(SUPABASE_URL)}&anon=${encodeURIComponent(SUPABASE_ANON_KEY)}&key=${encodeURIComponent(key)}`;
        drawSms();
        if (here) { location.href = link; return; }
        modal('Connect the text phone', [
            h('p', 'On the Android phone:'),
            h('ol',
                h('li', 'Install the "Reminders SMS" app (see SMS-GATEWAY.md).'),
                h('li', 'Either open this Reminders website on the phone, sign in and choose Settings ▸ ', h('b', 'Connect THIS phone'), ' (easiest), or'),
                h('li', 'open the SMS app and type this key into it:')),
            h('pre.key', key),
            h('p.help', 'The key is only shown now. If it is lost, make a new one.'),
        ], [{ text: 'Copy the key', onClick: () => { navigator.clipboard.writeText(key).then(() => toast('Copied.', 'ok')); return false; } },
            { text: 'Done', kind: 'primary', value: true }]);
    }

    function testBox() {
        const ch = h('select.input.short', h('option', { value: 'email' }, 'E-mail'), h('option', { value: 'sms' }, 'Text'));
        const to = h('input.input', { placeholder: 'your e-mail address or mobile number', value: S.user.email });
        ch.onchange = () => { to.value = ch.value === 'email' ? S.user.email : ''; to.placeholder = ch.value === 'email' ? 'e-mail address' : 'mobile number'; };
        return h('div.row', ch, to, h('button.btn', { onclick: async () => {
            try {
                await api.sendTest(S.practice.id, ch.value, to.value);
                if (ch.value === 'email') {
                    const r = await api.sendEmailsNow(S.practice.id);
                    if (r && r.configured === false) { toast('Queued - but e-mail sending isn\'t set up yet (see the README). It is in the Outbox.', 'error'); return; }
                }
                toast(ch.value === 'email' ? 'Test e-mail sent - see the Outbox.' : 'Test text queued - the phone will send it within a minute.', 'ok');
            } catch (e) { showError(e); }
        } }, 'Send test'));
    }
}

// ---------------------------------------------------------------- staff

export async function showStaff(box) {
    const list = h('div');
    clear(box,
        h('div.screen-head', h('h1', 'Staff'), h('div.actions', h('button.btn.primary', { onclick: inviteDialog }, '+ Add someone'))),
        h('p.help', h('b', 'Staff'), ' can look after clients and reminders and see the Outbox. ',
            h('b', 'Practice admins'), ' can also change Settings, the text phone and Staff, and see the subscription.'),
        list);
    load();

    async function load() {
        let members, invites;
        try { [members, invites] = await Promise.all([api.members(S.practice.id), api.invites(S.practice.id)]); } catch (e) { showError(e); return; }
        clear(list, h('table.grid.big',
            h('tr', h('th', 'Name'), h('th', 'E-mail'), h('th', 'Role'), h('th', '')),
            members.map(m => h('tr',
                h('td', m.display_name || '—'), h('td', m.email),
                h('td', m.user_id === S.user.id ? 'Practice admin (you)' : h('select.input.short', {
                    onchange: async e => { try { await api.updateMember(S.practice.id, m.user_id, { role: e.target.value }); toast('Role changed.', 'ok'); } catch (err) { showError(err); load(); } },
                }, h('option', { value: 'admin', selected: m.role === 'admin' }, 'Practice admin'), h('option', { value: 'staff', selected: m.role === 'staff' }, 'Staff'))),
                h('td.right',
                    h('button.btn.small', { onclick: async () => { const n = await promptBox('Name', 'Name for ' + m.email, m.display_name); if (n === null) return; try { await api.updateMember(S.practice.id, m.user_id, { display_name: n.trim() }); load(); } catch (e) { showError(e); } } }, 'Rename'),
                    m.user_id === S.user.id ? null : h('button.btn.small.danger', { onclick: async () => {
                        if (!await confirmBox(`Remove ${m.display_name || m.email}? They will no longer be able to open this practice.`, 'Remove', 'Cancel', true)) return;
                        try { await api.removeMember(S.practice.id, m.user_id); load(); } catch (e) { showError(e); }
                    } }, 'Remove')))),
            invites.map(i => h('tr.pending',
                h('td', i.display_name || '—'), h('td', i.email), h('td', (i.role === 'admin' ? 'Practice admin' : 'Staff') + ' · invited'),
                h('td.right', h('button.btn.small.danger', { onclick: async () => { try { await api.removeInvite(i.id); load(); } catch (e) { showError(e); } } }, 'Cancel invite'))))));
    }

    async function inviteDialog() {
        const email = h('input.input', { type: 'email', placeholder: 'their e-mail address', autofocus: true });
        const name = h('input.input', { placeholder: 'their name' });
        const role = h('select.input', h('option', { value: 'staff' }, 'Staff'), h('option', { value: 'admin' }, 'Practice admin'));
        const ok = await modal('Add someone', [
            h('label.lbl', 'E-mail'), email, h('label.lbl', 'Name'), name, h('label.lbl', 'Role'), role,
            h('p.help', 'Nothing is e-mailed automatically, so let them know: they open Reminders, choose "Create an account" with this e-mail address (or just sign in if they already have an EyeDeation account), and join the practice automatically.'),
        ], [{ text: 'Cancel', value: false }, { text: 'Add', kind: 'primary', onClick: () => /^\S+@\S+\.\S+$/.test(email.value.trim()) || (toast('Please enter an e-mail address.', 'error'), false) }]).done;
        if (!ok) return;
        try { await api.invite(S.practice.id, email.value, role.value, name.value.trim()); toast('Added - let them know.', 'ok'); load(); } catch (e) { showError(e); }
    }
}
