-- ============================================================================
--  Ma'ak (معك) — database schema
--  Matches the submitted ER diagram. Table and column names are exact.
--
--  Conventions
--    * Dates are TEXT 'YYYY-MM-DD'; timestamps are TEXT 'YYYY-MM-DD HH:MM'
--      (or with seconds), in the clinic's local time.
--    * Foreign keys are enforced (PRAGMA foreign_keys = ON in db.js).
-- ============================================================================

CREATE TABLE IF NOT EXISTS clinic (
    clinic_id       INTEGER PRIMARY KEY,
    name            TEXT    NOT NULL,
    area            TEXT,
    phone           TEXT
);

CREATE TABLE IF NOT EXISTS doctor (
    doctor_id       INTEGER PRIMARY KEY,
    clinic_id       INTEGER NOT NULL REFERENCES clinic (clinic_id),
    name            TEXT    NOT NULL,
    specialty       TEXT
);

CREATE TABLE IF NOT EXISTS patient (
    patient_id      INTEGER PRIMARY KEY,
    name            TEXT    NOT NULL,          -- as typed; may be Arabic or English
    name_ar         TEXT,                      -- Arabic form, when known
    phone           TEXT    NOT NULL,
    date_of_birth   TEXT,                      -- 'YYYY-MM-DD'
    sex             TEXT    CHECK (sex IN ('F', 'M')),
    home_clinic_id  INTEGER NOT NULL REFERENCES clinic (clinic_id)  -- clinic that registered the patient
);

CREATE TABLE IF NOT EXISTS appointment (
    appointment_id  INTEGER PRIMARY KEY,
    patient_id      INTEGER NOT NULL REFERENCES patient (patient_id),
    doctor_id       INTEGER NOT NULL REFERENCES doctor  (doctor_id),
    clinic_id       INTEGER NOT NULL REFERENCES clinic  (clinic_id),
    starts_at       TEXT    NOT NULL,          -- 'YYYY-MM-DD HH:MM'
    duration_min    INTEGER NOT NULL DEFAULT 15 CHECK (duration_min > 0),
    reason          TEXT,
    status          TEXT    NOT NULL DEFAULT 'booked'
                    CHECK (status IN ('booked', 'cancelled', 'completed', 'walk_in'))
);

CREATE TABLE IF NOT EXISTS visit (
    visit_id           INTEGER PRIMARY KEY,
    patient_id         INTEGER NOT NULL REFERENCES patient (patient_id),
    clinic_id          INTEGER NOT NULL REFERENCES clinic  (clinic_id),   -- the clinic that WROTE this visit
    doctor_id          INTEGER NOT NULL REFERENCES doctor  (doctor_id),
    visit_date         TEXT    NOT NULL,       -- 'YYYY-MM-DD'
    complaint          TEXT,
    diagnosis          TEXT,
    private_note       TEXT,                   -- NEVER leaves clinic_id (see access.js)
    shareable_summary  TEXT,                   -- what a clinic holding an access grant sees
    follow_up_due      TEXT                    -- 'YYYY-MM-DD' or NULL
);

CREATE TABLE IF NOT EXISTS prescription (
    prescription_id INTEGER PRIMARY KEY,
    visit_id        INTEGER NOT NULL REFERENCES visit (visit_id),
    drug            TEXT    NOT NULL,
    dose            TEXT,
    frequency       TEXT,
    days            INTEGER CHECK (days IS NULL OR days > 0)
);

CREATE TABLE IF NOT EXISTS access_grant (
    grant_id               INTEGER PRIMARY KEY,
    patient_id             INTEGER NOT NULL REFERENCES patient (patient_id),
    code                   TEXT    NOT NULL UNIQUE CHECK (length(code) = 6),
    created_at             TEXT    NOT NULL,
    redeemed_by_clinic_id  INTEGER NULL REFERENCES clinic (clinic_id),     -- NULL until redeemed
    redeemed_at            TEXT    NULL,
    revoked                INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1))
);

-- ----------------------------------------------------------------------------
--  Operational table — NOT in the ER diagram.
--  Records that the front desk ticked a follow-up as "called". It holds no
--  clinical data and only references visit. Remove it (and the tick) if the
--  submitted model must stay at exactly seven entities.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS follow_up_call (
    visit_id        INTEGER PRIMARY KEY REFERENCES visit (visit_id),
    called_at       TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_appointment_clinic_start ON appointment (clinic_id, starts_at);
CREATE INDEX IF NOT EXISTS ix_appointment_patient      ON appointment (patient_id);
CREATE INDEX IF NOT EXISTS ix_visit_patient            ON visit (patient_id, visit_date);
CREATE INDEX IF NOT EXISTS ix_visit_clinic_followup    ON visit (clinic_id, follow_up_due);
CREATE INDEX IF NOT EXISTS ix_prescription_visit       ON prescription (visit_id);
CREATE INDEX IF NOT EXISTS ix_grant_patient_clinic     ON access_grant (patient_id, redeemed_by_clinic_id);
