// ============================================================================
//  Outbox: every e-mail and text - waiting, sent, or not sent (and why).
// ============================================================================
import * as api from './api.js';
import { S } from './state.js';
import { h, clear, toast, showError, modal, niceTime, clientName } from './ui.js';

const STATUS = {
    queued: ['Waiting', 'later'], sending: ['Sending', 'due'], sent: ['Sent', 'sent'],
    failed: ['Not sent', 'bad'], cancelled: ['Cancelled', 'later'], skipped: ['Not sent', 'later'],
};
const FILTERS = [['', 'Everything'], ['queued', 'Waiting'], ['sent', 'Sent'], ['problems', 'Not sent']];

export async function show(box) {
    let filter = '';
    const list = h('div');
    const tabs = h('div.tabs', FILTERS.map(([k, t]) => h('button.tab', { onclick: () => { filter = k; load(); } }, t)));
    clear(box,
        h('div.screen-head', h('h1', 'Outbox'),
            h('div.actions', h('button.btn', { onclick: async () => { await S.checkAndSend(false); load(); } }, 'Check & send now'))),
        h('p.help', 'E-mails go out within a few minutes. Texts go from the practice\'s Android phone, which collects them every minute while it is on.'),
        tabs, list);
    S.on('messages', load);
    load();

    async function load() {
        [...tabs.children].forEach((b, i) => b.classList.toggle('on', FILTERS[i][0] === filter));
        let rows;
        try { rows = await api.messages(S.practice.id, { status: filter, limit: 300 }); } catch (e) { showError(e); return; }
        clear(list, rows.length
            ? h('table.grid.big', h('tr', h('th', 'When'), h('th', 'To'), h('th', ''), h('th.hide-sm', 'Message'), h('th', 'Status'), h('th', '')),
                rows.map(m => messageRow(m, load, true)))
            : h('p.empty', filter ? 'Nothing here.' : 'No messages yet.'));
    }
}

/** One message as a table row (also used on a client's page). */
export function messageRow(m, reload, withClient = true) {
    const [label, cls] = STATUS[m.status] || [m.status, 'later'];
    const act = async (e, action) => {
        e.stopPropagation();
        try {
            await api.messageAction(m.id, action);
            if (action === 'retry' && m.channel === 'email') await api.sendEmailsNow(S.practice.id);
            toast(action === 'retry' ? 'Trying again.' : 'Cancelled.', 'ok'); reload();
        } catch (err) { showError(err); }
    };
    return h('tr.link', { onclick: () => view(m) },
        h('td', niceTime(m.sent_at || m.created_at), h('div.sub', m.created_by)),
        withClient ? h('td', m.rm_clients ? h('a', { href: '#clients/' + m.rm_clients.id, onclick: e => e.stopPropagation() }, clientName(m.rm_clients)) : '—',
            h('div.sub', m.to_address)) : h('td', m.to_address || '—'),
        h('td', m.channel === 'email' ? 'E-mail' : 'Text'),
        withClient ? h('td.hide-sm.preview', m.subject || m.body) : null,
        h('td', h('span.state.' + cls, label), m.error ? h('div.sub.err', m.error) : null),
        h('td.right',
            ['failed', 'cancelled'].includes(m.status) ? h('button.btn.small', { onclick: e => act(e, 'retry') }, 'Try again') : null,
            m.status === 'queued' ? h('button.btn.small', { onclick: e => act(e, 'cancel') }, 'Cancel') : null));
}

function view(m) {
    modal(m.channel === 'email' ? 'E-mail' : 'Text message', [
        h('p', h('b', 'To: '), m.to_address || '(none)'),
        m.subject ? h('p', h('b', 'Subject: '), m.subject) : null,
        h('pre.msgbody', m.body || ''),
        h('p.sub', `Created ${niceTime(m.created_at)} by ${m.created_by}` + (m.sent_at ? ` · sent ${niceTime(m.sent_at)}` : '') +
            (m.attempts > 1 ? ` · ${m.attempts} attempts` : '')),
        m.error ? h('p.warn', m.error) : null,
    ]);
}
