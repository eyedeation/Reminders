// ============================================================================
//  "Due soon": every active reminder due in the next few weeks, and whether
//  its message has gone yet.
// ============================================================================
import * as api from './api.js';
import { S } from './state.js';
import { h, clear, showError, store, niceDate, niceTime, addDays, daysBetween, repeatText, clientName, clock } from './ui.js';

const RANGES = [[14, 'Next 2 weeks'], [30, 'Next 30 days'], [60, 'Next 2 months'], [90, 'Next 3 months'], [365, 'Next 12 months']];

/** Where a reminder is up to: sent, sending today, or the day it will be sent. */
export function sendState(r, today) {
    const sendOn = addDays(r.due_on, -r.notify_days_before);
    if (r.last_sent_due === r.due_on) return { cls: 'sent', text: 'Issued' + (r.last_sent_at ? ' ' + niceTime(r.last_sent_at) : '') };
    if (sendOn <= today) return { cls: 'due', text: 'Sending today' };
    return { cls: 'later', text: 'Sends ' + niceDate(sendOn) };
}

export async function show(box) {
    const today = S.today();
    let days = store.get('upcomingDays', 30);
    const list = h('div');
    const status = h('div.statusrow');
    const range = h('select.input.short', { onchange: e => { days = Number(e.target.value); store.set('upcomingDays', days); load(); } },
        RANGES.map(([d, t]) => h('option', { value: d, selected: d === days }, t)));

    clear(box,
        h('div.screen-head', h('h1', 'Due soon'),
            h('div.actions', range,
                h('button.btn', { onclick: async () => { await S.checkAndSend(false); load(); } }, 'Check & send now'),
                h('a.btn.primary', { href: '#clients/new' }, '+ New client'))),
        status, list);

    S.on('messages', () => drawStatus());
    load();

    async function load() {
        clear(list, h('p.empty', 'Loading...'));
        drawStatus();
        let rows;
        try { rows = await api.upcoming(S.practice.id, today, addDays(today, days)); } catch (e) { showError(e); return; }
        if (!rows.length) {
            clear(list, h('div.emptybox', h('p', 'No reminders are due in this period.'),
                h('p.help', 'Open a client and use "+ Add reminder" to set one up.')));
            return;
        }
        let lastMonth = '';
        clear(list, h('table.grid.big',
            h('tr', h('th', 'Due'), h('th', 'Client'), h('th', 'Reminder'), h('th.hide-sm', 'Repeats'), h('th', 'Message')),
            rows.map(r => {
                const month = new Date(r.due_on + 'T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
                const st = sendState(r, today);
                const left = daysBetween(today, r.due_on);
                const head = month !== lastMonth ? h('tr.month', h('td', { colSpan: 5 }, (lastMonth = month))) : null;
                return [head, h('tr.link', { onclick: () => { location.hash = '#clients/' + r.client_id; } },
                    h('td', h('b', niceDate(r.due_on)), r.due_time ? h('div', clock(r.due_time)) : null,
                        h('div.sub', left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`)),
                    h('td', clientName(r.rm_clients), h('div.sub', contactText(r.rm_clients, r.channel))),
                    h('td', r.reminder_type || 'Reminder', r.about ? h('div.sub', 'for ' + r.about) : null),
                    h('td.hide-sm', r.due_time ? 'Appointment' : repeatText(r)),
                    h('td', h('span.state.' + st.cls, st.text)))];
            })));
    }

    async function drawStatus() {
        let c = S.counts;
        try { c = await api.messageCounts(S.practice.id); } catch { /* keep the last */ }
        let u = S.usage;
        try { u = S.usage = await api.usage(S.practice.id); } catch { /* keep the last */ }
        const seen = S.practice.sms_seen_at;
        const phoneOk = seen && (Date.now() - new Date(seen)) < 30 * 60000;
        const service = u && u.texts_via === 'service';
        clear(status,
            h('a.stat', { href: '#outbox' }, h('b', String(c.waiting)), ' waiting to go'),
            c.letters ? h('a.stat.warn', { href: '#outbox/letters' }, h('b', String(c.letters)), ` letter${c.letters === 1 ? '' : 's'} to print`) : null,
            c.problems ? h('a.stat.bad', { href: '#outbox' }, h('b', String(c.problems)), ' not sent - check the Outbox') : null,
            c.held ? h('a.stat.warn', { href: '#outbox/waiting', title: 'Over this month\'s allowance' },
                h('b', String(c.held)), ` held till ${u ? u.next_month : 'next month'}`) : null,
            u ? h('span.stat' + (u.emails_used >= u.emails ? '.warn' : ''), { title: `This month, on ${u.plan || 'your plan'}` },
                `This month: ${u.emails_used} of ${u.emails} e-mails`,
                service ? ` · ${u.texts_used} of ${u.texts} texts` : '') : null,
            service
                ? h('span.stat', { title: 'Texts are sent for you by EyeDeation, from ' + u.sender }, 'Texts sent by EyeDeation')
                : h('span.stat' + (phoneOk ? '' : '.warn'), { title: 'The Android phone that sends the texts' },
                    S.practice.sms_key_hash
                        ? (phoneOk ? 'Text phone connected' : 'Text phone last seen ' + (seen ? niceTime(seen) : 'never'))
                        : 'Texts: no phone set up yet' + (S.role === 'admin' ? ' (Settings)' : '')));
    }
}

/** "E-mail and text", "E-mail only (no mobile)" ... for a client and a reminder's channel. */
export function contactText(c, channel = 'client') {
    if (!c) return '';
    const ch = channel === 'client' ? c.contact_by : channel;
    if (ch === 'none') return 'No reminders wanted';
    if (ch === 'letter') return c.address1 && c.postcode ? 'Letter' : 'Letter (no address!)';
    const e = ch === 'email' || ch === 'both', t = ch === 'sms' || ch === 'both';
    const parts = [];
    if (e) parts.push(c.email ? 'E-mail' : 'E-mail (no address!)');
    if (t) parts.push(c.phone ? 'Text' : 'Text (no mobile!)');
    return parts.join(' + ');
}
