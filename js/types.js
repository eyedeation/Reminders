// ============================================================================
//  Kinds of reminder, and the starter sets a practice can begin with.
//
//  Each kind is kept in the practice's settings (settings.reminderTypes) as
//    { name, every, unit, daysBefore, emailSubject, emailBody, smsBody }
//  every/unit: how often it repeats (null = one-off). daysBefore: how long before
//  it is due the message goes. Empty wording = the practice's standard wording.
//  The database uses a kind's own wording when it sends (supabase/003_reminder_types.sql).
// ============================================================================

/** A kind of reminder with every field present. Older practices stored plain names. */
export function normType(t, defDays = 14) {
    if (typeof t === 'string') t = { name: t };
    t = t || {};
    const unit = ['day', 'week', 'month', 'year'].includes(t.unit) ? t.unit : null;
    const every = unit && Number(t.every) > 0 ? Math.min(120, Math.round(Number(t.every))) : null;
    return {
        name: String(t.name || '').trim(),
        every, unit: every ? unit : null,
        daysBefore: t.daysBefore === undefined || t.daysBefore === null || t.daysBefore === '' ? defDays
            : Math.max(0, Math.min(365, Math.round(Number(t.daysBefore) || 0))),
        emailSubject: t.emailSubject || '', emailBody: t.emailBody || '', smsBody: t.smsBody || '',
    };
}

const T = (name, every, unit, daysBefore, wording = {}) => ({ name, every, unit, daysBefore, ...wording });

/**
 * Starter sets. Each has the standard wording for that kind of organisation (used by any kind
 * of reminder without its own) and a list of kinds. Placeholders: {first_name} {type} {for}
 * {due_date} {due_short} {practice} {practice_phone} {practice_email}.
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
            T('Appointment', null, null, 2, {
                emailSubject: 'Your appointment at {practice} on {due_date}',
                emailBody: 'Dear {first_name},\n\nA reminder that you have an appointment{for} at {practice} on {due_date}.\n\nIf you can no longer come, please call us on {practice_phone} so we can offer the time to someone else.\n\nKind regards,\n{practice}',
                smsBody: 'Hi {first_name}, reminder of your appointment{for} at {practice} on {due_short}. Can\'t make it? Please call {practice_phone}.',
            }),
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
            emailSubject: "{type}{for} is due at {practice}",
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
        ],
    },
    business: {
        label: 'Business',
        standard: {
            emailSubject: '{type}{for}: due {due_date}',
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
            T('Event', null, null, 7, {
                // put the event's name in "Who or what it's for", e.g. Summer barbecue
                emailSubject: '{practice}: {about} on {due_date}',
                emailBody: 'Dear {first_name},\n\nJust a reminder about the {about} on {due_date}. We look forward to seeing you.\n\nBest wishes,\n{practice}',
                smsBody: 'Hi {first_name}, reminder: {about} on {due_short}. See you there! {practice}',
            }),
            T('Committee meeting', null, null, 7),
        ],
    },
};
