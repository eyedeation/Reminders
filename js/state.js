// ============================================================================
//  Shared state: who is signed in, which practice is open, my role there.
// ============================================================================
import { todayIn } from './ui.js';

let listeners = [];

export const S = {
    user: null,
    practice: null,        // {id, name, settings, ...}
    role: null,            // 'admin' | 'staff'
    displayName: '',
    content: null,         // the screen area
    counts: { waiting: 0, problems: 0 },

    /** Today's date at the practice. */
    today() { return todayIn(this.set('timeZone', 'Europe/London')); },
    /** A practice setting, with a default. */
    set(key, def = '') { const v = ((this.practice || {}).settings || {})[key]; return v === undefined || v === null || v === '' ? def : v; },
    /** The practice's reminder types (for the drop-down). */
    types() { const t = this.set('reminderTypes', []); return Array.isArray(t) ? t : []; },

    /** The open screen listens for an event ('messages'); cleared when the screen changes. */
    on(event, fn) { listeners.push([event, fn]); },
    emit(event) { for (const [e, fn] of listeners) if (e === event) fn(); },
    off() { listeners = []; },

    checkAndSend: async () => {},      // set by app.js
};
