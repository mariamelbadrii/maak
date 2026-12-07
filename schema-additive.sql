-- Changes made after schema version 4 went live. This file runs on every start, after schema.sql on a
-- fresh database and on its own otherwise, so every statement here is guarded and safe to repeat.
-- Bumping SCHEMA_VERSION instead would drop every table and erase what the instructor has entered.

-- ---------------------------------------------------------------- §11.1: clinic street address
ALTER TABLE clinic  ADD COLUMN IF NOT EXISTS address TEXT;

-- ---------------------------------------------------------------- §13.2: national ID, optional
ALTER TABLE patient ADD COLUMN IF NOT EXISTS national_id TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_national_id_check') THEN
    ALTER TABLE patient ADD CONSTRAINT patient_national_id_check CHECK (national_id ~ '^[0-9]{14}$');
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS patient_national_id ON patient (national_id);

-- ---------------------------------------------------------------- allergy status
-- "Not asked" and "asked, none" are different facts, and a prescriber needs to know which one is on
-- screen. Only 'recorded' raises a warning.
ALTER TABLE patient_profile ADD COLUMN IF NOT EXISTS allergy_status TEXT NOT NULL DEFAULT 'unknown';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_profile_allergy_status_check') THEN
    ALTER TABLE patient_profile ADD CONSTRAINT patient_profile_allergy_status_check CHECK (allergy_status IN ('unknown', 'none', 'recorded'));
  END IF;
END $$;
-- Rows written before the status existed: a sentence saying there are none becomes 'none'; anything
-- else typed in becomes 'recorded'. Only rows still at the default are touched.
UPDATE patient_profile SET allergy_status = 'none', allergies = NULL
 WHERE allergy_status = 'unknown' AND allergies ~* '^\s*(no known|nkda|none)';
UPDATE patient_profile SET allergy_status = 'recorded'
 WHERE allergy_status = 'unknown' AND coalesce(btrim(allergies), '') <> '';

-- ---------------------------------------------------------------- the clinical profile is for doctors
-- Conditions, medications and history are clinical content: doctors (home clinic, or a clinic the
-- patient shared the profile with) and the patient. The front desk used to read the whole row; it now
-- reads allergies only, through maak_profile_allergies(), because handing over a form is a reason to
-- know about an allergy and not a reason to know a family history.
DROP POLICY IF EXISTS profile_read ON patient_profile;
CREATE POLICY profile_read ON patient_profile FOR SELECT TO maak_app USING (
     (maak_role() = 'patient' AND patient_id = maak_patient())
  OR (maak_role() = 'doctor' AND maak_home(patient_id))
  OR (maak_role() = 'doctor' AND maak_granted(patient_id, 'profile')));
DROP POLICY IF EXISTS profile_insert ON patient_profile;
CREATE POLICY profile_insert ON patient_profile FOR INSERT TO maak_app
  WITH CHECK (maak_role() = 'doctor' AND (maak_home(patient_id) OR (maak_knows(patient_id) AND maak_granted(patient_id, 'profile'))));
DROP POLICY IF EXISTS profile_update ON patient_profile;
CREATE POLICY profile_update ON patient_profile FOR UPDATE TO maak_app
  USING (maak_role() = 'doctor' AND (maak_home(patient_id) OR (maak_knows(patient_id) AND maak_granted(patient_id, 'profile'))))
  WITH CHECK (maak_role() = 'doctor' AND (maak_home(patient_id) OR (maak_knows(patient_id) AND maak_granted(patient_id, 'profile'))));

-- Allergies, for any staff member who could see the profile before. Returns no row otherwise.
CREATE OR REPLACE FUNCTION maak_profile_allergies(p INTEGER)
RETURNS TABLE (allergy_status TEXT, allergies TEXT, updated_at TEXT, updated_by TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT x.allergy_status, x.allergies, x.updated_at, x.updated_by FROM patient_profile x
  WHERE x.patient_id = p AND maak_is_staff() AND (maak_home(p) OR maak_granted(p, 'profile'))
$$;

-- The front desk records allergies (at registration, or when a patient mentions one) and nothing else.
CREATE OR REPLACE FUNCTION maak_desk_set_allergies(p INTEGER, st TEXT, a TEXT, at TEXT, who TEXT) RETURNS BOOLEAN
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF maak_role() IS DISTINCT FROM 'assistant'
     OR NOT (maak_home(p) OR (maak_knows(p) AND maak_granted(p, 'profile'))) THEN
    RETURN false;
  END IF;
  INSERT INTO patient_profile (patient_id, allergy_status, allergies, updated_at, updated_by)
    VALUES (p, st, a, at, who)
    ON CONFLICT (patient_id) DO UPDATE SET allergy_status = EXCLUDED.allergy_status, allergies = EXCLUDED.allergies,
      updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;
  RETURN true;
END $$;

GRANT EXECUTE ON FUNCTION maak_profile_allergies(INTEGER), maak_desk_set_allergies(INTEGER, TEXT, TEXT, TEXT, TEXT) TO maak_app;
