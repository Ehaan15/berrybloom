# 🌸 BerryBloom — Cycle & PCOD Tracker

A free, open-source, phone-friendly tracker for periods, symptoms and everything related to PCOD (Polycystic Ovarian Disease, also called PCOS — Polycystic Ovary Syndrome).

- **Built for PCOD (Polycystic Ovarian Disease)** — irregular cycles aren't treated as "late". The app learns her own range and shows a **likely window** instead of one falsely precise date, labels cycles regular / somewhat irregular / irregular, and watches her **body's signals**: when the pre-period symptoms she usually gets show up, it says her period usually follows within a few days.
- **Cycle wheel** — tappable ring of the current cycle (period, likely window, today). Shows from the first screen with a "when did your last period start?" setup.
- **Quick log** — flow, mood & energy, symptoms (her usual ones first), rough day, journal; full log for weight, exercise, medicines, notes.
- **Journal** — private entries with optional prompts and mood, each tagged with its cycle day, search, and "last cycle, around today you wrote…". Never shared, never in the doctor summary — enforced by the database.
- **Insights** — tap-for-detail charts: cycle lengths, a symptom-by-cycle-day map, mood & energy (7-day average) with period days shaded, sleep, weight, phase comparisons; 3 months / 6 months / 1 year / all.
- **Heads-up forecasts & weekly recap** — e.g. "Acne usually starts ~5 days before your period".
- **Worth noting** — flags patterns to bring up with a doctor (cycles over 35 or under 21 days, large variation, no period for 90+ days, long periods, many heavy days). Information, not a diagnosis.
- **Health** — medicines & supplements, appointments, lab results, scans, and a printable **Doctor summary**.
- **Rewards garden** — 🌹 a rose for each day she logs or journals, 💐 bouquet per 10 roses, 🧸 teddy bear per 7-day streak, 🌸 blossom per well-logged cycle, 🍓 berry per journal entry. Missing a day never takes anything away.
- **Private by default, invite-only** — sharing is view-only and opt-in; journal is never shared. Export, restore, and delete-everything built in. Themes: Rose, Lavender, Sage, Midnight. Installs to the home screen and opens offline.

All insights are **rule-based** (counts, medians, ranges over her own data) — no AI (artificial intelligence) model sees her data, so every number can be explained.

No frameworks and no build step: plain HTML (HyperText Markup Language), CSS (Cascading Style Sheets) and JavaScript.

---

## How it fits together

| Piece | What it is | Why |
|---|---|---|
| `index.html`, `css/`, `js/` | The app itself (static files) | Can be hosted free on GitHub Pages |
| `js/cycle.js` | Cycle maths (periods, predictions, flags) | Kept separate so it can be unit-tested |
| `js/store.js` | Storage layer: "this device" or Supabase | The rest of the app doesn't care which one is used |
| `supabase/schema.sql` | Database tables + security rules | Run once in Supabase |
| `sw.js`, `manifest.webmanifest` | Service worker + app manifest | Make it installable and usable offline (a PWA — Progressive Web App) |

**Security model:** the app ships with Supabase's *anon* (public) key, which is meant to be public. What actually protects data is **RLS (Row Level Security)** inside the database: every row carries its owner's user id, and the database only returns rows to (a) the owner, or (b) someone whose email the owner added under Sharing — read-only. Even if someone changes the app's code in their browser, the database still refuses.

---

## Setup (about 15 minutes)

### 1. Try it locally first (optional)
```bash
python3 -m http.server 8000      # serves this folder as a website
```
Open <http://localhost:8000>. With `js/config.js` empty, the app runs in **"this device only"** mode — everything is saved in the browser, nothing is sent anywhere. Good for testing.

`npm test` runs the cycle-maths unit tests (needs Node.js 20+).

### 2. Create the Supabase project (the database + sign-in)
1. Sign up at <https://supabase.com> → **New project**.
2. Pick a **region** close to your users (e.g. *Mumbai* for India, *Canada Central* for Canada). Health data is personal information, so where it's stored matters.
3. Set a strong database password and save it in a password manager.

### 3. Create the tables and security rules
1. In Supabase: **SQL Editor → New query**.
2. Paste the whole of `supabase/schema.sql` → **Run**.
   - This creates the tables, turns on RLS for every table, adds the "owner can read/write, shared viewer can only read" rules, and a `delete_my_account()` function.
3. Check **Table Editor**: each table should show *RLS enabled*.

### 4. Connect the app to Supabase
1. **Project Settings → API**. Copy the **Project URL** and the **anon public** key.
2. Paste them into `js/config.js`.
   - ⚠️ Never use the `service_role` key in the app — it bypasses all security rules.

### 5. Put it online with GitHub Pages (free)
1. Push this folder to a GitHub repository.
2. Repository **Settings → Pages → Source: Deploy from a branch → `main` / root** → Save.
3. After a minute it's live at `https://<your-username>.github.io/<repo-name>/`.

### 6. Tell Supabase where the app lives
**Authentication → URL Configuration**:
- **Site URL**: your GitHub Pages address from step 5.
- **Redirect URLs**: add the same address.

This is where the "confirm your email" link sends people back to. Keep **Authentication → Providers → Email → Confirm email** turned **on**: sharing works by email address, so emails must be verified.

### 7. Invite people (invite-only mode)
`INVITE_ONLY` in `js/config.js` is `true`, which hides "Create account" in the app. To lock it for real:
1. **Authentication → Sign In / Providers** → turn **off** "Allow new users to sign up". Now the database refuses any sign-up that wasn't invited, even if someone edits the app's code.
2. To add someone: **Authentication → Users → Add user → Send invitation** → type their email.
3. They get an email, tap the link, land in BerryBloom and choose a password. Done.

"Forgot password?" on the sign-in screen emails a reset link that works the same way.

### 8. Install on a phone
Open the link → **Android Chrome:** menu ⋮ → *Add to Home screen*. **iPhone Safari:** Share → *Add to Home Screen*.

### Updating the app
After changing files, bump `VERSION` in `sw.js` (e.g. `bloom-v2`) so installed copies pick up the new version.

---

## Before opening it to the public
- **Email sending:** Supabase's built-in email service is only meant for testing and has a low hourly limit. Connect your own SMTP (Simple Mail Transfer Protocol) provider under **Authentication → Emails** before many people sign up.
- **Free plan limits:** check Supabase's current pricing page. Free projects can be paused after a period of inactivity, and backups are limited.
- **Privacy law:** period and health data is sensitive personal information under laws such as Canada's PIPEDA (Personal Information Protection and Electronic Documents Act) and India's DPDP (Digital Personal Data Protection) Act. Publish a privacy policy (see `PRIVACY.md`) and get proper advice before launching widely.
- **Not a medical device:** keep the disclaimer. Predictions are estimates and can't be used as contraception.

## Contributing
Issues and pull requests are welcome. Please keep it simple: no trackers, no ads, no analytics.

## License
MIT — see `LICENSE`.
