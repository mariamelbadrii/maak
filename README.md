# Ma'ak — معك

A working prototype of a clinic system for small private outpatient clinics in Egypt. It replaces the appointment notebook and the paper patient file. The patient's record also travels with them: the patient issues a one-time code that opens their history to another clinic, and can revoke it later.

There are two interfaces over one SQLite database:

- **Clinic** (`/clinic/`) is a desktop layout for the front desk and the doctor. It has the day view, patient records, visit notes, the follow-up call list and code redemption.
- **Patient** (`/patient/`) is a phone-first installable PWA. It has my record, my follow-ups, access codes and revoke. On a laptop screen it opens inside a phone-sized frame.

## Run it

Requires Node.js 20 or newer. No internet is needed after `npm install`.

```bash
npm install
npm start
```

Open **http://localhost:3000/clinic/**. The terminal also prints a LAN address and a QR code for opening the patient app on a phone on the same Wi-Fi. The whole demo also works on the laptop alone.

The first start loads demo data. Seed dates are relative to today, so the day view and the call list are always live. To start fresh, use **Reset demo data** at the bottom of the clinic sidebar, or run `npm run reset`.

## The demo: five steps, no terminal

The top bar switcher (**Nile Family Clinic / Shams Cardiology Centre / Patient**) is how you change who you are.

1. **As Nile Family Clinic, book an appointment in the day view.** Click an empty slot in a doctor's column. Type a name. Pick an existing patient, or choose **New patient** and fill in name, phone, date of birth and sex in the same dialog. Click **Book appointment**.
2. **Open that patient, write a visit with a private note, a shareable summary and a prescription, set a 3-week follow-up.** Click the appointment, then **Start visit**. Fill in the amber *Private clinical note* box, the teal *Shareable summary* box and a prescription line. Pick **3 weeks**, check the date it shows, and click **Save visit**.
3. **Switch to Patient, generate a code.** Click **Patient** in the switcher. The app opens as the patient you just treated. Go to **Access**, then **Generate access code**.
4. **Switch to Shams Cardiology, redeem it.** Click **Shams Cardiology Centre**, then **Redeem a code**. Type the code and click **Redeem**, then **Open record**. Nile's summary and prescription appear, marked *Shared from Nile Family Clinic*. The private note does not. Back in the patient app, Shams now appears under *Clinics with access* with today's date.
5. **Back to Patient, revoke — Shams loses it.** Click **Patient**, then **Access**, then **Revoke** next to Shams, and confirm. Switch to **Shams Cardiology Centre**: the record shows *No access to this patient*. A Shams page that is already open updates by itself within a few seconds.

The seed data already includes one cross-clinic case. Ahmed Samir, a Nile patient, gave Shams a code 12 days ago. Open him as Shams and his Nile history shows as shared from the first click. Open him as Nile and you will not see the visit Shams wrote, because Nile holds no grant.

## It's tested

```bash
npm test
```

`test/access.test.js` runs the five steps over HTTP against the real server and an in-memory database. It asserts that:

- In step 4, Shams receives Nile's shareable summary and prescription. The private note is `null`, and its text appears nowhere in the response.
- A code can be redeemed exactly once, by one clinic, and a cancelled code is dead.
- After revoking in step 5, Shams cannot open the patient at all. For the seeded patient Ahmed, Shams sees only the visit it wrote itself.
- The query function itself never returns another clinic's `private_note`, even when the clinic holds a grant.

## The access rule (`access.js`)

- A code is 6 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, so there is no O, 0, I or 1. Spaces, dashes and lower case are accepted when typing.
- Redemption is a single `UPDATE … WHERE redeemed_by_clinic_id IS NULL AND revoked = 0`. Only one clinic can ever claim a code, even if two clinics try at the same moment.
- A clinic with an active grant reads every visit's date, clinic, doctor and `shareable_summary`, plus all prescriptions from any clinic.
- `private_note` is selected with `CASE WHEN v.clinic_id = @clinic THEN v.private_note END`. For another clinic's visit the column is `NULL` in the SQL result, so the browser never receives it. Complaint, diagnosis and follow-up date are withheld the same way.
- Revoking sets `revoked = 1` on every grant the patient gave that clinic. The clinic then sees only visits it wrote itself.
- A clinic can only find patients it registered, has seen or booked, or holds an active grant for.

## Project layout

```
schema.sql        tables, PKs and FKs (matches the ER diagram)
seed.js           demo data: 2 clinics, 3 doctors, 6 patients, visits, 1 pre-redeemed grant
access.js         the access rule, in SQL
server.js         Express API + static files; binds 0.0.0.0, prints LAN URL + QR
db.js, time.js    database open, local-date helpers
public/clinic/    desktop interface
public/patient/   PWA: manifest, service worker, icons
test/             node:test suite
```

The stack is Node, Express, better-sqlite3 and vanilla JS ES modules. There is no build step. The font is IBM Plex Sans Arabic, one typeface covering Latin and Arabic, bundled locally.

## Stated limitations

- **No real logins.** The role switcher sets who you are, and the API trusts the clinic or patient id in the URL. This is a deliberate prototype limitation.
- **On a phone over the LAN, the patient app runs but cannot be installed or work offline.** Browsers allow service workers only on `localhost` or HTTPS, and this server uses plain HTTP. On the laptop, at `http://localhost:3000/patient/`, the app installs (Chrome or Edge: the install icon in the address bar), gets its icon, opens full screen and works offline.
- **Follow-up "called" ticks are stored in a small extra table, `follow_up_call`, which is not in the ER diagram.** It is marked as such in `schema.sql`.
- Seed prescriptions use common standard adult regimens and are the only doses in the system. Prescription fields are free text, and the app never suggests a dose.
- Not built, on purpose: video calls, payments, lab ordering, insurance, pharmacy, multi-branch clinics, real authentication, SMS or WhatsApp.
