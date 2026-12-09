// ============================================================================
//  Clients: the list (search, import), and one client's details, reminders
//  and messages.
// ============================================================================
import * as api from './api.js';
import { S } from './state.js';
import { h, clear, toast, showError, modal, confirmBox, niceDate, addDays, addPeriod, repeatText, clientName, UNIT, clock } from './ui.js';
import { sendState, contactText } from './upcoming.js';
import { messageRow, labelsDialog } from './outbox.js';
import { postalLines } from './print.js';

const CONTACT = { both: 'E-mail and text', email: 'E-mail only', sms: 'Text only', letter: 'Letter (by post)', none: 'No reminders' };
const CHANNEL = { client: "The client's choice", email: 'E-mail', sms: 'Text', both: 'E-mail and text', letter: 'Letter' };

// ---------------------------------------------------------------- the list

export async function show(box) {
    const search = h('input.input.search', { type: 'search', placeholder: 'Search by name, e-mail, phone, postcode, reference or category', autofocus: true });
    const archived = h('input', { type: 'checkbox' });
    const cats = S.categories();
    const catFilter = h('select.input.short', { onchange: () => load() },
        h('option', { value: '' }, 'All categories'), cats.map(c => h('option', { value: c }, c)), h('option', { value: '-' }, 'No category'));
    const list = h('div');
    const count = h('span.sub');
    clear(box,
        h('div.screen-head', h('h1', 'Clients ', count),
            h('div.actions',
                h('button.btn', { onclick: () => labelsForList() }, 'Print address labels'),
                h('button.btn', { onclick: () => importDialog().then(ok => ok && load()) }, 'Import from a spreadsheet'),
                h('a.btn.primary', { href: '#clients/new' }, '+ New client'))),
        h('div.row', search, cats.length ? catFilter : null, h('label.check', archived, ' Archived clients')),
        list);
    let timer;
    search.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
    archived.onchange = load;
    api.clientCount(S.practice.id).then(n => { count.textContent = `(${n})`; }).catch(() => {});
    load();

    /** Address labels for the clients shown (search, category and archived as chosen). */
    async function labelsForList() {
        let rows;
        try { rows = await api.clients(S.practice.id, { search: search.value, archived: archived.checked, category: catFilter.value, limit: 2000 }); }
        catch (e) { showError(e); return; }
        const withAddr = rows.filter(c => c.address1 && c.postcode);
        if (!withAddr.length) { toast('None of these clients has a postal address.', 'error'); return; }
        labelsDialog(withAddr.map(postalLines), rows.length - withAddr.length);
    }

    async function load() {
        let rows;
        try { rows = await api.clients(S.practice.id, { search: search.value, archived: archived.checked, category: catFilter.value, limit: 300 }); }
        catch (e) { showError(e); return; }
        clear(list, rows.length ? h('table.grid.big',
            h('tr', h('th', 'Name'), h('th', 'Category'), h('th', 'E-mail'), h('th', 'Mobile'), h('th.hide-sm', 'Postcode'), h('th.hide-sm', 'Reminders by')),
            rows.map(c => h('tr.link', { onclick: () => { location.hash = '#clients/' + c.id; } },
                h('td', h('b', [c.last_name, c.first_name].filter(Boolean).join(', ') || '(no name)'), c.reference ? h('div.sub', c.reference) : null),
                h('td', c.category ? h('span.cat', c.category) : null),
                h('td', c.email), h('td', c.phone), h('td.hide-sm', c.postcode), h('td.hide-sm', CONTACT[c.contact_by]))),
            rows.length === 300 ? h('tr', h('td.sub', { colSpan: 6 }, 'Showing the first 300 - search to find others.')) : null)
            : h('div.emptybox', h('p', search.value || catFilter.value ? 'No clients match.' : archived.checked ? 'No archived clients.' : 'No clients yet.'),
                search.value || catFilter.value || archived.checked ? null : h('p.help', 'Add them one by one with "+ New client", or bring a list in with "Import from a spreadsheet".')));
    }
}

// ---------------------------------------------------------------- one client

export async function showClient(box, id) {
    let c = { contact_by: 'both', active: true };
    if (id) {
        clear(box, h('p.empty', 'Loading...'));
        try { c = await api.loadClient(id); } catch (e) { showError(e); clear(box, h('p.empty', 'That client could not be found.')); return; }
    }
    const f = {};
    const input = (k, label, opts = {}) => h('label.field' + (opts.wide ? '.wide' : ''), h('span.lbl', label),
        f[k] = h(opts.area ? 'textarea.input' : 'input.input', { value: c[k] || '', type: opts.type || 'text', rows: opts.area ? 3 : undefined, autocomplete: 'off' }));
    f.contact_by = h('select.input', Object.entries(CONTACT).map(([k, t]) => h('option', { value: k, selected: c.contact_by === k }, t)));
    const catList = S.categories();
    f.category = h('select.input', h('option', { value: '' }, '(none)'), catList.map(x => h('option', { value: x }, x)),
        c.category && !catList.includes(c.category) ? h('option', { value: c.category }, c.category) : null);
    f.category.value = c.category || '';
    const catHelp = !catList.length ? h('span.sub', S.role === 'admin' ? h('a', { href: '#settings' }, 'Set up categories in Settings') : 'No categories set up yet')
        : S.role === 'admin' ? h('a.sub', { href: '#settings' }, 'Change the list') : null;

    const remBox = h('div'), msgBox = h('div');
    const pcInfo = h('span.sub');
    clear(box,
        h('div.screen-head',
            h('div', h('a.back', { href: '#clients' }, '‹ Clients'), h('h1', id ? clientName(c) : 'New client'),
                c.category ? h('span.cat', c.category) : null, ' ',
                c.active === false ? h('span.state.later', 'Archived - no reminders are sent') : null),
            h('div.actions',
                id ? h('button.btn', { onclick: archive }, c.active === false ? 'Restore' : 'Archive') : null,
                id ? h('button.btn.danger', { onclick: remove }, 'Delete') : null,
                h('button.btn.primary', { onclick: save }, id ? 'Save changes' : 'Save client'))),
        h('div.panel',
            h('div.form',
                input('title', 'Title', {}), input('first_name', 'First name'), input('last_name', 'Last name'), input('reference', 'Your reference'),
                input('email', 'E-mail', { type: 'email' }), input('phone', 'Mobile (for texts)', { type: 'tel' }),
                input('other_phone', 'Other phone', { type: 'tel' }),
                h('label.field', h('span.lbl', 'Send reminders by'), f.contact_by),
                h('label.field', h('span.lbl', 'Category'), f.category, catHelp),
                h('label.field', h('span.lbl', 'Postcode'), f.postcode = h('input.input', { value: c.postcode || '', autocomplete: 'off', placeholder: 'fills in the town' }), pcInfo),
                input('address1', 'Address'), input('address2', 'Address line 2'), input('town', 'Town'), input('county', 'County'),
                input('notes', 'Notes', { area: true, wide: true }))),
        id ? [h('div.sectionhead', h('h2', 'Reminders'), h('button.btn.primary', { onclick: () => reminderDialog(c, null).then(r => r && loadReminders()) }, '+ Add reminder')), remBox,
            h('div.sectionhead', h('h2', 'Messages sent')), msgBox] : h('p.help', 'Save the client, then add their reminders.'));
    f.title.classList.add('short');
    f.postcode.addEventListener('change', () => lookUpPostcode(f.postcode.value, f, pcInfo));
    if (!id) f.first_name.focus();
    if (id) { loadReminders(); loadMessages(); S.on('messages', loadMessages); }

    function values() {
        const v = {};
        for (const k of api.CLIENT_FIELDS) if (f[k]) v[k] = f[k].value.trim();
        return v;
    }
    async function save() {
        const v = values();
        if (!v.first_name && !v.last_name) { toast('Please enter a name.', 'error'); return; }
        if (v.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) { toast('That e-mail address doesn\'t look right.', 'error'); return; }
        try {
            if (id) { await api.updateClient(id, v); c = { ...c, ...v }; toast('Saved.', 'ok'); }
            else { const row = await api.insertClient({ ...v, practice_id: S.practice.id }); toast('Client added - now add their reminders.', 'ok'); location.hash = '#clients/' + row.id; }
        } catch (e) { showError(e); }
    }
    async function archive() {
        const to = c.active === false;
        if (!to && !await confirmBox(`Archive ${clientName(c)}? No reminders are sent to archived clients. You can restore them later.`, 'Archive')) return;
        try { await api.updateClient(id, { active: to }); toast(to ? 'Restored.' : 'Archived.', 'ok'); showClient(box, id); } catch (e) { showError(e); }
    }
    async function remove() {
        if (!await confirmBox(`Delete ${clientName(c)} and all their reminders for good? (Use Archive to keep their record.)`, 'Delete', 'Cancel', true)) return;
        try { await api.deleteClient(id); toast('Deleted.'); location.hash = '#clients'; } catch (e) { showError(e); }
    }

    async function loadReminders() {
        let rows;
        try { rows = await api.remindersFor(id); } catch (e) { showError(e); return; }
        const today = S.today();
        clear(remBox, rows.length ? h('div.cards', rows.map(r => {
            const st = r.status === 'active' ? sendState(r, today) : { cls: 'later', text: r.status === 'stopped' ? 'Stopped' : 'Finished' };
            return h('div.card.reminder' + (r.status === 'active' ? '' : '.off'),
                h('div.cmain',
                    h('b', r.reminder_type || 'Reminder', r.about ? ' for ' + r.about : ''),
                    h('div', r.due_time ? 'Appointment ' : 'Due ', h('b', niceDate(r.due_on), r.due_time ? ' at ' + clock(r.due_time) : ''),
                        r.due_time ? '' : ' · ' + repeatText(r), ' · ', `sent ${r.notify_days_before} day${r.notify_days_before === 1 ? '' : 's'} before`),
                    h('div.sub', 'By: ', contactText(c, r.channel), r.message ? ' · own wording' : '', r.notes ? ' · ' + r.notes : '')),
                h('span.state.' + st.cls, st.text),
                h('div.actions',
                    h('button.btn.small', { onclick: () => reminderDialog(c, r).then(x => x && loadReminders()) }, 'Change'),
                    r.status === 'active' ? h('button.btn.small', { onclick: () => sendNow(r) }, 'Send now') : null));
        })) : h('p.empty', 'No reminders yet.'));
    }
    async function sendNow(r) {
        if (!await confirmBox(`Send the ${r.reminder_type || 'reminder'} message to ${clientName(c)} now?`, 'Send now')) return;
        try {
            const n = await api.sendNow(r.id);
            await api.sendEmailsNow(S.practice.id);
            toast(n ? 'Sent to the outbox.' : 'Nothing to send - check the client\'s e-mail / mobile and "Send reminders by".', n ? 'ok' : 'error');
            loadReminders(); loadMessages();
        } catch (e) { showError(e); }
    }
    async function loadMessages() {
        let rows;
        try { rows = await api.messages(S.practice.id, { clientId: id, limit: 30 }); } catch (e) { showError(e); return; }
        clear(msgBox, rows.length ? h('table.grid', rows.map(m => messageRow(m, loadMessages, false))) : h('p.empty', 'None yet.'));
    }
}

// ---------------------------------------------------------------- adding / changing a reminder

export async function reminderDialog(c, r) {
    const today = S.today();
    const isNew = !r;
    const kinds = S.types();
    const OTHER = '\u0000other';

    // What it's for: asking them to book, or a booked appointment (which has a time).
    let mode = r ? (r.due_time || (S.type(r.reminder_type) || {}).purpose === 'appointment' ? 'appointment' : 'recall') : 'recall';
    const dueFor = k => !k ? addPeriod(today, 6, 'month') : k.purpose === 'appointment' ? addDays(today, 7)
        : k.every ? addPeriod(today, k.every, k.unit) : addDays(today, 7);
    r = r || { reminder_type: '', due_on: '', due_time: null, repeat_every: null, repeat_unit: null,
        notify_days_before: Number(S.set('defaultDaysBefore', 14)), channel: 'client', message: '', status: 'active', about: '', notes: '' };

    const modeRecall = h('button.seg', { type: 'button', onclick: () => setMode('recall') }, 'Ask them to book', h('small', 'e.g. a check-up is due'));
    const modeAppt = h('button.seg', { type: 'button', onclick: () => setMode('appointment') }, 'Remind them of an appointment', h('small', 'already booked, with a time'));
    const kind = h('select.input', { autofocus: true });
    const otherName = h('input.input', { placeholder: 'name of this kind of reminder', value: '' });
    const about = h('input.input', { value: r.about, placeholder: "optional - e.g. a pet's or child's name, or an event" });
    const due = h('input.input.short', { type: 'date', value: r.due_on });
    const time = h('input.input.short', { type: 'time', value: r.due_time ? String(r.due_time).slice(0, 5) : '', step: 300 });
    const quick = h('div.chips', [[3, 'month'], [6, 'month'], [1, 'year'], [2, 'year']].map(([n, u]) =>
        h('button.chip', { type: 'button', onclick: () => { due.value = addPeriod(today, n, u); dueTouched = true; hint(); } }, `In ${n} ${UNIT[u][n === 1 ? 0 : 1]}`)));
    const repeats = h('select.input.short', h('option', { value: '' }, 'Just once'), h('option', { value: 'yes' }, 'Repeats every'));
    const every = h('input.input.tiny', { type: 'number', min: 1, max: 120, value: r.repeat_every || 6 });
    const unit = h('select.input.short', Object.entries(UNIT).map(([k, [, pl]]) => h('option', { value: k, selected: (r.repeat_unit || 'month') === k }, pl)));
    repeats.value = r.repeat_every ? 'yes' : '';
    const before = h('input.input.tiny', { type: 'number', min: 0, max: 365, value: r.notify_days_before });
    const channel = h('select.input', Object.entries(CHANNEL).map(([k, t]) => h('option', { value: k, selected: r.channel === k }, t)));
    const message = h('textarea.input', { rows: 3, value: r.message, placeholder: 'Leave empty to use the wording in Settings.' });
    const notes = h('input.input', { value: r.notes, placeholder: 'only seen by the practice' });
    const status = h('select.input.short', h('option', { value: 'active' }, 'Active'), h('option', { value: 'stopped' }, 'Stopped'),
        r.status === 'finished' ? h('option', { value: 'finished' }, 'Finished') : null);
    status.value = r.status;
    const hintEl = h('p.hint');
    const wordingEl = h('span.sub');
    const repeatRow = h('span.inline', every, unit);
    const timeField = h('label.field', h('span.lbl', 'Time'), time);
    const repeatField = h('label.field.wide', h('span.lbl', 'Repeats'), h('div.inline', repeats, repeatRow));
    const quickWrap = h('span', quick);
    const otherWrap = h('div', otherName);
    let dueTouched = !isNew;
    due.addEventListener('input', () => { dueTouched = true; });

    /** The kinds of reminder for this purpose (plus the reminder's own kind if it isn't in Settings). */
    function fillKinds(keep) {
        const list = kinds.filter(k => k.purpose === mode);
        const names = list.map(k => k.name);
        const current = keep !== undefined ? keep : r.reminder_type;
        clear(kind,
            list.map(k => h('option', { value: k.name }, k.name)),
            current && !names.some(n => n.toLowerCase() === current.toLowerCase()) ? h('option', { value: current }, current) : null,
            h('option', { value: OTHER }, list.length ? 'Other…' : 'Type a name…'));
        const match = [...kind.options].find(o => o.value.toLowerCase() === (current || '').toLowerCase());
        kind.value = match ? match.value : (list[0] ? list[0].name : OTHER);
    }

    function setMode(m, first = false) {
        mode = m;
        modeRecall.classList.toggle('on', m === 'recall');
        modeAppt.classList.toggle('on', m === 'appointment');
        timeField.hidden = m !== 'appointment';
        repeatField.hidden = m === 'appointment';
        quickWrap.hidden = m === 'appointment';
        fillKinds(first ? undefined : '');
        kindChosen(true);
    }

    /** Fill in the chosen kind's notice (and repeat / due date) and say which wording it uses. */
    function kindChosen(force = false) {
        otherWrap.hidden = kind.value !== OTHER;
        const k = kind.value === OTHER ? null : S.type(kind.value);
        clear(wordingEl, k && (k.emailSubject || k.emailBody || k.smsBody) ? `Uses the "${k.name}" wording.`
            : mode === 'appointment' ? 'Uses the appointment wording.' : 'Uses the standard wording.');
        if (k && (force || isNew)) {
            if (isNew || force) before.value = k.daysBefore;
            if (mode === 'recall') { repeats.value = k.every ? 'yes' : ''; if (k.every) { every.value = k.every; unit.value = k.unit; } }
            if (!dueTouched) due.value = dueFor(k);
        } else if (!k && !dueTouched) {
            due.value = mode === 'appointment' ? addDays(today, 7) : addPeriod(today, 6, 'month');
            if (mode === 'appointment' && isNew) before.value = 1;
        }
        hint();
    }

    function hint() {
        repeatRow.hidden = repeats.value !== 'yes';
        if (!due.value) { hintEl.textContent = ''; return; }
        const sendOn = addDays(due.value, -Number(before.value || 0));
        const repeating = mode === 'recall' && repeats.value;
        hintEl.textContent = due.value < today ? (repeating ? 'That date has passed - it will move on to the next repeat.' : 'That date has passed, so nothing will be sent.')
            : sendOn <= today ? 'The reminder will be sent as soon as you save.' : `The reminder will be sent on ${niceDate(sendOn)}.`;
    }
    for (const el of [due, repeats, before, every, unit]) el.addEventListener('input', hint);
    kind.addEventListener('change', () => kindChosen(true));
    // editing: keep the reminder's own settings; new: start from the first kind
    setMode(mode, true);
    if (!isNew) {
        before.value = r.notify_days_before; repeats.value = r.repeat_every ? 'yes' : '';
        every.value = r.repeat_every || 6; unit.value = r.repeat_unit || 'month'; due.value = r.due_on; hint();
    }

    const body = [
        h('div.segs', modeRecall, modeAppt),
        h('div.form',
            h('label.field', h('span.lbl', 'Kind of reminder'), kind, otherWrap, wordingEl),
            h('label.field', h('span.lbl', 'Who or what it\'s for (if not the client)'), about),
            h('label.field.wide', h('span.lbl', 'Date'), h('div.inline', due, quickWrap)),
            timeField,
            repeatField,
            h('label.field', h('span.lbl', 'Send the reminder'), h('div.inline', before, ' days before')),
            h('label.field', h('span.lbl', 'Send by'), channel),
            h('label.field.wide', h('span.lbl', 'Own wording for this client (optional)'), message),
            h('label.field', h('span.lbl', 'Notes'), notes),
            isNew ? null : h('label.field', h('span.lbl', 'Status'), status)),
        hintEl];

    const buttons = [
        isNew ? null : { text: 'Delete', kind: 'danger', onClick: async () => {
            if (!await confirmBox('Delete this reminder?', 'Delete', 'Cancel', true)) return false;
            try { await api.deleteReminder(r.id); toast('Deleted.'); return true; } catch (e) { showError(e); return false; }
        } },
        { text: 'Cancel', value: false },
        { text: isNew ? 'Add reminder' : 'Save', kind: 'primary', onClick: async () => {
            const typeName = kind.value === OTHER ? otherName.value.trim() : kind.value;
            if (!typeName) { toast('Please choose or type the kind of reminder.', 'error'); return false; }
            if (!due.value) { toast('Please choose the date.', 'error'); return false; }
            const appt = mode === 'appointment';
            if (appt && !time.value) { toast('Please enter the time of the appointment.', 'error'); return false; }
            const v = {
                reminder_type: typeName, about: about.value.trim(), due_on: due.value, due_time: appt ? time.value : null,
                repeat_every: !appt && repeats.value ? Math.max(1, Number(every.value) || 1) : null,
                repeat_unit: !appt && repeats.value ? unit.value : null,
                notify_days_before: Math.max(0, Math.min(365, Number(before.value) || 0)), channel: channel.value,
                message: message.value.trim(), notes: notes.value.trim(), status: isNew ? 'active' : status.value,
            };
            // a finished one-off given a new date in the future comes back to life
            if (v.status === 'finished' && v.due_on >= today) v.status = 'active';
            try {
                if (isNew) await api.insertReminder({ ...v, practice_id: S.practice.id, client_id: c.id });
                else await api.updateReminder(r.id, v);
                await S.checkAndSend(true);
                toast('Saved.', 'ok');
                return true;
            } catch (e) { showError(e); return false; }
        } },
    ].filter(Boolean);
    return modal((isNew ? 'New reminder for ' : 'Reminder for ') + clientName(c), body, buttons, { wide: true }).done;
}

// ---------------------------------------------------------------- import from a spreadsheet (CSV)

const ALIASES = {
    title: ['title', 'salutation'],
    first_name: ['first name', 'firstname', 'forename', 'forenames', 'first', 'given name'],
    last_name: ['last name', 'lastname', 'surname', 'family name'],
    full_name: ['name', 'full name', 'client name', 'client', 'owner', 'owner name', 'patient', 'patient name'],
    email: ['email', 'e-mail', 'email address', 'e-mail address'],
    mobile: ['mobile', 'mobile phone', 'mobile number', 'mobile no', 'cell'],
    phone: ['phone', 'telephone', 'tel', 'phone number', 'home phone', 'landline'],
    address1: ['address', 'address 1', 'address1', 'address line 1', 'street'],
    address2: ['address 2', 'address2', 'address line 2'],
    town: ['town', 'city', 'town/city'],
    county: ['county'],
    postcode: ['postcode', 'post code', 'zip', 'postal code'],
    reference: ['reference', 'ref', 'id', 'client id', 'account', 'account number', 'patient id', 'record', 'record number'],
    notes: ['notes', 'note', 'comments'],
    category: ['category', 'client category', 'patient category', 'client type', 'patient type', 'group'],
};

/** A small CSV reader (quotes, commas and line breaks inside quotes). */
export function parseCsv(text) {
    const rows = []; let row = [], cell = '', q = false;
    text = text.replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) {
            if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
            else cell += ch;
        } else if (ch === '"') q = true;
        else if (ch === ',') { row.push(cell); cell = ''; }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(cell); rows.push(row); row = []; cell = '';
        } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(x => x.trim() !== ''));
}

/** Turn CSV rows (first row = headings) into client records. */
export function csvToClients(rows) {
    const heads = rows[0].map(x => x.trim().toLowerCase().replace(/[_.]+/g, ' ').replace(/\s+/g, ' '));
    const col = {};
    for (const [k, names] of Object.entries(ALIASES)) { const i = heads.findIndex(x => names.includes(x)); if (i >= 0) col[k] = i; }
    const out = [];
    for (const r of rows.slice(1)) {
        const g = k => col[k] === undefined ? '' : (r[col[k]] || '').trim();
        let first = g('first_name'), last = g('last_name');
        if (!first && !last && g('full_name')) {
            const parts = g('full_name').split(/\s+/);
            last = parts.length > 1 ? parts.pop() : parts[0]; first = parts.length ? parts.join(' ') : '';
            if (first === last) first = '';
        }
        if (!first && !last) continue;
        const mobile = g('mobile') || (/^(\+?44|0)7/.test(g('phone').replace(/\s/g, '')) ? g('phone') : '');
        const other = mobile === g('phone') ? '' : g('phone');
        const email = g('email');
        out.push({
            title: g('title'), first_name: first, last_name: last, email, phone: mobile, other_phone: other,
            address1: g('address1'), address2: g('address2'), town: g('town'), county: g('county'), postcode: g('postcode'),
            reference: g('reference'), notes: g('notes'), category: g('category'),
            contact_by: email && mobile ? 'both' : email ? 'email' : mobile ? 'sms' : g('address1') && g('postcode') ? 'letter' : 'none',
        });
    }
    return { clients: out, found: Object.keys(col) };
}

async function importDialog() {
    const file = h('input', { type: 'file', accept: '.csv,text/csv' });
    const info = h('div');
    let parsed = null;
    file.onchange = async () => {
        const f = file.files[0];
        if (!f) return;
        try {
            const rows = parseCsv(await f.text());
            if (rows.length < 2) throw new Error('That file has no rows under the headings.');
            parsed = csvToClients(rows);
            clear(info,
                h('p', h('b', `${parsed.clients.length} client${parsed.clients.length === 1 ? '' : 's'}`), ' found. Columns used: ',
                    parsed.found.join(', ').replace(/_/g, ' ') || 'none'),
                parsed.clients.length ? h('table.grid', h('tr', h('th', 'Name'), h('th', 'E-mail'), h('th', 'Mobile'), h('th', 'Postcode')),
                    parsed.clients.slice(0, 5).map(c => h('tr', h('td', clientName(c)), h('td', c.email), h('td', c.phone), h('td', c.postcode)))) : null,
                parsed.clients.length > 5 ? h('p.sub', `...and ${parsed.clients.length - 5} more.`) : null);
        } catch (e) { parsed = null; clear(info, h('p.warn', e.message)); }
    };
    return modal('Import clients from a spreadsheet', [
        h('p.help', 'Save the spreadsheet as CSV (in Excel: File ▸ Save As ▸ CSV). The first row should have headings such as ',
            h('b', 'Title, First name, Surname, E-mail, Mobile, Address, Town, Postcode, Reference, Category'), '. Columns with other names are ignored.'),
        h('p.help', 'Reminders are not imported - add those to each client afterwards. Importing the same file twice adds the clients twice.'),
        file, info,
    ], [{ text: 'Cancel', value: false }, { text: 'Import', kind: 'primary', onClick: async () => {
        if (!parsed || !parsed.clients.length) { toast('Choose a CSV file first.', 'error'); return false; }
        try {
            // use the practice's spelling of a category; new categories are added to the list (admins)
            const known = S.categories();
            const fresh = [];
            for (const c of parsed.clients) {
                if (!c.category) continue;
                const k = known.concat(fresh).find(x => x.toLowerCase() === c.category.toLowerCase());
                if (k) c.category = k; else fresh.push(c.category);
            }
            const rows = parsed.clients.map(c => ({ ...c, practice_id: S.practice.id }));
            for (let i = 0; i < rows.length; i += 500) await api.insertClients(rows.slice(i, i + 500));
            if (fresh.length && S.role === 'admin') {
                const settings = { ...(S.practice.settings || {}), clientCategories: known.concat(fresh) };
                try { await api.updatePractice(S.practice.id, { settings }); S.practice.settings = settings; } catch { /* the clients are in; the list can be fixed in Settings */ }
            }
            toast(`${rows.length} clients imported.`, 'ok');
            return true;
        } catch (e) { showError(e); return false; }
    } }], { wide: true }).done;
}


// ---------------------------------------------------------------- postcode check (free: postcodes.io)

/**
 * Tidy a UK postcode, check it exists and fill in the town and county if they are empty.
 * postcodes.io uses open government data: it knows the council area and county, not the street
 * (street addresses are Royal Mail's, and need a paid service).
 */
export async function lookUpPostcode(value, f, info) {
    const pc = value.trim().toUpperCase().replace(/\s+/g, '');
    clear(info);
    if (!pc) return;
    if (/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(pc)) f.postcode.value = pc.slice(0, -3) + ' ' + pc.slice(-3);
    let j;
    try { j = await (await fetch('https://api.postcodes.io/postcodes/' + encodeURIComponent(pc))).json(); }
    catch { return; }     // offline or the service is down: leave it as typed
    if (j.status !== 200 || !j.result) {
        info.className = 'sub err';
        info.textContent = 'Postcode not found - please check it.';
        return;
    }
    const x = j.result;
    f.postcode.value = x.postcode;
    const filled = [];
    if (!f.town.value.trim() && x.admin_district) { f.town.value = x.admin_district; filled.push('town'); }
    if (!f.county.value.trim() && x.admin_county) { f.county.value = x.admin_county; filled.push('county'); }
    info.className = 'sub';
    info.textContent = '✓ ' + [x.admin_district, x.admin_county || x.country].filter(Boolean).join(', ') +
        (filled.length ? ` - ${filled.join(' and ')} filled in, please check` : '');
}
