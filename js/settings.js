// ============================================================================
//  Practice admin: Settings (details, kinds of reminder, wording, the text
//  phone) and Staff.
// ============================================================================
import * as api from './api.js';
import { S } from './state.js';
import { ACCOUNT_URL } from './config.js';
import { h, clear, toast, showError, modal, confirmBox, promptBox, niceTime, repeatText, UNIT, midType } from './ui.js';
import { normType, STARTER_SETS, APPT_DEFAULTS, LETTER_DEFAULTS } from './types.js';
import { drawQr } from './qr.js';
import { lettersDocument, envelopeTestDocument, printDocument, ENVELOPE } from './print.js';

// The standard wording - the same as _rm_default() in supabase/001_reminders.sql.
export const DEFAULTS = {
    emailSubject: 'Reminder from {practice}: your {type} is due',
    emailBody: 'Dear {first_name},\n\nThis is a reminder from {practice} that your {type}{for} is due on {due_date}.\n\nPlease call us on {practice_phone} to book an appointment.\n\nKind regards,\n{practice}',
    smsBody: 'Hi {first_name}, your {type}{for} at {practice} is due on {due_short}. Please call {practice_phone} to book.',
};
const PLACEHOLDERS = [
    ['{first_name}', 'Ann'], ['{last_name}', 'Smith'], ['{full_name}', 'Ann Smith'], ['{title}', 'Mrs'],
    ['{type}', 'the kind of reminder, e.g. check-up (small first letter)'], ['{Type}', 'the kind of reminder as typed, e.g. Check-up - for the start of a sentence'],
    ['{time}', 'the appointment time, e.g. 2:30pm (empty for "please book" reminders)'], ['{at_time}', '" at 2:30pm" (empty when there is no time)'],
    ['{for}', ' for Rex (only if "Who or what it\'s for" is filled in)'],
    ['{about}', 'just the "Who or what it\'s for" text, e.g. Rex'], ['{due_date}', 'Monday 14 June 2027'],
    ['{due_short}', '14/06/2027'], ['{practice}', 'the practice name'], ['{practice_phone}', 'the practice phone'],
    ['{practice_email}', 'the practice e-mail'],
];

/** Fill in the wording with an example client, as the database does. */
function sample(text, typeName, appt = false) {
    const s = S.practice.settings || {};
    const tn = typeName || ((S.types()[0] || {}).name || 'Check-up');
    const v = { '{first_name}': 'Ann', '{last_name}': 'Smith', '{full_name}': 'Ann Smith', '{title}': 'Mrs',
        '{type}': midType(tn), '{Type}': tn, '{time}': appt ? '2:30pm' : '', '{at_time}': appt ? ' at 2:30pm' : '',
        '{for}': '', '{about}': 'Rex', '{due_date}': 'Monday 14 June 2027', '{due_short}': '14/06/2027',
        '{practice}': s.displayName || S.practice.name, '{practice_phone}': s.phone || '', '{practice_email}': s.replyTo || '' };
    return text.replace(/\{[A-Za-z_]+\}/g, k => (k in v ? v[k] : k));
}

/** Suggested client categories (Settings > Client categories > Quick add). */
const CAT_IDEAS = ['NHS patient', 'Private patient', 'Plan member', 'Child', 'Exempt', 'Member', 'Customer'];

const smsParts = n => n <= 160 ? 1 : Math.ceil(n / 153);
const phList = () => PLACEHOLDERS.map(([k, d]) => h('span.ph', { title: d }, k));

/** "Every 6 months · 14 days before" for a kind of reminder. */
const kindSummary = k => (k.purpose === 'appointment' ? 'Booked appointment (with a time)' : 'Please book · ' + repeatText({ repeat_every: k.every, repeat_unit: k.unit }))
    + ` · sent ${k.daysBefore} day${k.daysBefore === 1 ? '' : 's'} before`;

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
    const address = h('textarea.input', { rows: 4, value: s.address || '', placeholder: '1 High Street\nAnytown\nAB1 2CD' });
    const logoBox = h('div.logobox');
    // letters: templates and where the address goes (saved with "Save settings")
    let letters = Array.isArray(s.letterTemplates) ? s.letterTemplates.filter(x => x && x.name) : [];
    const lettersBox = h('div');
    const envTop = inp(s.envelopeTop ?? ENVELOPE.top, { type: 'number', min: 20, max: 120, step: 1, class: 'tiny' });
    const envLeft = inp(s.envelopeLeft ?? ENVELOPE.left, { type: 'number', min: 5, max: 120, step: 1, class: 'tiny' });
    const days = inp(s.defaultDaysBefore ?? 14, { type: 'number', min: 0, max: 365, class: 'tiny' });
    const sendHour = h('select.input.short', Array.from({ length: 16 }, (_, i) => i + 6).map(hr =>
        h('option', { value: hr, selected: Number(s.sendHour ?? 9) === hr }, `${hr % 12 || 12}${hr < 12 ? 'am' : 'pm'}`)));
    const subj = inp(s.emailSubject || DEFAULTS.emailSubject);
    const body = h('textarea.input', { rows: 9, value: s.emailBody || DEFAULTS.emailBody });
    const sms = h('textarea.input', { rows: 3, value: s.smsBody || DEFAULTS.smsBody });
    const prevMail = h('div.preview'), prevSms = h('div.preview'), smsLen = h('span.sub');

    // kinds of reminder, edited here and saved with "Save settings"
    let kinds = S.types();
    const kindsBox = h('div');
    const unsaved = h('span.state.due', { hidden: true }, 'Not saved yet');
    const changed = () => { unsaved.hidden = false; };

    const preview = () => {
        clear(prevMail, h('b', sample(subj.value)), h('pre.msgbody', sample(body.value)));
        const t = sample(sms.value);
        clear(prevSms, h('pre.msgbody', t));
        smsLen.textContent = `About ${t.length} characters - ${smsParts(t.length)} text${smsParts(t.length) === 1 ? '' : 's'} per reminder (names and dates vary).`;
    };
    for (const el of [subj, body, sms, displayName, phone]) el.addEventListener('input', preview);
    for (const el of [name, displayName, phone, replyTo, tz, days, sendHour, subj, body, sms, address, envTop, envLeft]) el.addEventListener('input', changed);

    const smsBox = h('div');
    const catBox = h('div');
    clear(box,
        h('div.screen-head', h('h1', 'Settings'), h('div.actions', unsaved, h('button.btn.primary', { onclick: save }, 'Save settings'))),
        h('div.panel', h('h2', 'Practice details'),
            h('div.form',
                h('label.field', h('span.lbl', 'Practice name'), name),
                h('label.field', h('span.lbl', 'Name used in messages (if different)'), displayName),
                h('label.field', h('span.lbl', 'Phone number clients should call'), phone),
                h('label.field', h('span.lbl', 'E-mail address for replies'), replyTo),
                h('label.field', h('span.lbl', 'Time zone'), tz),
                h('label.field', h('span.lbl', 'Practice address (shown on letters)'), address),
                h('div.field.wide', h('span.lbl', 'Logo'), logoBox))),
        h('div.panel',
            h('div.sectionhead.flush', h('h2', 'Kinds of reminder'),
                h('div.inline', h('button.btn.small', { onclick: starterDialog }, 'Start from a ready-made set'),
                    h('button.btn.small.primary', { onclick: () => kindDialog(null) }, '+ Add a kind'))),
            h('p.help', 'Each kind has its own repeat and notice period, and can have its own wording. ',
                'Choosing a kind when adding a reminder fills these in (they can still be changed for one client).'),
            kindsBox,
            h('div.form',
                h('label.field', h('span.lbl', 'For anything else, send the reminder'), h('div.inline', days, ' days before it is due')),
                h('label.field', h('span.lbl', 'Send automatic reminders from'), h('div.inline', sendHour, ' each day')))),
        h('div.panel',
            h('div.sectionhead.flush', h('h2', 'Client categories'),
                h('button.btn.small.primary', { onclick: () => catDialog(null) }, '+ Add a category')),
            h('p.help', 'Put each client in a category, e.g. NHS patient or Private patient, then pick it on the client\'s page ',
                'and filter the client list by it. Changes here are saved straight away.'),
            catBox),
        h('div.panel',
            h('div.sectionhead.flush', h('h2', 'Letters'),
                h('div.inline', letters.length ? null : h('button.btn.small', { onclick: addStandardLetters }, 'Add the standard letters'),
                    h('button.btn.small.primary', { onclick: () => letterDialog(null) }, '+ Add a letter template'))),
            h('p.help', 'Clients whose reminders go by letter get one of these, printed from the Outbox (Letters to print) ',
                'for a window envelope. Each kind of reminder can choose its letter; otherwise the first one here is used.'),
            lettersBox,
            h('div.form',
                h('label.field', h('span.lbl', 'Address position (for your window envelopes)'),
                    h('div.inline', envTop, ' mm from the top, ', envLeft, ' mm from the left')),
                h('div.field', h('span.lbl', '\u00a0'), h('button.btn', { onclick: testEnvelope }, 'Print a test page')))),
        h('div.panel', h('h2', 'Standard wording'),
            h('p.help', 'Used for every "please book" kind of reminder that has no wording of its own. ',
                '(Booked appointments without their own wording use built-in appointment wording - change it on the kind.) ',
                'These words are filled in for each client: ',
                phList(), ' (point at one to see what it becomes).'),
            h('div.two',
                h('div', h('label.lbl', 'E-mail subject'), subj, h('label.lbl', 'E-mail'), body,
                    h('button.btn.small', { onclick: () => { subj.value = DEFAULTS.emailSubject; body.value = DEFAULTS.emailBody; preview(); changed(); } }, 'Use the built-in wording')),
                h('div', h('label.lbl', 'Example'), prevMail)),
            h('div.two',
                h('div', h('label.lbl', 'Text message'), sms, smsLen,
                    h('div', h('button.btn.small', { onclick: () => { sms.value = DEFAULTS.smsBody; preview(); changed(); } }, 'Use the built-in wording'))),
                h('div', h('label.lbl', 'Example'), prevSms))),
        h('div.panel', h('h2', 'Texts'), smsBox),
        h('div.panel', h('h2', 'Send a test'), testBox()));
    preview();
    drawKinds();
    drawCats();
    drawLogo();
    drawLetters();
    drawSms();

    function drawKinds() {
        clear(kindsBox, kinds.length ? h('table.grid',
            kinds.map((k, i) => h('tr',
                h('td', h('b', k.name)),
                h('td', kindSummary(k)),
                h('td', k.emailSubject || k.emailBody || k.smsBody ? h('span.state.sent', 'Own wording')
                    : h('span.sub', k.purpose === 'appointment' ? 'Appointment wording' : 'Standard wording')),
                h('td.right',
                    h('button.btn.small', { title: 'Move up', disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
                    h('button.btn.small', { title: 'Move down', disabled: i === kinds.length - 1, onclick: () => move(i, 1) }, '↓'),
                    h('button.btn.small', { onclick: () => kindDialog(i) }, 'Change'),
                    h('button.btn.small.danger', { onclick: () => remove(i) }, 'Delete')))))
            : h('p.empty', 'No kinds yet - add some, or start from a ready-made set.'));
    }
    function move(i, d) { [kinds[i], kinds[i + d]] = [kinds[i + d], kinds[i]]; drawKinds(); changed(); }
    async function remove(i) {
        if (!await confirmBox(`Delete "${kinds[i].name}"? Reminders already set up keep their dates, but will use the standard wording.`, 'Delete', 'Cancel', true)) return;
        kinds.splice(i, 1); drawKinds(); changed();
    }

    /** Add (i = null) or change a kind of reminder. */
    async function kindDialog(i) {
        const k = i === null ? normType({ name: '', every: 6, unit: 'month' }, Number(days.value) || 14) : kinds[i];
        const kName = h('input.input', { value: k.name, placeholder: 'e.g. Check-up', autofocus: true });
        const purpose = h('select.input', h('option', { value: 'recall' }, 'Ask them to book (e.g. a check-up is due)'),
            h('option', { value: 'appointment' }, 'Remind them of a booked appointment (date and time)'));
        purpose.value = k.purpose;
        const letterSel = h('select.input', h('option', { value: '' }, letters.length ? `The first template (${letters[0].name})` : 'The built-in letter'),
            letters.map(l => h('option', { value: l.name }, l.name)),
            k.letterTemplate && !letters.some(l => l.name === k.letterTemplate) ? h('option', { value: k.letterTemplate }, k.letterTemplate + ' (missing)') : null);
        letterSel.value = k.letterTemplate || '';
        const repeatField = h('label.field.wide');
        const repeats = h('select.input.short', h('option', { value: '' }, 'Just once'), h('option', { value: 'yes' }, 'Repeats every'));
        repeats.value = k.every ? 'yes' : '';
        const every = h('input.input.tiny', { type: 'number', min: 1, max: 120, value: k.every || 6 });
        const unit = h('select.input.short', Object.entries(UNIT).map(([u, [, pl]]) => h('option', { value: u, selected: (k.unit || 'month') === u }, pl)));
        const repeatRow = h('span.inline', every, unit);
        repeatField.append(h('span.lbl', 'Repeats'), h('div.inline', repeats, repeatRow));
        const before = h('input.input.tiny', { type: 'number', min: 0, max: 365, value: k.daysBefore });
        const kSubj = h('input.input', { value: k.emailSubject, placeholder: 'empty = standard wording' });
        const kBody = h('textarea.input', { rows: 6, value: k.emailBody, placeholder: 'empty = standard wording' });
        const kSms = h('textarea.input', { rows: 3, value: k.smsBody, placeholder: 'empty = standard wording' });
        const prev = h('div.preview');
        const draw = () => {
            const appt = purpose.value === 'appointment';
            repeatField.hidden = appt;
            repeatRow.hidden = repeats.value !== 'yes';
            const nm = kName.value.trim() || (appt ? 'Appointment' : 'Check-up');
            const std = appt ? APPT_DEFAULTS : { emailSubject: subj.value, emailBody: body.value, smsBody: sms.value };
            for (const el of [kSubj, kBody, kSms])
                el.placeholder = 'empty = ' + (appt ? 'appointment' : 'standard') + ' wording';
            clear(prev, h('b', sample(kSubj.value || std.emailSubject, nm, appt)), h('pre.msgbody', sample(kBody.value || std.emailBody, nm, appt)),
                h('hr'), h('pre.msgbody', sample(kSms.value || std.smsBody, nm, appt)));
        };
        for (const el of [kName, purpose, repeats, kSubj, kBody, kSms]) el.addEventListener('input', draw);
        draw();
        const ok = await modal(i === null ? 'New kind of reminder' : 'Kind of reminder: ' + k.name, [
            h('div.form',
                h('label.field', h('span.lbl', 'Name'), kName),
                h('label.field.wide', h('span.lbl', 'What it is for'), purpose),
                repeatField,
                h('label.field.wide', h('span.lbl', 'Send the reminder'), h('div.inline', before, ' days before it is due')),
                h('label.field', h('span.lbl', 'Letter (for clients who get letters)'), letterSel)),
            h('h3.minor', 'Own wording (optional)'),
            h('p.help', 'Leave these empty to use the standard wording (or, for booked appointments, the appointment wording). Words you can use: ', phList()),
            h('div.two',
                h('div', h('label.lbl', 'E-mail subject'), kSubj, h('label.lbl', 'E-mail'), kBody, h('label.lbl', 'Text message'), kSms),
                h('div', h('label.lbl', 'Example'), prev)),
        ], [{ text: 'Cancel', value: false }, { text: i === null ? 'Add' : 'OK', kind: 'primary', onClick: () => {
            const nm = kName.value.trim();
            if (!nm) { toast('Please give it a name.', 'error'); return false; }
            if (kinds.some((x, j) => j !== i && x.name.toLowerCase() === nm.toLowerCase())) { toast('There is already a kind with that name.', 'error'); return false; }
            return true;
        } }], { wide: true }).done;
        if (!ok) return;
        const appt = purpose.value === 'appointment';
        const nk = normType({ name: kName.value.trim(), purpose: purpose.value,
            every: !appt && repeats.value ? every.value : null, unit: !appt && repeats.value ? unit.value : null,
            daysBefore: before.value, emailSubject: kSubj.value.trim(), emailBody: kBody.value.trim(), smsBody: kSms.value.trim(),
            letterTemplate: letterSel.value });
        if (i === null) kinds.push(nk); else kinds[i] = nk;
        drawKinds(); changed();
    }

    // ---------------------------------------------------------------- client categories (saved straight away)
    function drawCats() {
        const cats = S.categories();
        const ideas = CAT_IDEAS.filter(x => !cats.some(c => c.toLowerCase() === x.toLowerCase()));
        clear(catBox,
            cats.length ? h('table.grid', cats.map((c, i) => h('tr',
                h('td', h('b', c)),
                h('td.right',
                    h('button.btn.small', { title: 'Move up', disabled: i === 0, onclick: () => saveCats(swap(cats, i, -1)) }, '↑'),
                    h('button.btn.small', { title: 'Move down', disabled: i === cats.length - 1, onclick: () => saveCats(swap(cats, i, 1)) }, '↓'),
                    h('button.btn.small', { onclick: () => catDialog(i) }, 'Rename'),
                    h('button.btn.small.danger', { onclick: () => deleteCat(i) }, 'Delete')))))
                : h('p.empty', 'No categories yet.'),
            ideas.length ? h('div.inline.ideas', h('span.sub', 'Quick add:'),
                ideas.map(x => h('button.chip', { type: 'button', onclick: () => saveCats([...cats, x]) }, '+ ' + x))) : null);
    }
    const swap = (list, i, d) => { const l = [...list]; [l[i], l[i + d]] = [l[i + d], l[i]]; return l; };

    /** Save the list of categories (only that part of the settings). */
    async function saveCats(list) {
        const settings = { ...(S.practice.settings || {}), clientCategories: list };
        try {
            await api.updatePractice(S.practice.id, { settings });
            S.practice.settings = settings;
            s.clientCategories = list;
            drawCats();
            return true;
        } catch (e) { showError(e); return false; }
    }

    /** Add (i = null) or rename a category. Renaming also changes it on every client. */
    async function catDialog(i) {
        const cats = S.categories();
        const old = i === null ? '' : cats[i];
        const n = await promptBox(i === null ? 'New client category' : 'Rename category', 'Category name', old, { placeholder: 'e.g. Private patient' });
        if (n === null) return;
        const name = n.trim();
        if (!name || name === old) return;
        if (cats.some((c, j) => j !== i && c.toLowerCase() === name.toLowerCase())) { toast('There is already a category with that name.', 'error'); return; }
        if (i === null) { if (await saveCats([...cats, name])) toast('Category added.', 'ok'); return; }
        try {
            const moved = await api.renameCategory(S.practice.id, old, name);
            const list = [...cats]; list[i] = name;
            if (await saveCats(list)) toast(`Renamed${moved ? ` - ${moved} client${moved === 1 ? '' : 's'} updated` : ''}.`, 'ok');
        } catch (e) { showError(e); }
    }

    async function deleteCat(i) {
        const cats = S.categories();
        if (!await confirmBox(`Delete the category "${cats[i]}"? Clients in it keep their details but will have no category.`, 'Delete', 'Cancel', true)) return;
        try {
            const cleared = await api.renameCategory(S.practice.id, cats[i], '');
            if (await saveCats(cats.filter((_, j) => j !== i))) toast(`Deleted${cleared ? ` - ${cleared} client${cleared === 1 ? '' : 's'} now have no category` : ''}.`, 'ok');
        } catch (e) { showError(e); }
    }

    // ---------------------------------------------------------------- logo (saved straight away)
    function drawLogo() {
        const url = (S.practice.settings || {}).logoUrl;
        const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true, onchange: () => upload(file.files[0]) });
        const onEmail = h('input', { type: 'checkbox', checked: (S.practice.settings || {}).emailLogo === true,
            onchange: () => saveSettingsPart({ emailLogo: onEmail.checked }).then(ok => ok && toast(onEmail.checked ? 'The logo will show at the top of e-mails.' : 'E-mails will go without the logo.', 'ok')) });
        clear(logoBox,
            url ? h('img.logoprev', { src: url, alt: 'Logo' }) : h('p.sub', 'No logo yet. A PNG or JPG up to 1 MB; a wide logo with a plain or see-through background looks best.'),
            h('div.inline',
                file,
                h('button.btn.small', { onclick: () => file.click() }, url ? 'Change the logo' : 'Upload a logo'),
                url ? h('button.btn.small.danger', { onclick: removeLogo }, 'Remove') : null,
                url ? h('label.check', onEmail, ' Show it at the top of e-mails') : null),
            url ? h('p.sub', 'It also shows in this app\'s top bar, and on letters whose template has "Show the logo" ticked.') : null);
    }
    async function upload(f) {
        if (!f) return;
        const old = (S.practice.settings || {}).logoUrl;
        try {
            toast('Uploading...');
            const url = await api.uploadLogo(S.practice.id, f);
            if (await saveSettingsPart({ logoUrl: url })) { if (old) api.removeLogoFile(old); toast('Logo saved.', 'ok'); }
        } catch (e) { showError(e); }
    }
    async function removeLogo() {
        const old = (S.practice.settings || {}).logoUrl;
        if (!await confirmBox('Remove the logo from the app, e-mails and letters?', 'Remove', 'Cancel', true)) return;
        if (await saveSettingsPart({ logoUrl: '', emailLogo: false })) { api.removeLogoFile(old); toast('Logo removed.', 'ok'); }
    }
    /** Save some settings at once (the logo), keeping the rest as last saved. */
    async function saveSettingsPart(patch) {
        const settings = { ...(S.practice.settings || {}), ...patch };
        try {
            await api.updatePractice(S.practice.id, { settings });
            S.practice.settings = settings;
            Object.assign(s, patch);
            S.showLogo();
            drawLogo();
            return true;
        } catch (e) { showError(e); return false; }
    }

    // ---------------------------------------------------------------- letter templates (saved with "Save settings")
    function drawLetters() {
        clear(lettersBox, letters.length ? h('table.grid', letters.map((l, i) => h('tr',
            h('td', h('b', l.name), i === 0 ? h('span.sub', ' - used unless a kind of reminder picks another') : null),
            h('td', l.showLogo === false ? h('span.sub', 'No logo') : h('span.sub', 'With logo')),
            h('td.right',
                h('button.btn.small', { title: 'Move up', disabled: i === 0, onclick: () => { [letters[i - 1], letters[i]] = [letters[i], letters[i - 1]]; drawLetters(); changed(); } }, '↑'),
                h('button.btn.small', { title: 'Move down', disabled: i === letters.length - 1, onclick: () => { [letters[i + 1], letters[i]] = [letters[i], letters[i + 1]]; drawLetters(); changed(); } }, '↓'),
                h('button.btn.small', { onclick: () => printSample(l) }, 'Print a sample'),
                h('button.btn.small', { onclick: () => letterDialog(i) }, 'Change'),
                h('button.btn.small.danger', { onclick: async () => {
                    if (!await confirmBox(`Delete the letter "${l.name}"? Kinds of reminder that use it will use the first template instead.`, 'Delete', 'Cancel', true)) return;
                    letters.splice(i, 1); drawLetters(); changed();
                } }, 'Delete')))))
            : h('p.empty', 'No letter templates yet - letters use the built-in wording. Add the standard letters to change it.'));
    }
    function addStandardLetters() {
        letters = letters.concat(LETTER_DEFAULTS.filter(d => !letters.some(l => l.name.toLowerCase() === d.name.toLowerCase())).map(l => ({ ...l })));
        drawLetters(); changed();
        toast('Standard letters added - press Save settings to keep them.', 'ok');
    }
    /** The practice as it will be once saved (for previews and test prints). */
    const draftPractice = () => ({ name: name.value.trim() || S.practice.name, settings: { ...(S.practice.settings || {}), displayName: displayName.value.trim(),
        phone: phone.value.trim(), replyTo: replyTo.value.trim(), address: address.value.trim(),
        envelopeTop: Number(envTop.value) || ENVELOPE.top, envelopeLeft: Number(envLeft.value) || ENVELOPE.left } });
    const sampleLetter = (l, appt = false) => ({ address: 'Mrs Ann Smith\n1 High Street\nAnytown\nAB1 2CD',
        body: sample(l.body, appt ? 'Appointment' : ((S.types()[0] || {}).name || 'Check-up'), appt), showLogo: l.showLogo !== false });
    function testEnvelope() { printDocument(envelopeTestDocument(draftPractice())); }
    function printSample(l) { printDocument(lettersDocument(draftPractice(), [sampleLetter(l, /appointment/i.test(l.name))])); }

    async function letterDialog(i) {
        const l = i === null ? { name: '', body: LETTER_DEFAULTS[0].body, showLogo: true } : letters[i];
        const lName = h('input.input', { value: l.name, placeholder: 'e.g. Recall letter', autofocus: true });
        const lLogo = h('input', { type: 'checkbox', checked: l.showLogo !== false });
        const lBody = h('textarea.input', { rows: 14, value: l.body });
        const appt = h('input', { type: 'checkbox', checked: /appointment/i.test(l.name) });
        const frame = h('iframe.letterprev', { title: 'Letter preview' });
        const draw = () => { frame.srcdoc = lettersDocument(draftPractice(), [sampleLetter({ body: lBody.value, showLogo: lLogo.checked }, appt.checked)]); };
        for (const el of [lBody, lLogo, appt]) el.addEventListener('input', draw);
        draw();
        const ok = await modal(i === null ? 'New letter template' : 'Letter template: ' + l.name, [
            h('div.two',
                h('div',
                    h('label.lbl', 'Name'), lName,
                    h('label.check', lLogo, ' Show the logo (top left)'),
                    h('label.lbl', 'The letter (the date, the patient\'s address and your practice details are added for you)'), lBody,
                    h('p.help', 'Words you can use: ', phList())),
                h('div',
                    h('label.lbl', 'Preview'), h('div.letterwrap', frame),
                    h('label.check', appt, ' Preview as an appointment (with a time)'))),
        ], [{ text: 'Cancel', value: false }, { text: i === null ? 'Add' : 'OK', kind: 'primary', onClick: () => {
            const nm = lName.value.trim();
            if (!nm) { toast('Please give it a name.', 'error'); return false; }
            if (letters.some((x, j) => j !== i && x.name.toLowerCase() === nm.toLowerCase())) { toast('There is already a letter with that name.', 'error'); return false; }
            if (!lBody.value.trim()) { toast('Please write the letter.', 'error'); return false; }
            return true;
        } }], { wide: true }).done;
        if (!ok) return;
        const nl = { name: lName.value.trim(), body: lBody.value.replace(/\s+$/, ''), showLogo: lLogo.checked };
        // kinds of reminder that used the old name follow the rename
        if (i !== null && l.name !== nl.name) kinds = kinds.map(k => k.letterTemplate === l.name ? { ...k, letterTemplate: nl.name } : k);
        if (i === null) letters.push(nl); else letters[i] = nl;
        drawLetters(); drawKinds(); changed();
    }

    /** Load a ready-made set for a kind of organisation. */
    async function starterDialog() {
        const pick = h('select.input', Object.entries(STARTER_SETS).map(([key, set]) => h('option', { value: key }, set.label)));
        const how = h('select.input', h('option', { value: 'replace' }, 'Replace my kinds of reminder with these'),
            h('option', { value: 'add' }, 'Add these to my kinds of reminder (skip any I already have)'));
        const useWording = h('input', { type: 'checkbox', checked: true });
        const list = h('div.preview');
        const draw = () => { const set = STARTER_SETS[pick.value]; clear(list, set.types.map(k => h('div', h('b', k.name), ' · ', h('span.sub', kindSummary(normType(k)))))); };
        pick.onchange = draw; draw();
        const ok = await modal('Start from a ready-made set', [
            h('label.lbl', 'Kind of organisation'), pick, list,
            h('label.lbl', 'What to do'), how,
            h('label.check', useWording, ' Also use this set\'s standard wording'),
            h('p.help', 'Nothing is saved until you press Save settings, and everything can be changed afterwards.'),
        ], [{ text: 'Cancel', value: false }, { text: 'Use this set', kind: 'primary', value: true }], { wide: true }).done;
        if (!ok) return;
        const set = STARTER_SETS[pick.value];
        const fresh = set.types.map(k => normType(k));
        if (how.value === 'replace') kinds = fresh;
        else kinds = kinds.concat(fresh.filter(k => !kinds.some(x => x.name.toLowerCase() === k.name.toLowerCase())));
        if (useWording.checked) { subj.value = set.standard.emailSubject; body.value = set.standard.emailBody; sms.value = set.standard.smsBody; preview(); }
        if (!letters.length) { letters = LETTER_DEFAULTS.map(l => ({ ...l })); drawLetters(); }
        drawKinds(); changed();
        toast(`${set.label} set loaded - press Save settings to keep it.`, 'ok');
    }

    async function save() {
        const settings = {
            ...s, displayName: displayName.value.trim(), phone: phone.value.trim(), replyTo: replyTo.value.trim(), timeZone: tz.value,
            reminderTypes: kinds,
            defaultDaysBefore: Math.max(0, Math.min(365, Number(days.value) || 0)),
            sendHour: Number(sendHour.value),
            address: address.value.trim(),
            letterTemplates: letters,
            envelopeTop: Math.max(20, Math.min(120, Number(envTop.value) || ENVELOPE.top)),
            envelopeLeft: Math.max(5, Math.min(120, Number(envLeft.value) || ENVELOPE.left)),
            emailSubject: subj.value.trim() === DEFAULTS.emailSubject ? '' : subj.value.trim(),
            emailBody: body.value.trim() === DEFAULTS.emailBody ? '' : body.value.trim(),
            smsBody: sms.value.trim() === DEFAULTS.smsBody ? '' : sms.value.trim(),
        };
        if (!name.value.trim()) { toast('Please enter the practice name.', 'error'); return; }
        if (settings.replyTo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(settings.replyTo)) { toast('The reply e-mail address doesn\'t look right.', 'error'); return; }
        try {
            await api.updatePractice(S.practice.id, { name: name.value.trim(), settings });
            S.practice = { ...S.practice, name: name.value.trim(), settings };
            Object.assign(s, settings);
            document.querySelector('.topbar .title').firstChild.textContent = S.practice.name;
            unsaved.hidden = true;
            toast('Settings saved.', 'ok');
        } catch (e) { showError(e); }
    }

    /** Texts: the plan, this month's use, sent by EyeDeation or the practice's own phone. */
    async function drawSms() {
        let u = S.usage;
        try { u = S.usage = await api.usage(S.practice.id); } catch { /* keep the last */ }
        const allowance = u ? u.texts : 0;
        const service = u && u.texts_via === 'service';
        const choose = async via => {
            if (await saveSettingsPart({ textsVia: via })) {
                toast(via === 'service' ? 'Texts will be sent for you by EyeDeation.' : 'Texts will go from your own Android phone.', 'ok');
                drawSms();
            }
        };
        const radio = (via, ...label) => h('label.check.choice',
            h('input', { type: 'radio', name: 'textsVia', checked: (u && u.texts_via) === via, onchange: () => choose(via) }), h('span', label));
        clear(smsBox,
            u ? h('p', 'Your plan: ', h('b', u.plan || '(not set)'), ` · this month: ${u.emails_used} of ${u.emails} e-mails`,
                allowance ? `, ${u.texts_used} of ${allowance} texts sent for you` : '',
                u.phone_texts ? `, ${u.phone_texts} texts from your phone` : '') : null,
            u && (u.held_emails || u.held_texts) ? h('p.help.warn', `${u.held_emails + u.held_texts} message(s) are over this month's allowance and will go on ${u.next_month}. `,
                h('a', { href: ACCOUNT_URL, target: '_blank', rel: 'noopener' }, 'A bigger plan'), ' sends more each month.') : null,
            allowance > 0
                ? h('div.choices',
                    radio('service', h('b', 'Send them for us'), ` - up to ${allowance} texts a month are included, no phone needed. `,
                        `Over that, texts wait until ${u.next_month}.`),
                    radio('phone', h('b', 'From our own Android phone'), ' - unlimited, from the phone\'s SIM card. The phone needs the free Reminders SMS app.'))
                : h('p.help', 'Your plan sends texts from your own Android phone (unlimited). Tier 2 and Tier 3 include texts sent for you, with no phone needed: ',
                    h('a', { href: ACCOUNT_URL, target: '_blank', rel: 'noopener' }, 'change the plan'), ' or ask EyeDeation.'),
            service ? senderBox(u) : phoneBox());
    }

    /** The name texts come from, when EyeDeation sends them. */
    function senderBox(u) {
        const inp = h('input.input.short', { value: (S.practice.settings || {}).smsSender || u.sender, maxLength: 11, placeholder: 'e.g. SmithDental', style: { maxWidth: '220px' } });
        const save = async () => {
            const v = inp.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 11);
            if (v.length < 3 || !/[A-Za-z]/.test(v)) { toast('Use 3 to 11 letters or numbers (no spaces), with at least one letter.', 'error'); return; }
            inp.value = v;
            if (await saveSettingsPart({ smsSender: v })) { toast('Saved - texts will come from ' + v + '.', 'ok'); drawSms(); }
        };
        return h('div',
            h('label.lbl', 'Texts come from'),
            h('div.row', inp, h('button.btn', { onclick: save }, 'Save')),
            h('p.help', 'Up to 11 letters or numbers, no spaces. Clients can\'t reply to a name, so the message should give your phone number ',
                '(the standard wording does).'));
    }

    /** The practice's own Android phone. */
    function phoneBox() {
        const p = S.practice;
        const seen = p.sms_seen_at;
        const live = seen && (Date.now() - new Date(seen)) < 30 * 60000;
        return h('div',
            h('p.help', 'Texts are sent from an ordinary Android phone with a SIM card, kept at the practice and plugged in. ',
                'Clients see the phone\'s own number, and texts cost whatever that SIM\'s plan charges (many plans include unlimited texts). ',
                'The phone needs the free "Reminders SMS" app: the set-up link below has it, with step-by-step instructions.'),
            p.sms_key_hash
                ? h('p', live ? h('span.state.sent', 'Connected') : h('span.state.bad', 'Not connected'), ' ',
                    seen ? `Last checked in ${niceTime(seen)}` : 'The phone has not checked in yet.', p.sms_info ? ` · ${p.sms_info}` : '')
                : h('p', h('span.state.later', 'No phone set up yet')),
            h('div.row',
                h('button.btn' + (p.sms_key_hash ? '' : '.primary'), { onclick: setUpPhone },
                    p.sms_key_hash ? 'Set up a different phone' : 'Set up the text phone')));
    }

    /** Send the set-up link by e-mail through the practice's own e-mail sending (no e-mail program needed). */
    async function emailLink(code, link) {
        const s = S.practice.settings || {};
        const to = await promptBox('E-mail the set-up link', 'Send it to (someone who can open it on the Android phone):',
            s.replyTo || S.user.email, { type: 'email', ok: 'Send', placeholder: 'e-mail address' });
        if (!to || !to.trim()) return;
        try {
            await api.sendPhoneLink(S.practice.id, to.trim(), code, link);
            const r = await api.sendEmailsNow(S.practice.id);
            if (r && r.configured === false) { toast('Queued - but e-mail sending isn\'t set up yet. It is in the Outbox.', 'error'); return; }
            toast(`Set-up link e-mailed to ${to.trim()}.`, 'ok');
        } catch (e) { showError(e); }
    }

    /** Make a connection code and show the link to send to whoever has the phone. */
    async function setUpPhone() {
        let code;
        try { code = await api.newSmsCode(S.practice.id); } catch (e) { showError(e); return; }
        const link = new URL('phone.html?c=' + code.replace('-', ''), location.href).href;
        const until = new Date(Date.now() + 7 * 86400000).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
        const qr = h('div.qr');
        drawQr(qr, link);
        const isAndroid = /Android/i.test(navigator.userAgent);
        modal('Set up the text phone', [
            h('p', 'Send this link to whoever has the Android phone that will send the texts. On the phone, they open it, ',
                'download the app and connect it. ', h('b', 'Nobody needs to sign in on the phone.')),
            h('div.phonelink', qr, h('div',
                h('p.sub', 'Set-up link (or scan the code with the phone\'s camera):'),
                h('pre.key', link),
                h('p.sub', 'Connection code, if the app asks:'),
                h('div.paircode', code))),
            h('p.help', `The link works once and runs out on ${until}. `,
                S.practice.sms_key_hash ? 'The phone connected now keeps sending texts until the new one is connected.' : ''),
        ], [
            { text: 'Copy the link', onClick: () => { navigator.clipboard.writeText(link).then(() => toast('Link copied.', 'ok')); return false; } },
            { text: 'E-mail it', onClick: () => { emailLink(code, link); return false; } },
            isAndroid ? { text: 'Use THIS phone', onClick: () => { location.href = link; return false; } } : null,
            { text: 'Done', kind: 'primary', value: true },
        ].filter(Boolean));
    }

    function testBox() {
        const ch = h('select.input.short', h('option', { value: 'email' }, 'E-mail'), h('option', { value: 'sms' }, 'Text'));
        const to = h('input.input', { placeholder: 'your e-mail address or mobile number', value: S.user.email });
        ch.onchange = () => { to.value = ch.value === 'email' ? S.user.email : ''; to.placeholder = ch.value === 'email' ? 'e-mail address' : 'mobile number'; };
        return h('div.row', ch, to, h('button.btn', { onclick: async () => {
            try {
                await api.sendTest(S.practice.id, ch.value, to.value);
                const service = S.usage && S.usage.texts_via === 'service';
                if (ch.value === 'email' || service) {
                    const r = await api.sendEmailsNow(S.practice.id);
                    if (ch.value === 'email' && r && r.configured === false) { toast('Queued - but e-mail sending isn\'t set up yet (see the README). It is in the Outbox.', 'error'); return; }
                    if (ch.value === 'sms' && r && r.texts && r.texts.configured === false) { toast('Queued - but text sending isn\'t set up yet (the SMS Works key). It is in the Outbox.', 'error'); return; }
                }
                toast(ch.value === 'email' ? 'Test e-mail sent - see the Outbox.'
                    : service ? 'Test text sent - see the Outbox.' : 'Test text queued - the phone will send it within a minute.', 'ok');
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
