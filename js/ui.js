// ============================================================================
//  Small UI helpers (the same as Virtual Waiter's): element builder, toasts,
//  modal dialogs, dates.
// ============================================================================

/** h('div.class#id', {attrs/props/on...}, ...children) */
export function h(tag, props, ...children) {
    const m = tag.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i);
    const el = document.createElement((m && m[1]) || 'div');
    if (m && m[2]) {
        for (const part of m[2].match(/[.#][\w-]+/g)) {
            if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
        }
    }
    if (props !== null && props !== undefined && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) {
        children.unshift(props); props = null;
    }
    for (const [k, v] of Object.entries(props || {})) {
        if (v === undefined || v === null || v === false) continue;
        if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'class') el.className += ' ' + v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k in el && k !== 'list' && k !== 'type') el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
    }
    append(el, children);
    return el;
}

function append(el, children) {
    for (const c of children.flat(Infinity)) {
        if (c === null || c === undefined || c === false) continue;
        el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
}

export function clear(el, ...children) { el.replaceChildren(); append(el, children); return el; }

// ---------------------------------------------------------------- storage (per device)

export const store = {
    get(k, def = null) { try { const v = localStorage.getItem('rm.' + k); return v === null ? def : JSON.parse(v); } catch { return def; } },
    set(k, v) { try { localStorage.setItem('rm.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

// ---------------------------------------------------------------- toast

let toastTimer;
export function toast(msg, kind = '') {
    let t = document.getElementById('toast');
    if (!t) { t = h('div#toast'); document.body.append(t); }
    t.className = 'show ' + kind;
    t.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = ''), kind === 'error' ? 6000 : 3500);
}

export function showError(e) {
    console.error(e);
    let msg = (e && (e.message || e.error_description)) || String(e);
    if (/row-level security|permission denied/i.test(msg)) msg = 'You are not allowed to do that (or the licence is not active).';
    toast(msg, 'error');
}

// ---------------------------------------------------------------- modal dialogs

/**
 * Open a modal. body: Node or array. buttons: [{text, kind, value, onClick}]
 * Returns {el, close(value), done: Promise}
 */
export function modal(title, body, buttons = [{ text: 'Close', value: null }], opts = {}) {
    let resolve;
    const done = new Promise(r => (resolve = r));
    const bar = h('div.modal-buttons');
    const box = h('div.modal' + (opts.wide ? '.wide' : ''),
        h('div.modal-title', h('span', title), h('button.x', { onclick: () => close(null), 'aria-label': 'Close' }, '×')),
        h('div.modal-body', body),
        buttons.length ? bar : null);
    const back = h('div.modal-back', box);
    const close = v => { back.remove(); resolve(v); };
    for (const b of buttons) {
        bar.append(h('button.btn' + (b.kind ? '.' + b.kind : ''), {
            onclick: async () => {
                if (b.onClick) { const r = await b.onClick(); if (r === false) return; close(r === undefined ? b.value : r); }
                else close(b.value);
            },
        }, b.text));
    }
    document.body.append(back);
    const f = box.querySelector('[autofocus]');
    if (f) setTimeout(() => f.focus(), 30);
    return { el: box, close, done };
}

export function confirmBox(message, yes = 'OK', no = 'Cancel', danger = false) {
    return modal('Please confirm', h('p.msg', message),
        [{ text: no, value: false }, { text: yes, value: true, kind: danger ? 'danger' : 'primary' }]).done
        .then(v => v === true);
}

export function alertBox(message, title = 'MyRemindersEZ') {
    return modal(title, h('p.msg', message), [{ text: 'OK', kind: 'primary', value: true }]).done;
}

/** Ask for a line of text. Returns string or null. */
export function promptBox(title, label, value = '', opts = {}) {
    const input = h('input.input', { value, autofocus: true, type: opts.type || 'text', placeholder: opts.placeholder || '' });
    const m = modal(title, [label ? h('label.lbl', label) : null, input],
        [{ text: 'Cancel', value: null }, { text: opts.ok || 'OK', kind: 'primary', onClick: () => input.value }]);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') m.close(input.value); });
    return m.done;
}

// ---------------------------------------------------------------- dates

/** YYYY-MM-DD for "now" in the given IANA time zone */
export function todayIn(tz) {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Europe/London' }).format(new Date()); }
    catch { return new Date().toISOString().slice(0, 10); }
}

export function addDays(iso, n) {
    const d = new Date(iso + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}

/** Add months / years the way the database does (31 Jan + 1 month = 28/29 Feb). */
export function addPeriod(iso, n, unit) {
    if (unit === 'day') return addDays(iso, n);
    if (unit === 'week') return addDays(iso, 7 * n);
    const d = new Date(iso + 'T12:00:00Z');
    const months = unit === 'year' ? 12 * n : n;
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + months);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
    return d.toISOString().slice(0, 10);
}

export const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000);

export function niceDate(iso, withDay = true) {
    if (!iso) return '';
    const d = new Date(iso.slice(0, 10) + 'T12:00:00Z');
    return d.toLocaleDateString('en-GB', { weekday: withDay ? 'short' : undefined, day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function niceTime(ts) {
    if (!ts) return '';
    return new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** '14:30:00' -> '2:30pm' (as the messages show it). */
export function clock(t) {
    if (!t) return '';
    const [hh, mm] = String(t).split(':').map(Number);
    return `${hh % 12 || 12}:${String(mm).padStart(2, '0')}${hh < 12 ? 'am' : 'pm'}`;
}

/** 'Check-up' -> 'check-up' for the middle of a sentence (names like 'MOT' are left alone), as {type} does. */
export const midType = t => /^[A-Z][a-z]/.test(t || '') ? t[0].toLowerCase() + t.slice(1) : (t || '');

export const UNIT = { day: ['day', 'days'], week: ['week', 'weeks'], month: ['month', 'months'], year: ['year', 'years'] };
export const repeatText = r => !r.repeat_every ? 'One-off'
    : r.repeat_every === 1 ? 'Every ' + UNIT[r.repeat_unit][0] : `Every ${r.repeat_every} ${UNIT[r.repeat_unit][1]}`;

export const clientName = c => !c ? '(deleted client)'
    : [c.title, c.first_name, c.last_name].filter(Boolean).join(' ') || '(no name)';
