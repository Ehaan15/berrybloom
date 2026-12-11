// ---------------------------------------------------------------------
// Supabase connection settings.
//
// Paste the two values from Supabase → Project Settings → API.
// The "anon public" key is MEANT to be public: it only lets the app talk
// to the database, and Row Level Security (see supabase/schema.sql)
// decides what each signed-in person may read or write.
// NEVER paste the "service_role" key here.
//
// Leave both empty to run in "this device only" mode: data is saved in
// the browser on this phone and nothing is sent anywhere.
// ---------------------------------------------------------------------
export const SUPABASE_URL = 'https://mgwpgkefgyzaehwwesvy.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_R-t2xcxdWQySPaDG26K57w_seRmKpPi'; // publishable key: safe to be public

// Invite-only: hides "Create account" so people need an emailed invite.
// The real lock is in Supabase (Authentication → turn OFF "Allow new users
// to sign up"); this setting just keeps the app's screens in step with it.
export const INVITE_ONLY = false;
