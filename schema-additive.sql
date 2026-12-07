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

-- ---------------------------------------------------------------- revoking the home clinic (round four §5)
-- The home clinic (the one that registered the patient) reads the clinical profile without an
-- access_grant: it never had one, which is also why it cannot see other clinics' visits. Until now the
-- patient had no way to withdraw that, so "revoke a clinic and the record disappears" did not hold for
-- the home clinic's view of allergies, conditions, medicines and history.
--
-- Turning home access into an ordinary grant was considered and rejected: any active grant also shares
-- every other clinic's consultation summaries, so it would have WIDENED what home clinics see. Instead
-- the home arm stays, and the patient can switch it off. maak_home() is used only by the profile
-- policies and the two front-desk allergy functions, so this one column closes all of them.
ALTER TABLE patient ADD COLUMN IF NOT EXISTS home_access_revoked_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION maak_home(p INTEGER) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT maak_clinic() IS NOT NULL AND EXISTS (SELECT 1 FROM patient
    WHERE patient_id = p AND home_clinic_id = maak_clinic() AND home_access_revoked_at IS NULL)
$$;

-- Revoking now covers the home clinic too. That clinic keeps what it wrote (its own visits, by
-- maak_visit_scope 'own') and the patient's identity, so it can still book and bill; nothing else.
-- To share again the patient gives it a code, like any other clinic.
CREATE OR REPLACE FUNCTION maak_revoke(p_clinic INTEGER) RETURNS INTEGER
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE n INTEGER; h INTEGER;
BEGIN
  IF maak_role() IS DISTINCT FROM 'patient' THEN RETURN 0; END IF;
  UPDATE access_grant SET revoked_at = now()
    WHERE patient_id = maak_patient() AND clinic_id = p_clinic AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE patient SET home_access_revoked_at = now()
    WHERE patient_id = maak_patient() AND home_clinic_id = p_clinic AND home_access_revoked_at IS NULL;
  GET DIAGNOSTICS h = ROW_COUNT;
  UPDATE access_request SET status = 'rejected', decided_at = now()
    WHERE patient_id = maak_patient() AND clinic_id = p_clinic AND status = 'pending';
  RETURN n + h;
END $$;

-- ---------------------------------------------------------------- clinic administrator (round four §2)
-- A flag beside the role, not a new role: a doctor stays a doctor for every clinical rule and may also
-- run the business. maak_is_staff() is NOT changed, so no clinical policy widens; the flag only opens
-- the business functions below (staff, fees, clinic profile) and the reports.
-- It replaces clinic_owner, which did the same job but only for doctors (an applicant who was not the
-- director became an "owner" who could manage nothing). clinic_owner is copied once and then unused.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'user_account' AND column_name = 'is_clinic_admin') THEN
    ALTER TABLE user_account ADD COLUMN is_clinic_admin BOOLEAN NOT NULL DEFAULT false;
    UPDATE user_account SET is_clinic_admin = true WHERE clinic_owner AND clinic_id IS NOT NULL;
  END IF;
END $$;
-- A deactivated login cannot sign in; its history (who wrote what) stays.
ALTER TABLE user_account ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ;
-- Working day, HH:MM. The day strip greys the hours outside it.
ALTER TABLE clinic ADD COLUMN IF NOT EXISTS opens_at TEXT;
ALTER TABLE clinic ADD COLUMN IF NOT EXISTS closes_at TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clinic_hours_check') THEN
    ALTER TABLE clinic ADD CONSTRAINT clinic_hours_check CHECK (
      (opens_at IS NULL OR opens_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') AND (closes_at IS NULL OR closes_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
      AND (opens_at IS NULL OR closes_at IS NULL OR opens_at < closes_at));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION maak_is_clinic_admin() RETURNS BOOLEAN
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM user_account WHERE user_id = maak_uid() AND is_clinic_admin
                 AND clinic_id IS NOT NULL AND deactivated_at IS NULL)
$$;
-- Every existing staff and fee function asks maak_is_owner(); it now means "clinic administrator".
CREATE OR REPLACE FUNCTION maak_is_owner() RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT maak_is_clinic_admin()
$$;

DROP FUNCTION IF EXISTS maak_clinic_staff();
CREATE FUNCTION maak_clinic_staff()
RETURNS TABLE (user_id INTEGER, email TEXT, role TEXT, display_name TEXT, is_clinic_admin BOOLEAN, specialty_id INTEGER, syndicate_no TEXT, deactivated_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.user_id, u.email, u.role, u.display_name, u.is_clinic_admin, d.specialty_id, d.syndicate_no, u.deactivated_at
  FROM user_account u LEFT JOIN doctor d ON d.doctor_id = u.doctor_id
  WHERE maak_is_clinic_admin() AND u.clinic_id = maak_clinic() AND u.role IN ('assistant', 'doctor')
  ORDER BY u.deactivated_at NULLS FIRST, u.role DESC, u.user_id
$$;

-- Deactivate or reactivate a colleague's login (not one's own). Their sessions end at once.
CREATE OR REPLACE FUNCTION maak_set_staff_active(p_user INTEGER, p_active BOOLEAN) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT maak_is_clinic_admin() OR p_user = maak_uid() THEN RETURN 'forbidden'; END IF;
  UPDATE user_account SET deactivated_at = CASE WHEN p_active THEN NULL ELSE coalesce(deactivated_at, now()) END
    WHERE user_id = p_user AND clinic_id = maak_clinic() AND role IN ('assistant', 'doctor');
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF NOT p_active THEN DELETE FROM user_session WHERE user_id = p_user; END IF;
  RETURN 'ok';
END $$;

-- The clinic's public profile: what patients see when they look for a clinic, and the working day.
CREATE OR REPLACE FUNCTION maak_set_clinic_profile(p_name TEXT, p_name_ar TEXT, p_area TEXT, p_address TEXT, p_phone TEXT,
                                                   p_opens TEXT, p_closes TEXT) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT maak_is_clinic_admin() THEN RETURN 'forbidden'; END IF;
  UPDATE clinic SET name = p_name, name_ar = p_name_ar, area = p_area, address = p_address, phone = p_phone,
                    opens_at = p_opens, closes_at = p_closes
    WHERE clinic_id = maak_clinic();
  RETURN 'ok';
END $$;

GRANT EXECUTE ON FUNCTION maak_is_clinic_admin(), maak_clinic_staff(), maak_set_staff_active(INTEGER, BOOLEAN),
  maak_set_clinic_profile(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO maak_app;
