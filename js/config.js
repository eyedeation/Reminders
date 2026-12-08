// ============================================================================
//  Supabase project details - the same project (and the same public key) as
//  Virtual Waiter and the EyeDeation CRM, so the same logins and licences work.
//  The publishable key is meant to be public: row-level security in
//  supabase/001_reminders.sql is what keeps each practice's clients private.
//  NEVER put the service_role / secret key here.
// ============================================================================

export const SUPABASE_URL = 'https://qbofismwnhpugckwelir.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_-NJbvcRmiAE92DwY03j8aQ_kP66uxjA';

/** Where practice admins see and renew their subscription (the CRM's "My account"). */
export const ACCOUNT_URL = 'https://crm.eyedeation.com/';
