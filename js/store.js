// Storage layer. Both stores expose the same methods, so the rest of the
// app doesn't care whether data lives in Supabase or on this device.
import { SUPABASE_URL, SUPABASE_ANON_KEY, INVITE_ONLY } from './config.js';
export const inviteOnly = Boolean(INVITE_ONLY);

export const DEFAULT_SYMPTOMS = [
  ['Cramps', 'Body'], ['Bloating', 'Body'], ['Headache', 'Body'], ['Back pain', 'Body'],
  ['Pelvic pain', 'Body'], ['Breast tenderness', 'Body'], ['Fatigue', 'Body'],
  ['Acne', 'Skin & hair'], ['Oily skin', 'Skin & hair'], ['Excess hair growth', 'Skin & hair'],
  ['Hair thinning / hair fall', 'Skin & hair'], ['Dark skin patches', 'Skin & hair'],
  ['Low mood', 'Mood'], ['Anxiety', 'Mood'], ['Irritability', 'Mood'], ['Mood swings', 'Mood'],
  ['Sugar cravings', 'Appetite & digestion'], ['Increased appetite', 'Appetite & digestion'],
  ['Nausea', 'Appetite & digestion'], ['Constipation', 'Appetite & digestion'],
  ['Trouble sleeping', 'Other'], ['Discharge changes', 'Other'],
];

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
const seedSymptoms = (userId) =>
  DEFAULT_SYMPTOMS.map(([name, category], i) => ({ id: uid(), user_id: userId, name, category, sort: i, active: true }));

// ===================== This device only (localStorage) ===================
class LocalStore {
  mode = 'local';
  KEY = 'cycle-tracker-v1';
  me = { id: 'local', email: null };

  load() {
    try { return JSON.parse(localStorage.getItem(this.KEY)) || null; } catch { return null; }
  }
  save() { localStorage.setItem(this.KEY, JSON.stringify(this.db)); }
  async init() {
    this.db = this.load() || { profile: { user_id: 'local', display_name: '', settings: {} },
      symptoms: seedSymptoms('local'), logs: [], meds: [], records: [], journal: [] };
    this.db.journal ||= []; // older saved data had no journal
    this.save();
    return this.me;
  }
  async getProfile() { return this.db.profile; }
  async saveProfile(p) { this.db.profile = { ...this.db.profile, ...p }; this.save(); }
  async listSymptoms() { return [...this.db.symptoms].sort((a, b) => a.sort - b.sort); }
  async saveSymptom(s) { this.#upsert('symptoms', { user_id: 'local', active: true, ...s, id: s.id || uid() }); }
  async deleteSymptom(id) { this.db.symptoms = this.db.symptoms.filter((s) => s.id !== id); this.save(); }
  async getLogs() { return [...this.db.logs].sort((a, b) => a.log_date.localeCompare(b.log_date)); }
  async saveLog(l) {
    const prev = this.db.logs.find((x) => x.log_date === l.log_date);
    this.db.logs = this.db.logs.filter((x) => x.log_date !== l.log_date);
    this.db.logs.push({ ...l, user_id: 'local', created_at: prev?.created_at || l.created_at || new Date().toISOString() }); this.save();
  }
  async deleteLog(date) { this.db.logs = this.db.logs.filter((x) => x.log_date !== date); this.save(); }
  async listMeds() { return this.db.meds; }
  async saveMed(m) { this.#upsert('meds', { ...m, id: m.id || uid() }); }
  async deleteMed(id) { this.db.meds = this.db.meds.filter((x) => x.id !== id); this.save(); }
  async listRecords() { return [...this.db.records].sort((a, b) => b.record_date.localeCompare(a.record_date)); }
  async saveRecord(r) { this.#upsert('records', { ...r, id: r.id || uid() }); }
  async deleteRecord(id) { this.db.records = this.db.records.filter((x) => x.id !== id); this.save(); }
  async listJournal() { return [...this.db.journal].sort((a, b) => b.entry_date.localeCompare(a.entry_date) || (b.created_at || '').localeCompare(a.created_at || '')); }
  async saveJournal(j) { this.#upsert('journal', { created_at: new Date().toISOString(), ...j, id: j.id || uid() }); }
  async deleteJournal(id) { this.db.journal = this.db.journal.filter((x) => x.id !== id); this.save(); }
  async listShares() { return []; }
  async sharedWithMe() { return []; }
  async deleteAccount() { localStorage.removeItem(this.KEY); }
  #upsert(key, row) {
    const i = this.db[key].findIndex((x) => x.id === row.id);
    if (i >= 0) this.db[key][i] = { ...this.db[key][i], ...row }; else this.db[key].push(row);
    this.save();
  }
}

// =========================== Supabase (synced) ===========================
class SupabaseStore {
  mode = 'cloud';
  async init() {
    // Invite and password-reset emails link back here with "type=invite" or
    // "type=recovery" in the address. Note it before Supabase reads the link,
    // so the app knows to ask this person to choose a password.
    this.needsPassword = /type=(invite|recovery)/.test(location.hash);
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    this.sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    this.sb.auth.onAuthStateChange((event) => { if (event === 'PASSWORD_RECOVERY') this.needsPassword = true; });
    const { data } = await this.sb.auth.getSession();
    this.me = data.session ? { id: data.session.user.id, email: data.session.user.email } : null;
    if (this.me) await this.#ensureSetup();
    return this.me;
  }
  async signIn(email, password) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    this.me = { id: data.user.id, email: data.user.email };
    await this.#ensureSetup();
    return this.me;
  }
  async signUp(email, password) {
    const { data, error } = await this.sb.auth.signUp({
      email, password, options: { emailRedirectTo: location.origin + location.pathname },
    });
    if (error) throw error;
    return data.session ? 'signed-in' : 'check-email';
  }
  async signOut() { await this.sb.auth.signOut(); this.me = null; }
  async setPassword(password) {
    const { error } = await this.sb.auth.updateUser({ password });
    if (error) throw error;
    this.needsPassword = false;
    history.replaceState(null, '', location.pathname); // tidy the link out of the address bar
  }
  async sendPasswordReset(email) {
    const { error } = await this.sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) throw error;
  }
  async deleteAccount() {
    const { error } = await this.sb.rpc('delete_my_account');
    if (error) throw error;
    await this.sb.auth.signOut(); this.me = null;
  }

  // First sign-in: create the profile and the starter symptom list.
  async #ensureSetup() {
    const { data: p } = await this.sb.from('profiles').select('user_id').eq('user_id', this.me.id).maybeSingle();
    if (p) return;
    await this.#ok(this.sb.from('profiles').insert({ user_id: this.me.id, display_name: '', settings: {} }));
    await this.#ok(this.sb.from('symptoms').insert(seedSymptoms(this.me.id)));
  }
  async #ok(q) { const { data, error } = await q; if (error) throw error; return data; }

  // `owner` lets a viewer read someone who shared with them (read-only).
  async getProfile(owner = this.me.id) {
    return (await this.#ok(this.sb.from('profiles').select('*').eq('user_id', owner).maybeSingle())) || { settings: {} };
  }
  async saveProfile(p) {
    await this.#ok(this.sb.from('profiles').upsert({ user_id: this.me.id, ...p, updated_at: new Date().toISOString() }));
  }
  async listSymptoms(owner = this.me.id) {
    return this.#ok(this.sb.from('symptoms').select('*').eq('user_id', owner).order('sort'));
  }
  async saveSymptom(s) { await this.#ok(this.sb.from('symptoms').upsert({ ...s, user_id: this.me.id })); }
  async deleteSymptom(id) { await this.#ok(this.sb.from('symptoms').delete().eq('id', id)); }
  async getLogs(owner = this.me.id) {
    return this.#ok(this.sb.from('daily_logs').select('*').eq('user_id', owner).order('log_date'));
  }
  async saveLog(l) {
    await this.#ok(this.sb.from('daily_logs').upsert({ ...l, user_id: this.me.id, updated_at: new Date().toISOString() }));
  }
  async deleteLog(date) { await this.#ok(this.sb.from('daily_logs').delete().eq('user_id', this.me.id).eq('log_date', date)); }
  async listMeds(owner = this.me.id) {
    return this.#ok(this.sb.from('medications').select('*').eq('user_id', owner).order('created_at'));
  }
  async saveMed(m) { await this.#ok(this.sb.from('medications').upsert({ ...m, user_id: this.me.id })); }
  async deleteMed(id) { await this.#ok(this.sb.from('medications').delete().eq('id', id)); }
  async listRecords(owner = this.me.id) {
    return this.#ok(this.sb.from('health_records').select('*').eq('user_id', owner).order('record_date', { ascending: false }));
  }
  async saveRecord(r) { await this.#ok(this.sb.from('health_records').upsert({ ...r, user_id: this.me.id })); }
  async deleteRecord(id) { await this.#ok(this.sb.from('health_records').delete().eq('id', id)); }

  // Journal — owner only. The database has no sharing rule for this table.
  async listJournal() {
    return this.#ok(this.sb.from('journal_entries').select('*').eq('user_id', this.me.id)
      .order('entry_date', { ascending: false }).order('created_at', { ascending: false }));
  }
  async saveJournal(j) {
    await this.#ok(this.sb.from('journal_entries').upsert({ ...j, user_id: this.me.id, updated_at: new Date().toISOString() }));
  }
  async deleteJournal(id) { await this.#ok(this.sb.from('journal_entries').delete().eq('id', id)); }

  // Sharing
  async listShares() { return this.#ok(this.sb.from('shares').select('*').eq('owner_id', this.me.id)); }
  async addShare(email) { await this.#ok(this.sb.from('shares').insert({ owner_id: this.me.id, viewer_email: email })); }
  async removeShare(email) {
    await this.#ok(this.sb.from('shares').delete().eq('owner_id', this.me.id).eq('viewer_email', email));
  }
  async sharedWithMe() {
    const rows = await this.#ok(this.sb.from('shares').select('owner_id').neq('owner_id', this.me.id));
    const out = [];
    for (const r of rows) {
      const p = await this.getProfile(r.owner_id);
      out.push({ id: r.owner_id, name: p.display_name || 'Shared tracker' });
    }
    return out;
  }
}

// Cloud sync is available only when config.js is filled in. Even then a
// person can choose "this device only" and never create an account.
export const cloudAvailable = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
const MODE_KEY = 'bloom-mode';
export const getMode = () => (cloudAvailable ? localStorage.getItem(MODE_KEY) : 'local');
export const setMode = (m) => (m ? localStorage.setItem(MODE_KEY, m) : localStorage.removeItem(MODE_KEY));
export const makeStore = (mode) => (mode === 'cloud' ? new SupabaseStore() : new LocalStore());
export const newId = uid;
