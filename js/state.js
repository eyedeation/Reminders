// ============================================================================
//  Shared state: who is signed in, which practice is open, my role there.
// ============================================================================
import { todayIn } from './ui.js';
import { normType } from './types.js';

let listeners = [];

export const S = {
    user: null,
    practice: null,        // {id, name, settings, ...}
    role: null,            // 'admin' | 'staff'
    displayName: '',
    content: null,         // the screen area
    counts: { waiting: 0, problems: 0 },
    usage: null,          // this month's use against the plan (api.usage)

    /** Today's date at the practice. */
    today() { return todayIn(this.set('timeZone', 'Europe/London')); },
    /** A practice setting, with a default. */
    set(key, def = '') { const v = ((this.practice || {}).settings || {})[key]; return v === undefined || v === null || v === '' ? def : v; },
    /** The practice's kinds of reminder, each {name, every, unit, daysBefore, emailSubject, emailBody, smsBody}. */
    types() {
        const t = this.set('reminderTypes', []);
        const days = Number(this.set('defaultDaysBefore', 14));
        return (Array.isArray(t) ? t : []).map(x => normType(x, days)).filter(x => x.name);
    },
    /** The practice's client categories, e.g. ['NHS patient', 'Private patient']. */
    categories() { const c = this.set('clientCategories', []); return Array.isArray(c) ? c.filter(x => typeof x === 'string' && x.trim()) : []; },
    /** The kind of reminder with this name (any capitals), or null. */
    type(name) { const n = String(name || '').trim().toLowerCase(); return this.types().find(t => t.name.toLowerCase() === n) || null; },

    /** The open screen listens for an event ('messages'); cleared when the screen changes. */
    on(event, fn) { listeners.push([event, fn]); },
    emit(event) { for (const [e, fn] of listeners) if (e === event) fn(); },
    off() { listeners = []; },

    checkAndSend: async () => {},      // set by app.js
    showLogo: () => {},                // set by app.js
};
