# Ma'ak — معك

Ma'ak is an electronic medical record (EMR) for small outpatient clinics. The patient controls who else can see their record.

It is a functional full-stack application, not a prototype:

- two web front ends (clinic and patient), in English and Arabic;
- a REST back end with real email-and-password sign-in;
- a PostgreSQL database that enforces every permission with Row Level Security.

All people, clinics and records in it are fictional.

| Part | Path | What it is |
|---|---|---|
| Clinic app | `/clinic/` | Desktop-first, for front desk and doctors. Daily schedule and waiting queue; patient search, registration and records; consultations and prescriptions; follow-up calls; record-access requests |
| Patient app | `/patient/` | Mobile-first. Reminders and upcoming appointments; released visits and prescriptions (printable); one-time access codes; approve, reject or revoke clinics; who looked at my record |
| Back end | `/api` | Node.js + Express REST API. This page lists every endpoint and who may call it |
| Database | `/db` | Read-only explorer, examiner login. Shows every table, key and row. Its SQL box can run a query **as any user**, to watch Row Level Security filter the result |
| Source | this repository | Schema and security policies, server, both front ends, tests |

## Demo accounts (fictional)

Every account uses the password **`Maak#2026`**. The sign-in pages also list the accounts as one-click buttons.

| Who | Email | Role | Clinic |
|---|---|---|---|
| Nadia Kamel | `nadia@nile-clinic.example` | Front desk | Nile Family Clinic |
| Dr. Mona Fathy | `dr.mona@nile-clinic.example` | Doctor | Nile Family Clinic |
| Dr. Karim Adel | `dr.karim@nile-clinic.example` | Doctor | Nile Family Clinic |
| Hany Morsy | `hany@nile-clinic.example` | Front desk (second) | Nile Family Clinic |
| Dr. Sherine Mahfouz, Dr. Tamer Ragheb, Dr. Rasha El-Naggar | `dr.sherine@`, `dr.tamer@`, `dr.rasha@` … `nile-clinic.example` | Doctors: paediatrics, dermatology, obstetrics and gynaecology | Nile Family Clinic |
| Samar Fouad | `samar@shams-cardio.example` | Front desk | Shams Cardiology Centre |
| Dr. Hesham Nassar | `dr.hesham@shams-cardio.example` | Doctor | Shams Cardiology Centre |
| Sara Adel | `reception@rawda-hospital.example` | Front desk | Rawda Specialised Hospital |
| Dr. Amr Shalaby, Dr. Nermeen Fouad | `dr.amr@`, `dr.nermeen@` … `rawda-hospital.example` | Doctors, internal medicine | Rawda Specialised Hospital |
| Dr. Yasser Hamdy, Dr. Heba Lotfy | `dr.yasser@`, `dr.heba@` … `rawda-hospital.example` | Doctors, cardiology | Rawda Specialised Hospital |
| Dr. Laila Sabry, Dr. Omar Hegazy | `dr.laila@`, `dr.omar@` … `nile-clinic.example` | Doctors: dentistry, neurology (from December) | Nile Family Clinic |
| Dr. Ayman Zaki, Dr. Rania Kamal, Dr. Sameh Fawzy | `dr.ayman@`, `dr.rania@`, `dr.sameh@` … `rawda-hospital.example` | Doctors: orthopaedics, ophthalmology, ENT | Rawda Specialised Hospital |
| Dr. Nada Rashed (administrator), Dr. Hazem Fathallah, Mai Adel | `dr.nada@`, `dr.hazem@`, `mai@` … `lotus-dental.example` | Dentists; front desk | Lotus Dental Centre (Zamalek) |
| Dr. Ingy Farag (administrator), Sara Nabil | `dr.ingy@`, `sara@` … `nefertari-skin.example` | Dermatologist; front desk | Nefertari Skin Clinic (Dokki) |
| Dr. Mostafa Ghoneim (administrator), Yara Samy | `dr.mostafa@`, `yara@` … `cairo-neuro.example` | Neurologist; front desk | Cairo Neuro Clinic (Mohandessin) |
| Ahmed Samir | `ahmed.samir@patient.example` | Patient | Already shared with Shams |
| Fatma Hassan | `fatma.hassan@patient.example` | Patient | Has an overdue follow-up |
| Youssef, Nour, Mahmoud, Salma | `youssef.ibrahim@`, `nour.elsayed@`, `mahmoud.abdelrahman@`, `salma.mostafa@` … `patient.example` | Patients | |
| Examiner | `examiner@maak.example` | Database explorer only | |

**Clinic administrators** (a flag beside the role, not a role): Dr. Mona Fathy at Nile, Dr. Hesham Nassar at Shams, Dr. Amr Shalaby at Rawda. Dr. Karim and the front desks are not.

Everyone signs in at **`/signin/`**: choose **Sign in as Patient, Front desk or Doctor**, then enter an email and password. The server checks that the account really has the chosen role and refuses it otherwise. There is no public registration and no role switcher after sign-in. Your role, clinic and patient record come from your account in the database.

**Passwords.** Any signed-in user can **Change password** (needs the current password, at least 8 characters; their other devices are signed out). **Every account resets its own password.** *Forgot password?* on the sign-in page works the same for a patient, a doctor and the front desk: the account holder asks for a reset of their own account and receives a single-use link that expires after 30 minutes. The recovery email is **simulated on screen**, labelled as such, because the demonstration addresses are fictional `.example` domains and real email would need a paid or keyed mail service. Someone who can no longer use their email gets a reference number to read to an administrator; the administrator authorises that exceptional reset by reference number, **without ever seeing or setting the password**, and the account holder then sets it themselves. No member of staff can set another person's password: not the front desk, not the clinic administrator, not the platform administrator.

## How a clinic or hospital joins

There is no instant public sign-up: Ma'ak holds medical records, so a facility joins only after it has been verified. This follows the usual pattern for multi-clinic medical record platforms (apply → verify → provision the first account) and Egypt's rules: a facility needs a Ministry of Health licence and registration with the Medical Syndicate, and must be managed by a licensed physician.

1. **Apply** at **`/join/`**: facility name (EN/AR), type (clinic, polyclinic, medical centre, hospital), city, address, registered phone, Ministry of Health licence number, Medical Syndicate registration number, the medical director and their syndicate number, and who will set Ma'ak up (the director → doctor account, or front-desk staff → front-desk account). This creates an **application with a reference** (e.g. `J-7K3QX2`), **not an account**. The applicant can check its status at any time with the reference **and** their email.
2. **Verify** at **`/admin/`** (platform admin, `admin@maak.example`): the admin must tick three checks (MoH licence valid, syndicate registration, licensed director who confirmed by phone) before *Approve* is accepted; the server refuses otherwise. *Turn down* needs a reason, which the applicant sees.
3. **Provision**: approval creates the clinic, its medical director and the first login in one transaction, and shows the password **once**, to be given by phone on the facility's registered number. That person signs in at `/signin/` and changes it. The admin can then add more doctors (syndicate number required) and front-desk accounts.
4. The new clinic starts empty and, like every clinic, sees only its own patients (Row Level Security). The platform admin **cannot open any patient record**; the application table is invisible to every clinic role.

## Orders, results, fees and the rest (version 4)

- **Orders.** In a consultation a doctor orders lab tests (تحاليل), imaging (أشعة, with the body part), ECG (رسم قلب), echo (إيكو), or records an operation already done (عملية). They print on the same sheet as the prescription.
- **Results and images.**
  - A result is filed against the order it answers. A photo or scan sits on that same order.
  - On a phone the doctor's attach button opens the camera.
  - The front desk can attach a paper result to an order without seeing the consultation.
  - The patient can add their own result photo, or remove an image.
- **History by type.** The record can be filtered to consultations, all tests and imaging, or one type, newest first.
- **Consultation.** A template per specialty (tap an option to write it in), vital signs, a referral to another specialty, and a warning when a medicine matches a recorded allergy or was prescribed in the last 90 days. It checks the recorded allergen against the drug's ingredients and class in the national register, using a small hand-written set of known patterns; it is not a drug-interaction database.
- **Sharing only part of the record.** The patient chooses what a clinic sees **when approving its request**. There are five categories: consultation summaries, prescriptions, tests ordered, results and images, and allergies, conditions and medicines.
  - Every box starts unticked. Approve stays off until at least one is ticked. The dialog counts the choices ("1 of 5 categories selected") and names what the clinic will receive.
  - Any non-empty choice is allowed, including results without summaries. A clinic shown results but not summaries sees which consultation each result came from (date, clinic, doctor), never the summary.
  - The patient can change the choice later. Choosing nothing is refused; to share nothing, the patient revokes access.
  - The private note is never shareable, whatever is chosen.
- **Fees.**
  - Each clinic sets its first-visit (كشف) and follow-up (إعادة) fee.
  - The fee is recorded when the doctor finalises.
  - The front desk marks it paid and issues a numbered receipt.
  - Fees are never shared with another clinic.
- **Screens for each role.**
  - A dashboard for each role.
  - Reports: takings, patients seen, and missed follow-ups.
  - Blocked time for leave (removed in round four; see below).
  - Every appointment move is recorded with its reason.
  - A notification centre with an unread count.
- **Self-service.**
  - The clinic administrator adds staff logins and sets the clinic's specialty and fees. The specialty comes from a controlled list, also used for doctors and referrals.
  - A patient can find clinics by specialty.
  - A patient can download their record as a PDF, through the browser's "Save as PDF".
  - Anyone can reset a forgotten password by email (simulated on screen in the demonstration).
  - The platform admin sees an append-only audit trail of changes.
- **US-5.4 (no code needed).** *As a patient, when a clinic asks to see my record, I want to approve or reject that request myself, so that no clinic sees my history without my say.* A clinic that enters a valid code creates only a pending request. It sees nothing until the patient approves in the app (`maak_decide_request`, which only that patient can run). The patient can revoke at any time.
- **Operations in the data model.** An operation is a `clinic_order` with `type_code = 'operation'` and a `performed_on` date. It is not a separate table.

## Look and layout

- **Design tokens.** Spacing scale `--sp-1` to `--sp-7`, type scale `--text-xs` to `--text-2xl` (all rem), `--radius-lg` and `--shadow-card`, in `public/shared.css`.
- **Every screen** opens with a title, a one-line description and its main action, in English and Arabic.
- **Clinic sidebar.** The product name with the portal ("Doctor portal" / "Front desk portal"), a card with the user's initials, name and specialty, the sections, and sign out at the bottom.
- **Top bar.** The clinic name, the language switch, the notification bell with its unread count, and an account menu that holds "Change password".
- **Dashboard tiles.** A label with an icon, the number, and one line of context; one column on a phone.
- Layout uses logical properties only, so Arabic mirrors. Checked at 1280px and 390px in both languages, with axe and the keyboard.

## Gaps closed after using the app (brief §11–§13)

- **Patient home.** Four actions (share my record, my prescriptions, call to book a follow-up, find a clinic), a month calendar marking appointments and follow-ups due, and the selected day's list under it.
- **Patient record.**
  - A header with the name in both scripts, age, sex, record number, national ID, phone and home clinic.
  - A type filter (visits, prescriptions, lab tests, imaging, ECG and echo, operations) with a count on each. Each group has a sticky heading.
  - The filter is in the address (`#/record?f=lab`), so it survives a reload.
- **One colour and one icon per record type**, defined once as tokens in `public/shared.css`: visit teal, prescription violet, lab amber, imaging blue, ECG/echo rose, operation slate. They are used on the filter chips, group headings, order rows and dashboard tiles, and always with the label.
- **Clinic locations.** `clinic.address` was added. "Area · address" is shown on visits, appointments, grants, requests and the clinic browser. The seed uses real Cairo districts (Maadi, Heliopolis) with invented street numbers.
- **Front desk.**
  - Where consultations would be, the desk sees a panel explaining that clinical records are visible to doctors only, enforced by the database. The panel also says what the desk can still do.
  - The desk's dashboard shows appointments today, walk-ins waiting, doctors in, and follow-up calls due.
- **Dashboard in three bands.**
  1. Four stat tiles with tinted icon chips.
  2. Today as a timeline strip, one row per doctor, coloured by status, with a line at the current time. The same strip sits above the schedule table.
  3. "Needs attention" and a seven-day bar chart drawn with plain `<div>`s.
- **National ID.** `patient.national_id` is optional and must be 14 digits when given; Arabic-Indic digits are accepted. It is shown on the patient header, and the full number is a fourth search key. A clinic with no access to the patient finds nothing by it (tested).
- **Schema.** These two columns were added with guarded `ALTER TABLE … ADD COLUMN IF NOT EXISTS` in `db.js` (`ADDITIVE`), which runs on every start. `SCHEMA_VERSION` stays `'4'`, so no data is dropped.

## Fixes after the first review

- **The front desk sees allergies only.**
  - Before this fix, the receptionist's screen read the whole clinical profile: conditions, medications and history.
  - Now the `patient_profile` policies admit doctors and the patient only.
  - The desk reads allergies through `maak_profile_allergies()` and records them through `maak_desk_set_allergies()`. Both are `SECURITY DEFINER` functions that return or change the allergy columns and nothing else.
  - A test signs in as the desk and checks that `chronic_conditions`, `current_medications` and `medical_history` appear in no response and no direct SQL result.
- **Allergy status** (`unknown`, `none`, `recorded`).
  - "Not asked" and "asked, none" are no longer the same empty box.
  - `recorded` shows the amber banner naming the allergies.
  - `none` is a plain line in the profile card.
  - `unknown` shows a neutral "Allergies not recorded" banner.
  - Recording `recorded` with no allergy named is refused.
- **Today at a glance.**
  - The strip spans only the hours in use (at least six).
  - Every block is at least 72px wide and shows the time and the first name. A narrow block shows the name on hover or focus.
  - Each status has its own fill and icon: booked is outlined, arrived is sage, completed is solid, did not attend is red.
  - The "now" line is labelled.
- **Demo data.**
  - Twelve background patients (no logins) fill the last 14 days: 3–6 visits a day at Nile, with a Friday dip, and paid fees.
  - Two access requests are waiting on the patient.
  - Four tests are waiting for a result.
- **Empty states.** A "Needs attention" row with nothing in it is not shown. When every row is empty, the card says so, and an empty week says "No visits recorded yet".
- **Smaller fixes.**
  - Doctors' Arabic names are used in Arabic.
  - The patient app's header actions are in an avatar menu.
  - Tighter stat tiles and clearer tile captions.
- **Migrations without a reset.** `SCHEMA_VERSION` stays at 4. Changes since then live in `schema-additive.sql`, which runs at every start and is written to be safe to repeat (`IF NOT EXISTS`, `DROP POLICY IF EXISTS`, `CREATE OR REPLACE`). Existing data is kept.

## Round four

- **Revoking the home clinic now works.**
  - Before: the clinic that registered a patient read their allergies, conditions, medicines and history for ever. The Share screen did not list it, so the patient could not revoke it.
  - Now the Share screen lists the home clinic ("Registered you") with its own Revoke button. Revoking sets `patient.home_access_revoked_at`, and `maak_home()` stops answering true for that clinic.
  - Its doctors then keep only the visits they wrote and the patient's identity, so they can still book and bill. A new code and approval give access back.
  - The fix suggested in the brief was not used: making the home clinic an ordinary grant would have *widened* its access, because any grant shares every other clinic's consultation summaries. The home clinic has never seen other clinics' visits without a code.
  - Test: *revoking the HOME clinic…* in `test/access.test.js`. It checks every doctor and desk route and direct SQL for sentinel values. It fails without the fix (checked by removing the fix).
- **Clinic administrator** (`user_account.is_clinic_admin`, checked by `maak_is_clinic_admin()`; `maak_is_staff()` is unchanged).
  - Whoever applied through `/join` gets the flag when the platform administrator approves the clinic, doctor or front desk.
  - It opens staff (add, deactivate, reactivate, and authorise a colleague's password reset without seeing it), fees setup, reports and takings, and the clinic profile (names, area, address, phone, working hours).
  - It changes **no** clinical permission. A front-desk administrator still sees no consultations; a doctor administrator reads exactly what any doctor at the clinic reads.
  - A deactivated login is signed out at once and cannot sign in; what that person wrote stays.
  - **The platform administrator and the clinic administrator are different people, and neither reads a patient record.** The platform administrator approves clinics. It can no longer create clinic logins: a password it had seen once would be a way into patient records. Each clinic now adds its own staff.
- **Three menus.** Each menu offers only what the database lets that person do.
  - Doctor: Dashboard, Today, My patients, Consultations, Results waiting for me, Follow-ups I ordered, Record access.
  - Front desk: Dashboard, Today, Patients, Check-in & walk-ins, Fees & receipts, Follow-up calls, Access requests, Paper results to attach.
  - Clinic administrator: a separate, labelled *Clinic administration* section with Staff, Fees setup, Reports & takings, Clinic profile.
  - Typing the address of a screen not in your menu takes you back to the dashboard. The server refuses the data in any case.
  - The desk's results screen was kept, renamed *Paper results to attach*: it is the working tray where the desk files paper results (US-7.5). It was not empty.
- **Blocked time removed** (screen, routes and booking check). The `doctor_block` table stays, unused, so no data is erased. On *Today at a glance*, hours outside the clinic's working day are shaded and labelled *Clinic closed*.
- **A hospital in the demo data:** Rawda Specialised Hospital, Manial, Cairo (`facility_type = 'hospital'`).
  - Four doctors (internal medicine and cardiology) and a front desk.
  - Two past visits on Ahmed's record. Ahmed and Rawda see them in full, and Shams (which has a code) sees their summaries.
  - No departments, wards or admissions: a hospital is a facility like any clinic.

## Round three

All schema changes are in `schema-additive.sql`, guarded, with `SCHEMA_VERSION` still 4.
- Nothing already entered is erased or rewritten.
- The reference lists, the order catalogue and the new specialty templates are loaded **when the server starts, into empty tables only**. The live database gets them without a reset.

- **Clinics on a map (patient app).**
  - `clinic.lat` and `clinic.lng` are seeded for the three demo facilities: Maadi, Heliopolis and Manial.
  - Clinic cards (on *Clinics*, the home clinic, visits and grants) show:
    - the name in both scripts and the specialty;
    - `area · address`;
    - the phone number as a `tel:` link;
    - **Directions** and **Call**.
  - Directions is a keyless Google Maps URL (`/maps/dir/?api=1&destination=…`), opened with `rel="noopener noreferrer"` in a new tab.
  - **No Google iframe.** An optional **Show map** button loads an OpenStreetMap embed (`referrerpolicy="no-referrer"`) only after the patient taps it.
  - Checked in a browser: opening any screen sends nothing to a third party. The first outside request is the one the patient chose.
- **Identity on its own screen.**
  - The patient's name in the header is a real `<button>` (*"Ahmed Samir MK-000001 — open profile"*). It opens `#/profile`, which holds the identity card and the clinical profile.
  - `#/record` now starts at the filter chips. There are still four bottom tabs.
- **Picked, not typed: allergies, conditions, medicines.**
  - The drug list is the Egyptian Drug Authority register: 25,070 rows, CC0, from [free757/egyptian-drug-database](https://github.com/free757/egyptian-drug-database). It is vendored in `seed/egyptian-drugs.csv`, and `seed/egyptian-drugs.SOURCE.txt` records the commit. Its Arabic column is a transliteration, shown only as a search alias.
  - There are 224 hand-picked conditions with ICD-10 codes and Arabic labels, and 65 allergens, drug classes first. They are in `reference-clinical.js`.
  - Every picker ends with **"Not in the list — add as text"**.
  - Old typed text is **not** parsed into codes. It is shown as *"recorded before structured entry"*.
  - Who sees what follows the existing rules:
    - The desk reads and adds allergies.
    - Only doctors and the patient read conditions and medicines.
    - The rules are enforced by RLS, through the same rule functions the profile already used.
- **The allergy check (US-3.5)** checks the recorded allergen against the drug's ingredients and class, with a small set of known patterns. It is **not** a licensed interaction database, and the screens say so. Coverage ends where the pattern lists in `reference-clinical.js` end; see *Known limitations*.
  - Ingredients are split on `+` with parenthesised synonyms kept. So Augmentin (amoxicillin + clavulanic acid) matches a penicillin allergy by class.
  - The doctor can override with a reason, and the reason is stored on the prescription line.
  - Demo: prescribe Augmentin to **Fatma Hassan** (penicillins, moderate) or to **Hanan Fekry** (penicillins, severe: anaphylaxis).
- **Specialty decides what is offered, never what is allowed (§5).**
  - `order_catalogue` has 51 real items in English and Arabic. `catalogue_specialty` links each to the specialties that order it.
  - The order section of the consultation shows three groups: **Common in *(my specialty)***, **General**, then **Search all tests** over the whole catalogue. A test that is not listed can still be typed.
  - Each doctor's consultation loads their own specialty's template. New templates were added for internal medicine, paediatrics, dermatology, and obstetrics and gynaecology.
  - Demo: sign in as `dr.tamer@nile-clinic.example` (dermatology) and open a consultation. The order section offers skin biopsy and patch test. As `dr.hesham@shams-cardio.example`, the same screen offers echo and Holter.
- **A clinic that looks like a Tuesday (§4).**
  - The background data is generated by `seed-demo.js` from name lists, with a fixed random seed. It is inserted in batches.
  - Nile now has about 70 patients, five doctors and two front desks.
  - There are eight weeks of visits on quarter-hour times, with doctors' sessions, gaps, and a quiet Friday.
  - The awkward cases are all present:
    - a patient with four conditions and six medicines;
    - a severe penicillin allergy;
    - a 6-year-old with the paediatrician;
    - an 80-year-old with two years of visits;
    - two *Mohamed Ali*s with different dates of birth;
    - a mother and son sharing a phone;
    - another adult without a national ID;
    - a patient who revoked Shams;
    - someone with the dermatologist right now;
    - two walk-ins today;
    - two did-not-attends this week.
  - Orders cover every state, and unpaid fees are spread across the weeks.
  - Follow-ups are due today, overdue (open and no answer) and done.
  - Access requests: 2 pending, 1 approved two days ago, 1 revoked.
  - The six patients with logins keep their stories.
- **Size.** After the seed, the database is about **22 MB**. `drug_ref` is about 10 MB of that, and the images under 0.3 MB. That is far below the 1 GB free Render instance.

**Where the brief's premise did not hold, and what was done instead**
- **Matching the class text alone misses penicillins.** The register files benzathine penicillin under plain "ANTIBIOTIC", and another penicillin under the misspelling "PENCILLIN". The check therefore also matches ingredient stems (`-cillin`).
- **A prefix search on `search_key` alone cannot find Augmentin by typing "amox".** An `ingredient_key` column was added to `drug_ref` to make that work.
- **One rule function per rule.** Allergies follow one rule and conditions and medicines another. Each rule is a single function, used both by the older profile functions and by the new tables' policies, so the two can never disagree.
- **Coordinates exist only for clinics that exist.**
  - The seed has three facilities (Maadi, Heliopolis, Manial). Inventing clinics in Nasr City, Zamalek, Dokki, New Cairo and 6th of October only to give them coordinates would add empty facilities.
  - Patients have no address column, so the list of districts has nowhere to go. No column was added for it.
- **The catalogue records an item's default body site** (`default_site`, e.g. "Chest" for a chest X-ray) as well as `needs_site`. Ordering then needs one tap, not a typed body part.
- **`order_type` is a coarse kind of order, not a clinical taxonomy.** It has five values: lab, imaging, ECG, echo, operation. So a patch test or a skin biopsy is filed as *lab*, and an endoscopy as *operation* (read: procedure). What is ordered is named by `order_catalogue`.

## Security defect found in review: account takeover by a visiting clinic

**How it was found.** A review of a screenshot (Figure 2.8) noticed the *Reset password* control in the Patient app card, shown to a clinic the patient had restricted. It was reproduced against the running system at commit `2109808`.

**What happened.** `POST /api/clinic/patients/:id/login` creates or resets a patient's app login and returns the new password once. Both the route and the database function behind it (`maak_issue_patient_login`) asked only whether the clinic *knows* the patient (`maak_knows`: home clinic, or any appointment or visit there). That is the right question for reading a record and the wrong one for issuing credentials:
- Any clinic with a booking or a consultation for the patient could set a new password, read it in plaintext, sign in as the patient, then grant itself everything or revoke other clinics. No grant was needed: in the seed, Rawda knew Ahmed through a booked appointment.
- A grant of any scope, even results-only, was enough to get there: it lets the clinic's doctor write a consultation, after which the clinic "knows" the patient.
- `PATCH /api/clinic/patients/:id` had the same rule, so such a clinic could also change the patient's name, phone, email or national ID. Changing the email alone did not move the login (self-service recovery uses the account's email, not the patient row's), but with the login route it set both.

**The first fix (982f34b)** limited the reset to the home clinic's front desk and administrator. The instructor's rule then replaced it: **every account resets its own password, and any of them can go back to an administrator.** Nobody resets anybody else's.

**The rule as built.**
- **First login only.** `POST /api/clinic/patients/:id/login` now *creates* a patient's first app login, and nothing else. Only the home clinic's front desk or clinic administrator can do it, and only while the patient has not revoked that clinic. Once the patient has a login, every staff account gets 409 `has_login` and no password. Enforced in the route and in `maak_issue_patient_login`. The patient record shows "Only the patient can reset it" in place of a Reset button.
- **Staff too.** The clinic administrator's "New password" for a colleague is gone. The route answers 403 `own_password`, and `maak_reset_staff_password` always refuses.
- **Self-service for everyone (US-7.1).** "Forgot password?" works the same for doctor, front desk and patient. You get a single-use link that expires after 30 minutes, and resetting ends every session. In the demo the link is shown on screen, labelled as a simulation.
- **Escalation (US-7.3, now in scope).** "I cannot use my email" gives the person a reference (e.g. `K7P-3QX`) to read out, and their own page keeps the token.
  - The administrator checks who they are speaking to and types the reference to authorise. Only then does the token work, and the person's page offers "Set my new password".
  - The approver never sees a token or a password: the list shows a name and a time, and the approval response is `{ok: true}`.
  - The clinic administrator approves their own clinic's doctors and front desk. The platform administrator approves patients and clinic administrators. Nobody approves their own request.
- **Contact details.** Only the home clinic edits a patient's name, phone, email or national ID (route and the `patient_edit` policy), so a visiting clinic cannot redirect recovery.

**The tests** (`password 1`–`password 5` in `test/access.test.js`, beside the consent tests):
1. A clinic with results-only consent gets 403, before and after writing its own consultation; so does a clinic with full consent. Refused responses carry no password, no link and no email.
2. A home-clinic doctor gets 403. The home front desk and the clinic administrator get 409 once a login exists. The hand-written SQL call returns `has_login`, and the password hash is unchanged. A clinic administrator cannot set a colleague's password.
3. The home front desk creates a first login for a patient who has none, and the second call is refused.
4. A patient resets their own password: the link works once, expires, and every other session ends.
5. An authorised reset: before approval the token is refused (`awaiting_approval`). The list holds no token or reference. A wrong reference is refused. The approval response has no password or link. The account holder then sets the password. Routing is also checked: Nile's administrator gets Nile's doctor, not Shams's administrator and not the platform; the platform gets patients and clinic administrators.

The fix-failing evidence from the first fix still stands. Without it, the old code returned `{"email":"rana.consent@patient.example","password":"…"}` to a clinic holding results-only consent.

## December: screens for every size, doctor preferences, more specialties, the season's data

**The patient app on any screen.** On a phone it is one column with the tab bar at the bottom, and each filter row in *My record* is a single line that scrolls sideways, so the record starts on the first screen. On a tablet (from 768 px) the column widens and visits sit two to a row. On a computer (from 1024 px) the tabs become a side bar beside the content and the cards fill the width. Nothing scrolls sideways at any width, in English or Arabic.

**My record: two filters that combine.** Above the record sit two rows: **Type** (everything, visits, prescriptions, lab tests, imaging, ECG and echo, operations) and **Specialty** (each specialty that has seen the patient, with a count). Choose one of each, for example *Imaging · Dentistry*. Both are kept in the address (`#/record?f=imaging&s=14`), so a reload keeps them, and one link clears both. The specialty comes from the doctor's current specialty, so it follows a change (below).

**My preferences (doctors).** A new page in the doctor's menu, beside Consultations. The doctor sets, once:
- the usual appointment length (new bookings with them start at it; the front desk can still change it);
- the usual follow-up interval (offered first among the follow-up buttons);
- common complaints and symptoms, common diagnoses, usual advice, and favourite medicines.

Beside that, **What you use most** is counted automatically from the doctor's own finalised consultations of the last year: their most frequent complaints, diagnoses, medicines (with dose and frequency) and tests, plus their usual appointment length and follow-up. *Keep* adds any of these to the doctor's own list. On the consultation screen, **My shortcuts** puts both together (own list first, no repeats): a tap writes a complaint, diagnosis or plan into its field, adds a prescription line or adds a test. Everything stays editable, and Ma'ak still never suggests a dose: a favourite medicine is the doctor's own line, and the doctor checks it for each patient. Preferences are one row per doctor (`doctor_preference`). Row Level Security lets only that doctor write it; colleagues at the same clinic read only the appointment length, for booking.

**A specialty change shows everywhere.** Saving a new specialty under *My details* now redraws the side bar and the account menu at once. The consultation template, the tests offered first, the label on the patient's record and the patient's clinic search all read the specialty from the database, so they follow immediately. The old free-text specialty column is updated in the same database function, so the platform administrator's lists follow too.

**The clinic on the map.** *Clinic profile* has a map (OpenStreetMap through Leaflet, served from this app: free, no key). The clinic administrator drags the pin, clicks the map, searches an address or uses the device's location, then saves. Latitude and longitude are also plain fields, for anyone who cannot use a map. Patients see the new pin and directions straight away. Only the clinic administrator can move it; a solo doctor is their own clinic's administrator.

**More specialties and doctors.** Templates for dentistry, neurology, orthopaedics, ophthalmology and ENT. Nile gains a dentist and a neurologist; Rawda gains orthopaedics, ophthalmology and ENT. Three new clinics join: a dental centre with two dentists, a skin clinic and a neurology clinic, each with a front desk (accounts above).

**The season's data.** Finished consultations on every working day from 1 December, with prescriptions, some tests, vital signs and fees. Today's queue for the new doctors. Bookings to 15 January, busiest in December. Ahmed, Fatma, Nour and Salma each have a story with the new specialists (for example, Ahmed's toothache with the dentist and the root-canal visit booked for 22 December).

**Added to a site in use, not by a reset.** `seed-season.js` runs once when the server starts (marker `season_2026_12` in `maak_meta`), and only on a demo install. It only inserts. It books only into free time: no overlap with any existing appointment of that doctor, and no second appointment for a patient on a day they already have one. It fills each session up to a target, so a doctor who is already busy gets fewer. It does not book patients who are on the front desk's call list. The marker records exactly which appointment, visit and patient ids it added. A local reset (`npm run reset`) applies it as part of the demo data.

## Final polish (before submission)

- **Arabic screens with English notes.** Doctors write in English; on an Arabic screen those notes now keep their own direction, so full stops, dashes and numbers stay where the doctor put them, while the text still lines up with the page. Weight and height units are translated (كجم, سم), and the BMI is labelled in Arabic.
- **Staff list in Arabic.** The clinic administrator's staff page shows each doctor's Arabic name first.
- **Keyboard and screen readers.** Every table that scrolls sideways on a phone can be reached with the keyboard and is named; each prescription table is named with its visit date; the test catalogue's group titles no longer skip a heading level. A full crawl of every screen (four roles, English and Arabic, phone and desktop) reports no accessibility violations.
- **Tests.** The December browser test no longer depends on a password the earlier walk changes, so `npm run test:browser` passes in one run (53 checks).

## Route names in the brief

`POST /api/me/password`, `PATCH /api/appointments/:id/move` and `GET /api/me/record.pdf` are accepted. They map to `/api/auth/password`, `PATCH /api/clinic/appointments/:id` and the printable record page (`/patient/record.html`, saved as PDF by the browser).

## The full journey (about 5 minutes)

1. **Register and book (front desk).**
   - Open `/clinic/` and sign in as Nadia.
   - Go to **Patients → Register patient**. Fill in a name, a phone number and an email, plus an allergy if you like. Click **Register patient**.
   - The patient-app password is shown once. Note it down. The new patient gets a record number such as `MK-000007`.
   - On the patient page, click **Book appointment**. Pick Dr. Mona and a time today.
   - To see the conflict check, try to book Dr. Mona again at an overlapping time. It is refused.
   - **Add walk-in** puts a patient straight into today's waiting queue.
2. **Consult (doctor).**
   - Sign out, then sign in as Dr. Mona.
   - Open the patient and click **New consultation**.
   - Fill in the complaint, examination, diagnosis and plan. Add one or more medicines, each with dose, route, frequency, duration and instructions.
   - Write a **shareable summary** and a **private clinician note**. Pick a follow-up date, for example **2 weeks**.
   - **Save draft** keeps it unfinished. **Finalise and release** locks it.
   - **Print prescription** opens a printable sheet.
3. **Patient sees released information.**
   - Open `/patient/` (a phone works well) and sign in with the new patient's email and password.
   - **Home** shows the written follow-up reminder. **My record** shows the summary and the prescription; it is printable too.
   - The private note is not there.
4. **Code → request → approval.**
   - In the patient app, go to **Sharing → Get an access code**. Six characters appear in large type; the patient shows the screen without needing to speak.
   - In the clinic app, sign in as Dr. Hesham (Shams). Go to **Record access**, type the code and click **Send request to the patient**.
   - The patient app shows the request within a few seconds. Click **Approve**. A dialog lists the five categories, all unticked; tick **Consultation summaries** and **Prescriptions** (for this walk-through) and click **Approve**.
5. **Receiving doctor sees permitted history.** In Shams, open the patient from **Record access** or **Patients**.
   - **Visible:** what the patient ticked. With summaries and prescriptions: Nile's visit date, doctor, shareable summary and prescriptions, marked *Shared from Nile Family Clinic*. A banner names the categories the patient chose.
   - **Hidden:** the private note and Nile's full clinical detail (complaint, examination, diagnosis, plan).
   - The patient's **Who looked at my record** list shows the view.
6. **Revoke → denied.**
   - In the patient app, go to **Sharing**, click **Revoke** next to Shams and confirm.
   - The open Shams page switches to *access revoked* within about 8 seconds.
   - From then on, the API and the database refuse Shams. Shams keeps only the records it wrote itself.
7. **Persistence.** Refresh, sign out and sign in again: everything above is still there, because it is stored in PostgreSQL.

## How security works

Security does not rely on hiding buttons. Every rule is enforced by PostgreSQL itself, and the server checks again.

- **Sign-in.**
  - Passwords are stored as scrypt hashes.
  - Signing in creates a random 256-bit token, sent as `Authorization: Bearer`. The database stores only its SHA-256, and it expires after 14 days.
  - A failed sign-in takes the same time whether or not the email exists.
- **Row Level Security on every request.**
  - Each API request runs in one transaction as the restricted role `maak_app`, with the signed-in user's id set (`SET LOCAL ROLE maak_app; set_config('maak.uid', …)`).
  - Policies in `schema.sql` decide which rows exist for that user.
  - The browser never sends its role or clinic; both come from `user_account` through `SECURITY DEFINER` helper functions.
  - No service key reaches the browser. The database connection string lives only in the server's environment.
- **Clinic isolation.** A clinic sees only:
  - patients registered there;
  - patients it has an appointment, visit or follow-up with;
  - patients who granted it access.

  Front-desk accounts cannot read consultations at all.
- **Private notes are stored separately.**
  - The note lives in `visit_private_note`, with a policy that allows only the clinic that wrote it. There is no path to read it from another clinic or from the patient account.
  - Full clinical detail (`visit_clinical`) is visible only to the writing clinic and the patient.
  - A clinic with a grant reads only the `shareable_summary` and the prescriptions.
- **Drafts.** Drafts stay inside their clinic. A finalised visit can no longer be updated; the database policy forbids it.
- **Codes.** Validation, approval and revocation are `SECURITY DEFINER` database functions:
  - `maak_request_access(code)` checks the format and the rate limit (5 wrong codes per clinic per 15 minutes). It records the attempt, checks that the code exists, is unused and has not expired, consumes it once and creates a pending request.
  - `maak_decide_request(id, approve)` can be run only by that patient. Approving creates the grant.
  - `maak_revoke(clinic)` can be run only by that patient. It ends the grant and rejects any pending request.

  Codes use the alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no O/0/I/1). They come from a cryptographic random source and expire after 10 minutes.
- **Access log.** Each time a clinic opens a record or submits a code, a row is written to `access_log`. The patient sees who did it, from which clinic and when.

The tests check all of this directly, as hand-written SQL run as each role (see *Tested*).

## Database schema

All in `schema.sql`. The application applies and versions it on start.

| Table | Purpose |
|---|---|
| `clinic`, `doctor` | Two clinics, three doctors (English and Arabic names) |
| `patient` | Demographics. `mrn` (`MK-000001`) is unique and generated by the database. `home_clinic_id` is the registering clinic |
| `patient_profile` | Allergy status and allergies (doctors, the patient, and the front desk via two functions); chronic conditions, current medications, history (doctors and the patient only); who updated it last |
| `user_account` | Email, scrypt hash, role (`assistant`, `doctor`, `patient`, `examiner`), and a link to the clinic, doctor or patient. A CHECK makes the role match its links |
| `user_session` | SHA-256 of each sign-in token, and its expiry |
| `appointment` | Booked / checked in / completed / cancelled / did not attend. Walk-in flag, check-in time. A cancellation requires a reason, who cancelled and when |
| `visit` | Consultation header: doctor, clinic, date, draft/final, `shareable_summary`, follow-up date |
| `visit_clinical` | Complaint, examination, diagnosis, treatment plan |
| `visit_private_note` | The private clinician note (separate table, own policy) |
| `prescription` | One row per medicine: drug, dose, route, frequency, duration, instructions |
| `follow_up` | Due date, reason; contact outcome (no answer / reached / declined / rebooked), who called and when, rebooked appointment |
| `access_code` | 6-character code, expiry, used-at / by which clinic, cancelled-at |
| `code_attempt` | Each code submission, for the rate limit |
| `access_request` | Pending / approved / rejected |
| `access_grant` | Active or revoked. A unique index allows only one active grant per patient and clinic |
| `access_log` | Opened record / viewed shared history / requested access |
| `specialty` | The controlled list of specialties, used by `clinic`, `doctor`, `consult_template` and `referral` |
| `order_catalogue`, `catalogue_specialty` | What can be ordered (51 items, English and Arabic), with its kind, default body site, whether every specialty sees it, and which specialties see it first. Reference data: everyone signed in reads it; nobody writes it at runtime |
| `order_type`, `clinic_order` | The coarse kind of order (lab, imaging, ECG, echo, operation — not a clinical taxonomy; *operation* also covers procedures such as endoscopy); one row per order on a visit (urgent flag, body part, instructions, operation date) |
| `order_result` | One result per order (value, report, abnormal), filed by the ordering clinic |
| `order_attachment` | Image bytes (JPEG/PNG, checked by their first bytes), `source` = `clinic` or `patient`, enforced by policy |
| `consult_template`, `template_field` | Pick-lists per specialty that fill the consultation form |
| `visit_vitals`, `referral` | Vital signs; referral to a specialty with a reason |
| `visit_charge`, `receipt` | The fee for a visit (first / follow-up, paid) and its numbered receipt. Readable only by the clinic (and the patient's own receipts) |
| `doctor_block`, `appointment_change` | Blocked time (unused since round four, kept so nothing is erased); each move of an appointment, with who, when and why |
| `notification` | Per-user notifications, written by database triggers |
| `grant_scope` | Which categories a clinic with access may see, when the grant's `scope_mode` is `selected` |
| `password_reset` | SHA-256 of each single-use reset token, 30-minute expiry. No application-role access at all |
| `audit_event` | Who inserted, changed or deleted which row, written by triggers on 18 tables; updates and deletes are refused |

**Double booking.** Booking takes a per-doctor transaction lock (`pg_advisory_xact_lock`), then checks for overlapping open appointments inside the same transaction. Two simultaneous bookings for one doctor cannot both succeed. Walk-ins join the queue without a slot.

## Run it on a laptop

Requires Node.js 20 or newer. No database server is needed: without `DATABASE_URL`, Ma'ak uses embedded PostgreSQL (PGlite) and keeps its data in `data/`.

```bash
npm install
```

```bash
npm start
```

Open http://localhost:3000/. The demo data loads on the first start. **Reset demo data** in `/db` (or `npm run reset`) restores it.

To use a real PostgreSQL server instead, set `DATABASE_URL=postgresql://…` before `npm start`.

## Deploy for free: Vercel (Hobby) + Neon (Free)

Neither service needs a credit card, and nothing here uses a paid feature.

**1. Database: Neon.**
1. On [neon.tech](https://neon.tech), open your project (or create one named `maak`; the default region is fine).
2. Click **Connect**. Leave **Connection pooling** on, and copy the connection string. It starts with `postgresql://`.

Supabase Free works the same way: use **Project Settings → Database → Connection string (Transaction pooler)**.

**2. App: Vercel.**
1. On [vercel.com](https://vercel.com), sign up with GitHub (Hobby plan).
2. Click **Add New… → Project** and import the `maak` repository.
3. Leave **Framework Preset** on **Other**, and leave the build and output settings empty. Vercel serves `public/` and runs `api/index.js` as a function.
4. Open **Environment Variables** and add:
   - **Name:** `DATABASE_URL`
   - **Value:** the connection string from Neon
5. Click **Deploy**. The first request creates the tables and loads the demo data, which can take a few seconds.

The address looks like `https://maak-xxxx.vercel.app`. The links to give are:

| Part | Link |
|---|---|
| Home | `https://maak-xxxx.vercel.app/` |
| Clinic app | `/clinic/` |
| Patient app | `/patient/` |
| Back end | `/api` |
| Database | `/db` |

Optional: to hide the demo-account buttons, set `DEMO_ACCOUNTS=0`.

## Or deploy on Render

`render.yaml` describes a Render web service plus a Render PostgreSQL database (`npm ci`, `npm start`, health check `/api/health`, `DATABASE_URL` wired automatically). Open https://render.com/deploy?repo=https://github.com/mariamelbadrii/maak, or push to a service already created from it. On first start the server creates the tables and loads the demo data. Free Render web services sleep after 15 minutes idle (the first request then takes about a minute) and a free Render database expires after 30 days.

## Tested

**API and database:** `npm test` (`test/access.test.js`), over real HTTP. It passes on embedded PostgreSQL and on PostgreSQL 16 (`TEST_DATABASE_URL=… npm test`).

- **Sign-in.** A wrong password, a forged token, the examiner account in the apps and a patient account in the clinic app are all refused. Logout ends the session.
- **The whole journey.** Register → book → overlapping booking refused → front desk cannot write or read consultations → draft is not visible to the patient → finalise → a final visit cannot be edited → the patient sees summary, prescriptions and reminder, never the private note → code → single use → a pending request gives no access → approve, naming categories → Shams sees the summary and prescriptions but not the private note or diagnosis → revoke → Shams sees only its own visit → data persists for a new session.
- **Direct database checks (Row Level Security).** These are hand-written SQL run as each user:
  - A patient sees only themself and no private notes.
  - Front desk reads no consultations and cannot read sessions.
  - Shams reads no Nile private notes.
  - A clinic cannot insert a grant for itself.
- **Codes.** After 5 wrong codes the clinic is locked out (HTTP 429). An expired code is refused.
- **Appointments.** Cancelling needs a reason and records who cancelled. A freed slot can be booked again; a cancelled appointment cannot be rescheduled. A walk-in joins the queue. The overdue follow-up is listed; outcome and rebooking work. Another clinic cannot touch the appointment.
- **Explorer.** It is examiner-only and read-only, and never shows password hashes or tokens. "Run as" applies RLS.
- **Round three.**
  - The desk reads coded allergies but no condition or medication rows, through the API and by direct SQL.
  - A clinic without a grant reads none of the three tables.
  - Augmentin is caught by class for a moderate and a severe penicillin allergy; Panadol is not flagged.
  - Prescribing with an override succeeds, and the reason is stored.
  - Specialty catalogue and templates: dermatology versus cardiology versus GP, search across the whole catalogue, and no catalogue for the desk.
  - The demo cases from §4 are present.
  - Browser: the record starts at the chips; the header name is a labelled button that opens the profile; the dermatologist's catalogue and template show, and an echo can still be ordered. axe passes on each screen.
- **Version 4.**
  - A clinic the patient shared with sees the orders, results and images, but never the clinical note.
  - After a revoke, that clinic cannot fetch the image bytes, nor the allergies and medicines.
  - The front desk gets 403 or nothing from every order, result and image route, and reads none of those tables.
  - An image's source (`clinic` or `patient`) cannot be forged in either direction.
  - With a scope of only "visits", prescriptions, orders, results and the profile are hidden. All five categories is stored as `scope_mode = 'all'`.
- **Consent.** Six tests beside the private-note (SENTINEL) test:
  - A results-only grant returns results and, checked one by one, no visit summaries, no prescriptions and no profile, both through the API and through the doctor's own SQL.
  - Approving with no categories is refused, and no grant row exists afterwards. The old two-argument database function cannot approve either.
  - `scope_mode = 'selected'` with no `grant_scope` rows returns nothing, not even the patient's name.
  - A `legacy_full` grant still returns the whole record.
  - Scope is in force on the first read after approval.
  - Revoking a scoped grant leaves the clinic only what it wrote itself.
  - A reset link works once, expires, and signs out every session.
  - Also tested: drug warnings, fees and receipts, notifications, the clinic administrator adding and deactivating staff, appointment history, and the audit trail being append-only.

**December tests** (`Dec 1`–`Dec 4` in `test/access.test.js`):
- **Preferences.** A doctor saves their own (trimmed, without repeats; a length from the list only). The front desk reads the usual length for booking but cannot read or write anyone's lists. At the database, Dr. Karim can neither change Dr. Mona's row nor insert one for another doctor. Another clinic's desk sees none of Nile's.
- **Specialty.** Dr. Karim changes to neurology: his account, the old text column, his template, his order list, the patients' clinic search and the label on Fatma's record all follow; an unknown specialty is refused, and the front desk cannot set one.
- **Location.** Only the clinic administrator moves the pin; patients see the new place; impossible or half coordinates are refused.
- **Season data.** Recorded as done; a second start adds nothing and changes no row; nothing it booked overlaps another appointment of the same doctor; the new doctors sign in to their specialty's template; hundreds of December consultations and bookings weeks ahead.

On a copy of the live database's shape (seeded by the previous release, plus a booking standing in for one the instructor made), starting this release added the season and left every earlier appointment byte-for-byte unchanged (same checksum); a restart added nothing.

**Browser and accessibility:** `npm run test:browser` runs `test/browser-journey.js`, `test/browser-v4.js` and `test/browser-dec.js` (the December screens: patient app on desktop, tablet and phone, the two record filters, preferences, consultation shortcuts, the map, a specialty change, Arabic on a desktop; each scanned with axe-core for WCAG 2.2 AA).

The second script walks the version 4 demo:

1. Dr. Hesham sees Ahmed's orders, results and images from both clinics.
2. Ahmed revokes Shams, and the Nile items disappear for Shams.
3. Ahmed issues a new code, Shams redeems it, Ahmed approves, and everything comes back.
4. The front desk attaches a result without seeing the consultation.
5. A consultation with an order, a result and a photo.
6. Reports, the reset flow, the audit trail, Arabic, and phone width.

It runs axe on 22 more screens. Result: **0 violations**.

`test/browser-journey.js` drives the same journey through the real UI in Chromium, as three separate users. It also runs **axe-core against WCAG 2.0/2.1/2.2 A and AA** on 13 screens:

- sign-in;
- schedule;
- patient record (front desk and doctor);
- follow-ups;
- consultation form;
- record access;
- patient home, record and sharing;
- the shared record in Arabic (RTL);
- the printed prescription.

Result: **0 violations**.

Checked by hand or by script, beyond axe:

- **Keyboard.** Every action works with a keyboard alone. Focus is always visible (3 px outline). A skip link is the first item. Dialogs are native `<dialog>`: focus moves in, Esc closes, and focus returns to the button that opened them. After navigation, focus moves to the page heading.
- **Reflow and zoom.**
  - At 320 px wide (equal to 400% zoom) and at 640 px (200% zoom), no page scrolls sideways. Only wide data tables scroll inside their own box.
  - All sizes are in `rem`, so the browser's text-size setting enlarges everything.
  - The patient app also reflows at 200% text size on a 320 px phone.
- **Not by colour alone.** Every status tag carries its word and usually an icon. The private note has a lock icon and a label. Errors carry an icon and text, and the field is marked `aria-invalid`.
- **Contrast.** The primary colour `#11685E` on white is about 6.6:1; body text `#172C29` is about 14.7:1; every text colour pair used is at least 6.6:1.
- **Screen readers.**
  - Landmarks are header, nav, main and aside.
  - Data tables have header cells.
  - Status messages use `role="status"` / `aria-live`, and errors use `role="alert"`.
  - The access code is read character by character, and the time left is announced each minute.
  - In Arabic, `lang="ar"` and `dir="rtl"` are set on the page, and clinical free text keeps its own direction.
- **Communication.** The patient presents the access code on screen, without speaking. Reminders are written in the app, with the clinic's phone number.

Not done: a session with a real screen-reader user. Automated tools and the checks above do not replace that.

## Known limitations

- **Map tiles and address search need the internet.** The map is OpenStreetMap's free tile service and the address search is OpenStreetMap's free geocoder (Nominatim), asked only when the administrator presses Search. Both are for light use under OpenStreetMap's usage policies. Without them, the latitude and longitude fields still work.
- **"What you use most" counts exact text.** Two complaints written differently count separately. It reads the doctor's own finalised consultations only, never anyone else's.
- **Season bookings that pass.** The season data was written on the day it was added. A booking from it whose day has passed stays *booked* until the front desk marks it, as it would in a real clinic.
- **Images are stored in the database** (`BYTEA`, 3 MB each, reduced on the phone before upload). That suits a demo; a real deployment would use object storage.
- **Password reset.** There is no mail server. The reset link is shown on screen and labelled "in production this is emailed". This works only while demo accounts are enabled. It is never offered for admin or examiner accounts. The link works once, for 30 minutes, and resetting signs out every session. Someone who cannot use their email asks an administrator, who authorises with the reference they read out and never sees the password or link.
- **PDF.** "Download my record" opens a printable page; the browser's "Save as PDF" makes the file. This keeps Arabic text shaped correctly without a server-side PDF library.
- **Session tokens.** Tokens are kept in the browser's `localStorage`. An HttpOnly cookie would be stronger against cross-site scripting. The risk is reduced because every page escapes all user text before display.
- **Reminders.** They appear only inside the app; there is no SMS, email or push (out of scope). The patient sees them when they open the app.
- **Language.** Clinical free text appears exactly as the clinician typed it and is not translated (out of scope). The interface is fully bilingual.
- **Time zone.** It is fixed to Africa/Cairo for all clinics.
- **Account management.** The clinic administrator adds and deactivates its own staff. Every account resets its own password; administrators only authorise. How a patient's first login is issued (a password shown once at the desk) is unchanged, pending the instructor's answer on 9 December.
- **Revocation in an open page.** The API refuses access at once after a revoke. A Shams page that is already open notices within about 8 seconds.
- **Free hosting.** The free Neon database pauses when idle, so the first request after a pause can take a few seconds.
- **Prescriptions.** A line can be picked from the Egyptian drug register or typed. The allergy warning checks the recorded allergen against the drug's ingredients and class, using a small hand-written set of known patterns. That covers 16 drug classes (penicillins, cephalosporins, carbapenems, sulfonamides, NSAIDs, salicylates, macrolides, quinolones, tetracyclines, aminoglycosides, opioids, iodinated contrast, amide local anaesthetics, ACE inhibitors, nitroimidazoles, aromatic anticonvulsants) and 23 single drugs, and nothing outside those lists. An allergy typed as text, and the 90-day duplicate warning, are word matches. None of this is an interaction check. Ma'ak never suggests a dose. The seed uses common adult regimens for illustration only.
- **Grants made before the consent fix.** `access_grant.scope_mode` says what a grant shares: `all`, `selected` (only the `grant_scope` rows; none means nothing), or `legacy_full` for grants that existed before the column. A `legacy_full` grant behaves as before: no rows means the whole record. New grants are never `legacy_full`: the column defaults to `selected` and a trigger refuses it. The patient turns a legacy grant into an explicit one by saving its scope once.
- **What "results" carries.** A result is meaningless without the test it answers, so a clinic shown results also sees the order line of each order that has a result. Orders still waiting for a result need "tests ordered".
- **Out of scope:** offline sync, OCR, AI, telemedicine, insurance, payments, pharmacy, labs, analytics, native apps, interoperability.

## Project layout

```
schema.sql            tables, constraints, Row Level Security policies, secured database functions
schema-additive.sql   changes after version 4, re-run safely at every start (no data loss)
db.js                 PostgreSQL (pg) or embedded PGlite; per-request "run as user" transactions; migrations
auth.js               password hashing, sessions
server.js             Express REST API, landing page, API index
clinical.js           version 4 routes: orders, results, images, fees, reports, notifications, sharing scope, resets
seed-reference.js     specialties, order types, consultation templates
seed/media/           generated demo images (scripts/make-demo-media.js); not real patients
explorer.js           /db read-only explorer with "run as user"
seed.js, time.js      fictional demo data; clinic-time date helpers
seed-season.js        December season: new specialties, doctors and clinics, consultations and bookings (added once, additively)
public/vendor/leaflet Leaflet 1.9.4 (BSD-2-Clause), self-hosted for the clinic map
api/index.js          Vercel serverless entry point (vercel.json routes to it)
public/shared.*       design system (colours, type, components), i18n engine, helpers
public/i18n.js        English and Arabic interface text
public/clinic/        clinic app (more.js: version 4 screens), printable prescription and receipt
public/patient/       patient app
public/fonts/         IBM Plex Sans Arabic (Latin + Arabic), self-hosted
test/                 API/database tests and the browser + accessibility journey
```

**Stack.** Node.js, Express 5 and PostgreSQL. The front end is plain JavaScript ES modules with no build step. The typeface is IBM Plex Sans Arabic, and the icons are Lucide (inline SVG).
