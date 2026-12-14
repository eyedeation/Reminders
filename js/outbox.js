// ============================================================================
//  Outbox: every e-mail, text and letter - waiting, sent, or not sent (and why).
//  Letters wait under "Letters to print" until they are printed and marked printed.
// ============================================================================
import * as api from './api.js';
import { S } from './state.js';
import { h, clear, toast, showError, modal, confirmBox, niceTime, clientName, store } from './ui.js';
import { lettersDocument, labelsDocument, printDocument, LABEL_SHEETS } from './print.js';

const STATUS = {
    queued: ['Waiting', 'later'], held: ['Held till next month', 'due'], sending: ['Sending', 'due'], sent: ['Sent', 'sent'],
    failed: ['Not sent', 'bad'], cancelled: ['Cancelled', 'later'], skipped: ['Not sent', 'later'],
};
const CHANNEL_NAME = { email: 'E-mail', sms: 'Text', letter: 'Letter' };
const FILTERS = [['', 'Everything'], ['waiting', 'Waiting'], ['letters', 'Letters to print'], ['sent', 'Sent'], ['problems', 'Not sent']];

/** A letter template from Settings by name (for "show the logo"). */
const template = name => ((S.practice.settings || {}).letterTemplates || []).find(t => t && t.name === name) || {};
const toLetter = m => ({ address: m.to_address, body: m.body, showLogo: template(m.subject).showLogo !== false });

export async function show(box, startFilter = '') {
    let filter = startFilter;
    const list = h('div');
    const bar = h('div');
    const tabs = h('div.tabs', FILTERS.map(([k, t]) => h('button.tab', { onclick: () => { filter = k; load(); } }, t,
        k === 'letters' ? h('span.badge-count#lbadge') : null)));
    clear(box,
        h('div.screen-head', h('h1', 'Outbox'),
            h('div.actions', h('button.btn', { onclick: async () => { await S.checkAndSend(false); load(); } }, 'Check & send now'))),
        h('p.help', 'E-mails and texts go out within a few minutes (texts from your own Android phone go while it is on). ',
            'Anything over this month\'s allowance is held and goes at the start of next month. Letters wait under "Letters to print".'),
        tabs, bar, list);
    S.on('messages', load);
    load();

    async function load() {
        [...tabs.children].forEach((b, i) => b.classList.toggle('on', FILTERS[i][0] === filter));
        let rows;
        try {
            rows = filter === 'letters'
                ? await api.messages(S.practice.id, { status: 'queued', channel: 'letter', limit: 500 })
                : await api.messages(S.practice.id, { status: filter, limit: 300 });
        } catch (e) { showError(e); return; }
        api.messageCounts(S.practice.id).then(c => { const b = document.getElementById('lbadge'); if (b) b.textContent = c.letters ? String(c.letters) : ''; }).catch(() => {});
        clear(bar, filter === 'letters' && rows.length ? lettersBar(rows.slice().reverse(), load) : null);
        clear(list, rows.length
            ? h('table.grid.big', h('tr', h('th', 'When'), h('th', 'To'), h('th', ''), h('th.hide-sm', 'Message'), h('th', 'Status'), h('th', '')),
                rows.map(m => messageRow(m, load, true)))
            : h('p.empty', filter === 'letters' ? 'No letters waiting to be printed.' : filter ? 'Nothing here.' : 'No messages yet.'));
    }
}

/** Print all the waiting letters (oldest first), labels for them, and mark them printed. */
function lettersBar(letters, reload) {
    const n = letters.length;
    const s = n === 1 ? '' : 's';
    const markPrinted = async () => {
        try {
            const done = await api.lettersPrinted(letters.map(m => m.id));
            toast(`${done} letter${done === 1 ? '' : 's'} marked as printed.`, 'ok');
            reload();
        } catch (e) { showError(e); }
    };
    return h('div.printbar',
        h('span', h('b', `${n} letter${s}`), ' waiting to be printed.'),
        h('button.btn.primary', { onclick: async () => {
            await printDocument(lettersDocument(S.practice, letters.map(toLetter)));
            if (await confirmBox(`Did ${n === 1 ? 'the letter' : `all ${n} letters`} print properly? ${n === 1 ? 'It' : 'They'} will be marked as printed (sent).`, 'Yes, mark them printed', 'Not yet'))
                markPrinted();
        } }, `Print ${n} letter${s}`),
        h('button.btn', { onclick: () => labelsDialog(letters.map(m => (m.to_address || '').split('\n').filter(Boolean))) }, 'Print address labels'),
        h('button.btn', { onclick: async () => {
            if (await confirmBox(`Mark ${n === 1 ? 'the letter' : `all ${n} letters`} as printed without printing now?`, 'Mark printed')) markPrinted();
        } }, 'Mark as printed'),
        h('span.sub', 'Print at actual size (100%). For window envelopes, fold the letter so the address shows in the window.'));
}

/** Choose a label sheet (and how many labels are already used), then print. */
export async function labelsDialog(addresses, noAddress = 0) {
    const sheet = h('select.input', Object.entries(LABEL_SHEETS).map(([k, sh]) => h('option', { value: k }, sh.name)));
    sheet.value = store.get('labelSheet', 'L7160');
    const skip = h('input.input.tiny', { type: 'number', min: 0, max: 23, value: 0 });
    const ok = await modal('Print address labels', [
        h('p', h('b', `${addresses.length} address${addresses.length === 1 ? '' : 'es'}`),
            noAddress ? ` (${noAddress} client${noAddress === 1 ? ' has' : 's have'} no postal address and ${noAddress === 1 ? 'is' : 'are'} left out)` : '', '.'),
        h('label.lbl', 'Label sheet (A4)'), sheet,
        h('label.lbl', 'Labels already used on the first sheet'), h('div.inline', skip, h('span.sub', 'counting across from the top left - those are left blank')),
        h('p.help', 'Load the label sheets in the printer and print at actual size (100%), not "fit to page". ',
            'Try one sheet on plain paper first and hold it against a label sheet to check it lines up.'),
    ], [{ text: 'Cancel', value: false }, { text: 'Print labels', kind: 'primary', value: true }]).done;
    if (!ok) return;
    store.set('labelSheet', sheet.value);
    printDocument(labelsDocument(addresses, sheet.value, Math.max(0, Number(skip.value) || 0)));
}

/** One message as a table row (also used on a client's page). */
export function messageRow(m, reload, withClient = true) {
    const letter = m.channel === 'letter';
    const [label, cls] = letter && m.status === 'queued' ? ['To print', 'print']
        : letter && m.status === 'sent' ? ['Printed', 'sent'] : (STATUS[m.status] || [m.status, 'later']);
    const act = async (e, action) => {
        e.stopPropagation();
        try {
            await api.messageAction(m.id, action);
            if (action === 'retry' && m.channel !== 'letter') await api.sendEmailsNow(S.practice.id);
            toast(action === 'retry' ? (letter ? 'Back in Letters to print.' : 'Trying again.') : 'Cancelled.', 'ok'); reload();
        } catch (err) { showError(err); }
    };
    const addr = (m.to_address || '').split('\n');
    return h('tr.link', { onclick: () => view(m, reload) },
        h('td', niceTime(m.sent_at || m.created_at), h('div.sub', m.created_by)),
        withClient ? h('td', m.rm_clients ? h('a', { href: '#clients/' + m.rm_clients.id, onclick: e => e.stopPropagation() }, clientName(m.rm_clients)) : '—',
            h('div.sub', letter ? addr[addr.length - 1] : m.to_address)) : h('td', letter ? addr[addr.length - 1] || '—' : m.to_address || '—'),
        h('td', CHANNEL_NAME[m.channel] || m.channel),
        withClient ? h('td.hide-sm.preview', letter ? m.subject : (m.subject || m.body)) : null,
        h('td', h('span.state.' + cls, label), m.error ? h('div.sub.err', m.error) : null),
        h('td.right',
            ['failed', 'cancelled'].includes(m.status) ? h('button.btn.small', { onclick: e => act(e, 'retry') }, 'Try again') : null,
            ['queued', 'held'].includes(m.status) ? h('button.btn.small', { onclick: e => act(e, 'cancel') }, 'Cancel') : null));
}

function view(m, reload) {
    const letter = m.channel === 'letter';
    modal(letter ? 'Letter: ' + (m.subject || '') : m.channel === 'email' ? 'E-mail' : 'Text message', [
        h('p', h('b', 'To: '), letter ? h('span', (m.to_address || '(no address)').split('\n').flatMap((x, i) => i ? [h('br'), x] : [x])) : (m.to_address || '(none)')),
        !letter && m.subject ? h('p', h('b', 'Subject: '), m.subject) : null,
        h('pre.msgbody', m.body || ''),
        h('p.sub', `Created ${niceTime(m.created_at)} by ${m.created_by}` + (m.sent_at ? ` · ${letter ? 'printed' : 'sent'} ${niceTime(m.sent_at)}` : '') +
            (m.attempts > 1 ? ` · ${m.attempts} attempts` : '')),
        m.error ? h('p.warn', m.error) : null,
    ], letter && m.to_address && m.status !== 'failed' ? [
        { text: 'Close', value: null },
        { text: m.status === 'queued' ? 'Print this letter' : 'Print it again', kind: 'primary', onClick: async () => {
            await printDocument(lettersDocument(S.practice, [toLetter(m)]));
            if (m.status === 'queued' && await confirmBox('Did it print properly? It will be marked as printed.', 'Yes, mark it printed', 'Not yet')) {
                try { await api.lettersPrinted([m.id]); toast('Marked as printed.', 'ok'); if (reload) reload(); } catch (e) { showError(e); }
            }
            return true;
        } },
    ] : undefined);
}
