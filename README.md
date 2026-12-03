# Ma'ak — معك

Ma'ak is a working clinic application for small private outpatient clinics in Egypt. It replaces the appointment notebook and the paper patient file. The patient's record also travels with them: the patient issues a one-time code that opens their history to another clinic, and can revoke it later.

It is a functional application, not a prototype. It has real logins, a REST back end and a PostgreSQL database, and it is deployed on the web.

| Part | Where | What it is |
|---|---|---|
| Front end: clinic | `/clinic/` | Desktop app for the front desk and the doctor. Day view, patients, visits, follow-up calls, code redemption |
| Front end: patient | `/patient/` | Phone-first installable app (PWA). My record, follow-ups, access codes, revoke, access history |
| Back end | `/api` | Node.js + Express REST API. The page lists every endpoint, who may call it and what it does |
| Database | `/db` | PostgreSQL. Read-only explorer: every table, its columns, keys and rows, plus a SQL box |
| Source | [github.com/mariamelbadrii/maak](https://github.com/mariamelbadrii/maak) | All code, the schema and the tests |

The home page `/` links to all of them.

## Sign in

Password for every staff account: **`maak2026`**

| Who | Username | Can |
|---|---|---|
| Nadia — front desk, Nile Family Clinic | `nile.reception` | Book, cancel, register patients, call list, redeem codes |
| Dr. Mona Fathy — Nile Family Clinic | `nile.mona` | All of the above, plus write visits and prescriptions |
| Dr. Karim Adel — Nile Family Clinic | `nile.karim` | Same as Dr. Mona |
| Samar — front desk, Shams Cardiology Centre | `shams.reception` | Front desk at the second clinic |
| Dr. Hesham Nassar — Shams Cardiology Centre | `shams.hesham` | Doctor at the second clinic |
| Database explorer (read-only) | `examiner` | Opens `/db` only |

Patients sign in to the patient app with their **phone number** and a **6-digit PIN**. Every demo patient's PIN is **`123456`**; for example, Fatma Hassan uses `0122 509 3316`. A patient registered at the front desk gets their own PIN, shown to the receptionist once. The **App PIN** button on the patient's page issues a new one.

The sign-in pages also list the demo accounts as one-click buttons.

## The demo: five steps

1. **Book.** In the clinic app, sign in as `nile.reception`. Click an empty slot in a doctor's column and type a name. Pick an existing patient, or choose **New patient** and fill in four fields; the new patient's app PIN is then shown. Click **Book appointment**. A slot that is already taken is refused. To cancel, click the appointment, then **Cancel appointment**, and choose a reason. The block stays on the calendar with who cancelled it and when.
2. **Write the visit.** Sign out, then sign in as `nile.mona`. Click the appointment, then **Start visit**. Fill in the amber *Private clinical note*, the teal *Shareable summary* and a prescription line. Pick **3 weeks** for the follow-up and click **Save visit**. **Print prescription** opens a printable sheet.
3. **Patient generates a code.** Open the patient app and sign in with the patient's phone and PIN. Go to **Access**, then **Generate access code**.
4. **The other clinic redeems it.** In the clinic app, sign in as `shams.reception`. Click **Redeem a code**, type the code, then **Open record**. Nile's summary and prescription appear, marked *Shared from Nile Family Clinic*. The private note does not. In the patient app, Shams now appears under *Clinics with access*, and *Access history* shows that Samar opened the record.
5. **Patient revokes.** In the patient app, click **Revoke** next to Shams. The open Shams page switches to *No access to this patient* within a few seconds.

The seed data already includes one cross-clinic case. Ahmed Samir, a Nile patient, gave Shams a code 12 days ago, so his Nile history shows as shared at Shams.

## Tested

```bash
npm test
```

`test/access.test.js` runs over real HTTP against the server. Each test checks:

- **Logins.** A wrong password or PIN is refused. A request with no token is refused. A patient cannot call clinic endpoints.
- **The five steps.** The private note's text never appears in anything Shams receives, or in the patient's own app. A front-desk account cannot write a visit. A doctor's visit is always recorded under their own doctor id.
- **Codes.** A code works once, for one clinic. The redemption is logged in the patient's access history.
- **Revoke.** After a revoke, Shams cannot open the patient. For Ahmed, Shams then sees only the visit it wrote itself.
- **Bookings.** Double-booking a doctor is refused. Cancelling requires a reason and stores who cancelled and when. A freed slot can be booked again.
- **Patient PIN.** A patient registered at the desk can sign in with their new PIN.
- **Database explorer.** It needs the examiner login, cannot change data, and never shows login tokens.

The suite passes on both database engines the app runs on: real PostgreSQL 16 and embedded PostgreSQL (PGlite).

## How access works (`access.js`, `auth.js`)

- **Logins.** Passwords and PINs are stored as scrypt hashes. Signing in returns a random 256-bit token, kept in `user_session` for 14 days and sent as `Authorization: Bearer`. **Your clinic comes from your login, never from the URL**, so a Nile account cannot ask for Shams's data.
- **Roles.**
  - Front desk books, registers and redeems.
  - Only a **doctor** writes visits, and always as themselves.
  - A patient sees only their own record.
  - The examiner account can only read the database explorer.
- **Codes.** A code is 6 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`: no O, 0, I or 1. Redemption is one `UPDATE … WHERE redeemed_by_clinic_id IS NULL AND revoked = 0`, so only one clinic can ever claim a code.
- **What a clinic with a grant can read.** Every visit's date, clinic, doctor and `shareable_summary`, plus all prescriptions.
- **Private notes.** `private_note` is selected as `CASE WHEN v.clinic_id = @clinic THEN v.private_note END`. For another clinic's visit the database returns `NULL`, so the note never leaves the server. Complaint, diagnosis and follow-up date are withheld the same way.
- **Revoking** sets `revoked = 1`. The clinic then sees only visits it wrote itself.
- **Access history.** Every time a clinic opens a patient's record or redeems their code, a row goes into `access_log`. The patient sees it under **Access history**.

## Database

The ER-diagram entities are `clinic`, `doctor`, `patient`, `appointment`, `visit`, `prescription` and `access_grant`. The working application adds these, all in `schema.sql`:

| Addition | Why |
|---|---|
| `appointment.cancel_reason`, `cancelled_by`, `cancelled_at` | Cancelling records the reason, who cancelled and when |
| `user_account` | Staff and patient logins, with role and a link to their clinic, doctor or patient |
| `user_session` | Sign-in tokens |
| `access_log` | Which clinic opened a patient's record, when, and who |
| `follow_up_call` | Ticks on the follow-up call list: when and by whom |

## Deploy it (free, no credit card)

The database goes on **Neon** and the app on **Render**. Both have free plans that don't need a card.

**1. Database (Neon)**
1. Go to [neon.tech](https://neon.tech) and sign up with GitHub. Create a project named `maak`; the default region is fine.
2. On the project dashboard, click **Connect** and copy the connection string. It starts with `postgresql://`.

**2. App (Render)**
1. Go to [render.com](https://render.com) and sign up with GitHub.
2. Click **New +**, then **Web Service**. Choose the `maak` repository.
3. Fill in the form:
   - **Build Command:** `npm ci`
   - **Start Command:** `npm start`
   - **Instance Type:** **Free**
4. Under **Environment Variables**, add one variable:
   - **Name:** `DATABASE_URL`
   - **Value:** the string you copied from Neon
5. Click **Deploy Web Service**. When it shows **Live**, open the address, which looks like `https://maak-xxxx.onrender.com`. The first start loads the demo data by itself.

The links to give are that address followed by `/`, `/clinic/`, `/patient/`, `/api` and `/db`.

Things to know about the free plans:

- **Slow first load.** The free Render service sleeps after 15 minutes without visitors, so the first page after a pause takes about a minute to load. Open the site once before anyone tests it. Your data is kept: it lives in Neon.
- **Reset button.** **Reset demo data** in the database explorer puts the demo data back.

`render.yaml` is also included. It deploys the app and a Render database together, but Render asks for a card for that route.

## Run it on a laptop

Requires Node.js 20 or newer. No database server is needed: without `DATABASE_URL`, the app uses embedded PostgreSQL (PGlite) and stores its data in `data/`.

```bash
npm install
```

```bash
npm start
```

Open http://localhost:3000/. Run `npm run reset` to reload the demo data.

## Project layout

```
schema.sql        tables, primary and foreign keys
seed.js           demo data: 2 clinics, 3 doctors, 6 patients, visits, logins, 1 pre-redeemed grant
access.js         the access rule, in SQL
auth.js           password and PIN hashing, sessions
server.js         Express: REST API, the two front ends, the landing page
explorer.js       read-only database explorer at /db
db.js, time.js    PostgreSQL (pg or PGlite), Cairo-time date helpers
public/clinic/    clinic interface, printable prescription
public/patient/   patient PWA: manifest, service worker, icons
test/             node:test suite
render.yaml       one-click deployment to Render
```

**Stack:** Node.js, Express 5 and PostgreSQL, with vanilla JavaScript ES modules and no build step. The typeface is IBM Plex Sans Arabic, which covers Latin and Arabic and is bundled locally.

## Scope

- **Doses.** Seed prescriptions use common standard adult regimens, and they are the only doses in the system. Prescription fields are free text, and the app never suggests a dose.
- **Not built, on purpose:** video calls, payments, lab ordering, insurance, pharmacy, multi-branch clinics, SMS or WhatsApp.
