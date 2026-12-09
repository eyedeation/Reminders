// ============================================================================
//  Kinds of reminder, and the starter sets a practice can begin with.
//
//  Each kind is kept in the practice's settings (settings.reminderTypes) as
//    { name, purpose, every, unit, daysBefore, emailSubject, emailBody, smsBody }
//  purpose: 'recall' (asks the client to book) or 'appointment' (reminds them of a
//  booked appointment, which has a time). every/unit: how often it repeats (null =
//  one-off; appointments never repeat). daysBefore: how long before it is due the
//  message goes. Empty wording = the standard wording for that purpose.
//  The database uses a kind's own wording when it sends (supabase/003_reminder_types.sql).
// ============================================================================

/** A kind of reminder with every field present. Older practices stored plain names. */
export function normType(t, defDays = 14) {
    if (typeof t === 'string') t = { name: t };
    t = t || {};
    const purpose = t.purpose === 'appointment' ? 'appointment' : 'recall';
    const unit = purpose === 'recall' && ['day', 'week', 'month', 'year'].includes(t.unit) ? t.unit : null;
    const every = unit && Number(t.every) > 0 ? Math.min(120, Math.round(Number(t.every))) : null;
    return {
        name: String(t.name || '').trim(), purpose,
        every, unit: every ? unit : null,
        daysBefore: t.daysBefore === undefined || t.daysBefore === null || t.daysBefore === '' ? defDays
            : Math.max(0, Math.min(365, Math.round(Number(t.daysBefore) || 0))),
        emailSubject: t.emailSubject || '', emailBody: t.emailBody || '', smsBody: t.smsBody || '',
        letterTemplate: t.letterTemplate || '',
    };
}

const T = (name, every, unit, daysBefore, wording = {}) => ({ name, purpose: 'recall', every, unit, daysBefore, ...wording });
/** A booked appointment (has a time). Without wording of its own it uses the built-in appointment wording. */
const A = (name, daysBefore, wording = {}) => ({ name, purpose: 'appointment', every: null, unit: null, daysBefore, letterTemplate: 'Appointment letter', ...wording });

/**
 * The standard letter templates (the same wording as _rm_default('letter' / 'apptLetter') in
 * 006_letters_logo.sql). A kind of reminder uses the template it names, otherwise the first one.
 */
export const LETTER_DEFAULTS = [
    { name: 'Reminder letter', showLogo: true,
      body: 'Dear {first_name},\n\nOur records show that your {type}{for} is due on {due_date}.\n\nPlease telephone us on {practice_phone} to arrange an appointment at a time that suits you.\n\nYours sincerely,\n\n\n{practice}' },
    { name: 'Appointment letter', showLogo: true,
      body: 'Dear {first_name},\n\nThis is to remind you of your {type}{for} at {practice} on {due_date}{at_time}.\n\nIf you are unable to attend, please telephone us on {practice_phone} so that we can offer the time to someone else.\n\nYours sincerely,\n\n\n{practice}' },
];

/** The built-in wording for appointment reminders (the same as _rm_default('appt...') in 004_appointments.sql). */
export const APPT_DEFAULTS = {
    emailSubject: 'Your appointment at {practice} on {due_date}{at_time}',
    emailBody: 'Dear {first_name},\n\nThis is a reminder of your {type}{for} at {practice} on {due_date}{at_time}.\n\nIf you can no longer come, please call us on {practice_phone} so we can offer the time to someone else.\n\nKind regards,\n{practice}',
    smsBody: 'Hi {first_name}, reminder of your {type}{for} at {practice} on {due_short}{at_time}. Can\'t make it? Please call {practice_phone}.',
};

/**
 * Starter sets. Each has the standard wording for that kind of organisation (used by any kind
 * "please book" reminder without its own) and a list of kinds. Placeholders: {first_name} {type}
 * {Type} {for} {about} {due_date} {due_short} {time} {at_time} {practice} {practice_phone} {practice_email}.
 */
export const STARTER_SETS = {
    dental: {
        label: 'Dental practice',
        standard: {
            emailSubject: 'Your {type} at {practice} is due',
            emailBody: 'Dear {first_name},\n\nThis is a reminder from {practice} that your {type}{for} is due on {due_date}.\n\nPlease call us on {practice_phone} to book an appointment.\n\nKind regards,\n{practice}',
            smsBody: 'Hi {first_name}, your {type}{for} at {practice} is due on {due_short}. Please call {practice_phone} to book.',
        },
        types: [
            T('Check-up', 6, 'month', 14),
            T('Hygienist', 6, 'month', 14),
            T("Child's check-up", 6, 'month', 14),
            T('Denture check', 1, 'year', 21),
            A('Appointment', 1),
            A('Hygienist appointment', 1),
        ],
    },
    opticians: {
        label: 'Opticians',
        standard: {
            emailSubject: 'Your {type} at {practice} is due',
            emailBody: 'Dear {first_name},\n\nThis is a reminder from {practice} that your {type}{for} is due on {due_date}. Regular eye tests check your vision and the health of your eyes.\n\nPlease call us on {practice_phone} to book.\n\nKind regards,\n{practice}',
            smsBody: 'Hi {first_name}, your {type}{for} at {practice} is due on {due_short}. Please call {practice_phone} to book.',
        },
        types: [
            T('Eye test', 2, 'year', 21),
            T('Eye test (yearly)', 1, 'year', 21),
            T('Contact lens check-up', 1, 'year', 21),
            A('Eye test appointment', 1),
            T('Glasses ready to collect', null, null, 0, {
                emailSubject: 'Your glasses are ready at {practice}',
                emailBody: 'Dear {first_name},\n\nGood news - your new glasses{for} are ready to collect from {practice}.\n\nKind regards,\n{practice}',
                smsBody: 'Hi {first_name}, your glasses{for} are ready to collect from {practice}.',
            }),
        ],
    },
    vets: {
        label: 'Vets',
        standard: {
            emailSubject: '{Type}{for} is due at {practice}',
            emailBody: 'Dear {first_name},\n\nThis is a reminder from {practice} that the {type}{for} is due on {due_date}.\n\nPlease call us on {practice_phone} to book an appointment.\n\nKind regards,\n{practice}',
            smsBody: 'Hi {first_name}, the {type}{for} is due on {due_short}. Please call {practice} on {practice_phone} to book.',
        },
        types: [
            T('Vaccination booster', 1, 'year', 21),
            T('Kennel cough vaccination', 1, 'year', 21),
            T('Flea and worm treatment', 3, 'month', 3, {
                smsBody: 'Hi {first_name}, the flea and worm treatment{for} is due on {due_short}. Call {practice} on {practice_phone} if you need more.',
            }),
            T('Health check', 6, 'month', 14),
            T('Dental check', 1, 'year', 14),
            A('Appointment', 1),
            A('Operation', 2, {
                emailSubject: 'Operation{for} at {practice} on {due_date}{at_time}',
                emailBody: 'Dear {first_name},\n\nThis is a reminder that the operation{for} is booked at {practice} on {due_date}{at_time}.\n\nPlease follow the instructions we gave you about food and water beforehand. If you have any questions, call us on {practice_phone}.\n\nKind regards,\n{practice}',
                smsBody: 'Hi {first_name}, reminder: operation{for} at {practice} on {due_short}{at_time}. Please follow our food and water instructions. Questions? {practice_phone}',
            }),
        ],
    },
    business: {
        label: 'Business',
        standard: {
            emailSubject: '{Type}{for}: due {due_date}',
            emailBody: 'Dear {first_name},\n\nThis is a reminder from {practice} that your {type}{for} is due on {due_date}.\n\nPlease contact us on {practice_phone} or reply to this e-mail if you have any questions.\n\nKind regards,\n{practice}',
            smsBody: 'Hi {first_name}, a reminder from {practice}: your {type}{for} is due on {due_short}. Questions? Call {practice_phone}.',
        },
        types: [
            T('Annual service', 1, 'year', 30),
            T('Contract renewal', 1, 'year', 30),
            T('Insurance renewal', 1, 'year', 30),
            T('Payment due', null, null, 3, {
                emailSubject: 'Payment due on {due_date}',
                emailBody: 'Dear {first_name},\n\nA friendly reminder from {practice} that a payment{for} is due on {due_date}.\n\nIf you have already paid, thank you, and please ignore this message.\n\nKind regards,\n{practice}',
                smsBody: 'Hi {first_name}, a friendly reminder from {practice} that a payment{for} is due on {due_short}. Already paid? Please ignore this.',
            }),
            T('Follow-up call', null, null, 0),
            A('Appointment', 1),
            A('Meeting', 1, {
                emailSubject: 'Meeting with {practice} on {due_date}{at_time}',
                emailBody: 'Dear {first_name},\n\nA reminder of our meeting{for} on {due_date}{at_time}.\n\nIf you need to change it, please call {practice_phone} or reply to this e-mail.\n\nKind regards,\n{practice}',
                smsBody: 'Hi {first_name}, reminder of our meeting{for} on {due_short}{at_time}. Need to change it? Call {practice_phone}. {practice}',
            }),
        ],
    },
    club: {
        label: 'Club or society',
        standard: {
            emailSubject: '{practice}: {type} due {due_date}',
            emailBody: 'Dear {first_name},\n\nThis is a reminder from {practice} that your {type}{for} is due on {due_date}.\n\nAny questions, please call {practice_phone} or reply to this e-mail.\n\nBest wishes,\n{practice}',
            smsBody: 'Hi {first_name}, {practice}: your {type}{for} is due on {due_short}.',
        },
        types: [
            T('Membership renewal', 1, 'year', 30),
            T('Monthly subscription', 1, 'month', 3),
            A('Event', 7, {
                // put the event's name in "Who or what it's for", e.g. Summer barbecue
                emailSubject: '{practice}: {about} on {due_date}{at_time}',
                emailBody: 'Dear {first_name},\n\nJust a reminder about the {about} on {due_date}{at_time}. We look forward to seeing you.\n\nBest wishes,\n{practice}',
                smsBody: 'Hi {first_name}, reminder: {about} on {due_short}{at_time}. See you there! {practice}',
            }),
            A('Committee meeting', 7, {
                emailSubject: '{practice}: committee meeting on {due_date}{at_time}',
                emailBody: 'Dear {first_name},\n\nA reminder that the committee meets on {due_date}{at_time}.\n\nBest wishes,\n{practice}',
                smsBody: 'Hi {first_name}, {practice} committee meeting on {due_short}{at_time}.',
            }),
        ],
    },
};
