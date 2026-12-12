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

-- ================================================================ round three §1: clinics on a map
-- Coordinates only. The patient app links to Google Maps (keyless URLs) and shows an OpenStreetMap
-- embed only after the patient taps "Show map": nothing is sent to a third party until they choose to.
ALTER TABLE clinic ADD COLUMN IF NOT EXISTS lat NUMERIC(9,6);
ALTER TABLE clinic ADD COLUMN IF NOT EXISTS lng NUMERIC(9,6);
-- The demo clinics already on a running site get theirs; a clinic someone entered is never touched.
UPDATE clinic SET lat = 29.958410, lng = 31.272870 WHERE lat IS NULL AND moh_licence_no = 'DEMO-MOH-0417';
UPDATE clinic SET lat = 30.087050, lng = 31.330120 WHERE lat IS NULL AND moh_licence_no = 'DEMO-MOH-0932';
UPDATE clinic SET lat = 30.022540, lng = 31.229030 WHERE lat IS NULL AND moh_licence_no = 'DEMO-MOH-1504';

-- ================================================================ round three §3: the coded clinical profile
-- Reference data: read by everyone signed in, written by nobody at runtime (reference-clinical.js loads
-- each table once, when it is empty).
CREATE TABLE IF NOT EXISTS drug_ref (
  drug_id        INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  trade_name     TEXT NOT NULL,
  trade_name_ar  TEXT,          -- a phonetic transliteration: a search alias, not the registered Arabic name
  ingredients    TEXT,          -- scientific_name, as supplied ("AMOXICILLIN+CLAVULANIC ACID")
  drug_class     TEXT,
  route          TEXT,
  search_key     TEXT NOT NULL, -- lower(trade_name || ' ' || ingredients), for prefix search
  ingredient_key TEXT           -- '|amoxicillin|clavulanic acid|': finds Augmentin when "amox" is typed
);
-- Prefix indexes, not pg_trgm: that extension does not exist under PGlite, which runs npm test.
CREATE INDEX IF NOT EXISTS drug_ref_search ON drug_ref (search_key text_pattern_ops);
CREATE INDEX IF NOT EXISTS drug_ref_ar ON drug_ref (trade_name_ar text_pattern_ops);

CREATE TABLE IF NOT EXISTS condition_ref (
  condition_id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  icd10        TEXT,
  label        TEXT NOT NULL,
  label_ar     TEXT NOT NULL,
  search_key   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS allergen_ref (
  allergen_id      INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  kind             TEXT NOT NULL CHECK (kind IN ('drug_class', 'drug', 'food', 'environment', 'other')),
  label            TEXT NOT NULL,
  label_ar         TEXT NOT NULL,
  drug_class       TEXT,        -- '|'-separated terms matched inside drug_ref.drug_class (lower case)
  ingredient_terms TEXT,        -- '|'-separated terms matched against each active ingredient; ^ = starts with
  search_key       TEXT NOT NULL
);
-- Why both columns: the register files benzathine penicillin G under plain "ANTIBIOTIC" and another
-- under "ANTIBIOTIC.PENCILLIN", so a class text match alone would miss real penicillins.

-- The patient's own entries: one row per item. free_text is the way out when a term is not on the list.
CREATE TABLE IF NOT EXISTS patient_allergy (
  id          INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  patient_id  INTEGER NOT NULL REFERENCES patient(patient_id) ON DELETE CASCADE,
  allergen_id INTEGER REFERENCES allergen_ref(allergen_id),
  free_text   TEXT,
  reaction    TEXT,
  severity    TEXT CHECK (severity IN ('mild', 'moderate', 'severe')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (allergen_id IS NOT NULL OR free_text IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS patient_condition (
  id           INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  patient_id   INTEGER NOT NULL REFERENCES patient(patient_id) ON DELETE CASCADE,
  condition_id INTEGER REFERENCES condition_ref(condition_id),
  free_text    TEXT,
  since        TEXT,
  active       BOOLEAN NOT NULL DEFAULT true,
  CHECK (condition_id IS NOT NULL OR free_text IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS patient_medication (
  id          INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  patient_id  INTEGER NOT NULL REFERENCES patient(patient_id) ON DELETE CASCADE,
  drug_id     INTEGER REFERENCES drug_ref(drug_id),
  free_text   TEXT,
  dose        TEXT,
  frequency   TEXT,
  started_on  TEXT,
  active      BOOLEAN NOT NULL DEFAULT true,
  CHECK (drug_id IS NOT NULL OR free_text IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS patient_allergy_p ON patient_allergy (patient_id);
CREATE INDEX IF NOT EXISTS patient_condition_p ON patient_condition (patient_id);
CREATE INDEX IF NOT EXISTS patient_medication_p ON patient_medication (patient_id);
-- The register entry a prescription line was picked from (null when typed).
ALTER TABLE prescription ADD COLUMN IF NOT EXISTS drug_id INTEGER REFERENCES drug_ref(drug_id);

-- The two rules, each written once. The old free-text profile, the two front-desk allergy functions
-- and the three new tables all use them, so "who may see an allergy" cannot drift between them.
--   allergies:                 the patient; any staff member of the home clinic or of a clinic the
--                              patient shared the profile with (the front desk must know before a form or a drip)
--   conditions and medicines:  the patient; doctors of those clinics only
CREATE OR REPLACE FUNCTION maak_may_read_allergies(p INTEGER) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (maak_role() = 'patient' AND p = maak_patient()) OR (maak_is_staff() AND (maak_home(p) OR maak_granted(p, 'profile')))
$$;
CREATE OR REPLACE FUNCTION maak_may_write_allergies(p INTEGER) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT maak_is_staff() AND (maak_home(p) OR (maak_knows(p) AND maak_granted(p, 'profile')))
$$;
CREATE OR REPLACE FUNCTION maak_may_read_profile(p INTEGER) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (maak_role() = 'patient' AND p = maak_patient()) OR (maak_role() = 'doctor' AND (maak_home(p) OR maak_granted(p, 'profile')))
$$;
CREATE OR REPLACE FUNCTION maak_may_write_profile(p INTEGER) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT maak_role() = 'doctor' AND (maak_home(p) OR (maak_knows(p) AND maak_granted(p, 'profile')))
$$;

-- The free-text profile row, restated on the shared rules (same meaning as the policies above).
DROP POLICY IF EXISTS profile_read ON patient_profile;
CREATE POLICY profile_read ON patient_profile FOR SELECT TO maak_app USING (maak_may_read_profile(patient_id));
DROP POLICY IF EXISTS profile_insert ON patient_profile;
CREATE POLICY profile_insert ON patient_profile FOR INSERT TO maak_app WITH CHECK (maak_may_write_profile(patient_id));
DROP POLICY IF EXISTS profile_update ON patient_profile;
CREATE POLICY profile_update ON patient_profile FOR UPDATE TO maak_app USING (maak_may_write_profile(patient_id)) WITH CHECK (maak_may_write_profile(patient_id));
CREATE OR REPLACE FUNCTION maak_profile_allergies(p INTEGER)
RETURNS TABLE (allergy_status TEXT, allergies TEXT, updated_at TEXT, updated_by TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT x.allergy_status, x.allergies, x.updated_at, x.updated_by FROM patient_profile x
  WHERE x.patient_id = p AND maak_is_staff() AND maak_may_read_allergies(p)
$$;
CREATE OR REPLACE FUNCTION maak_desk_set_allergies(p INTEGER, st TEXT, a TEXT, at TEXT, who TEXT) RETURNS BOOLEAN
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF maak_role() IS DISTINCT FROM 'assistant' OR NOT maak_may_write_allergies(p) THEN RETURN false; END IF;
  INSERT INTO patient_profile (patient_id, allergy_status, allergies, updated_at, updated_by)
    VALUES (p, st, a, at, who)
    ON CONFLICT (patient_id) DO UPDATE SET allergy_status = EXCLUDED.allergy_status, allergies = EXCLUDED.allergies,
      updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;
  RETURN true;
END $$;

ALTER TABLE drug_ref ENABLE ROW LEVEL SECURITY;
ALTER TABLE condition_ref ENABLE ROW LEVEL SECURITY;
ALTER TABLE allergen_ref ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_allergy ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_condition ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_medication ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ref_read ON drug_ref;
CREATE POLICY ref_read ON drug_ref FOR SELECT TO maak_app USING (true);
DROP POLICY IF EXISTS ref_read ON condition_ref;
CREATE POLICY ref_read ON condition_ref FOR SELECT TO maak_app USING (true);
DROP POLICY IF EXISTS ref_read ON allergen_ref;
CREATE POLICY ref_read ON allergen_ref FOR SELECT TO maak_app USING (true);

DROP POLICY IF EXISTS pa_read ON patient_allergy;
CREATE POLICY pa_read ON patient_allergy FOR SELECT TO maak_app USING (maak_may_read_allergies(patient_id));
DROP POLICY IF EXISTS pa_insert ON patient_allergy;
CREATE POLICY pa_insert ON patient_allergy FOR INSERT TO maak_app WITH CHECK (maak_may_write_allergies(patient_id));
DROP POLICY IF EXISTS pa_update ON patient_allergy;
CREATE POLICY pa_update ON patient_allergy FOR UPDATE TO maak_app USING (maak_may_write_allergies(patient_id)) WITH CHECK (maak_may_write_allergies(patient_id));
DROP POLICY IF EXISTS pa_delete ON patient_allergy;
CREATE POLICY pa_delete ON patient_allergy FOR DELETE TO maak_app USING (maak_may_write_allergies(patient_id));

DROP POLICY IF EXISTS pc_read ON patient_condition;
CREATE POLICY pc_read ON patient_condition FOR SELECT TO maak_app USING (maak_may_read_profile(patient_id));
DROP POLICY IF EXISTS pc_insert ON patient_condition;
CREATE POLICY pc_insert ON patient_condition FOR INSERT TO maak_app WITH CHECK (maak_may_write_profile(patient_id));
DROP POLICY IF EXISTS pc_update ON patient_condition;
CREATE POLICY pc_update ON patient_condition FOR UPDATE TO maak_app USING (maak_may_write_profile(patient_id)) WITH CHECK (maak_may_write_profile(patient_id));
DROP POLICY IF EXISTS pc_delete ON patient_condition;
CREATE POLICY pc_delete ON patient_condition FOR DELETE TO maak_app USING (maak_may_write_profile(patient_id));

DROP POLICY IF EXISTS pm_read ON patient_medication;
CREATE POLICY pm_read ON patient_medication FOR SELECT TO maak_app USING (maak_may_read_profile(patient_id));
DROP POLICY IF EXISTS pm_insert ON patient_medication;
CREATE POLICY pm_insert ON patient_medication FOR INSERT TO maak_app WITH CHECK (maak_may_write_profile(patient_id));
DROP POLICY IF EXISTS pm_update ON patient_medication;
CREATE POLICY pm_update ON patient_medication FOR UPDATE TO maak_app USING (maak_may_write_profile(patient_id)) WITH CHECK (maak_may_write_profile(patient_id));
DROP POLICY IF EXISTS pm_delete ON patient_medication;
CREATE POLICY pm_delete ON patient_medication FOR DELETE TO maak_app USING (maak_may_write_profile(patient_id));

GRANT SELECT ON drug_ref, condition_ref, allergen_ref TO maak_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON patient_allergy, patient_condition, patient_medication TO maak_app;
GRANT EXECUTE ON FUNCTION maak_may_read_allergies(INTEGER), maak_may_write_allergies(INTEGER),
  maak_may_read_profile(INTEGER), maak_may_write_profile(INTEGER) TO maak_app;

-- Every change to the three is in the audit trail, like the rest of the record.
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['patient_allergy', 'patient_condition', 'patient_medication'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_' || t) THEN
      EXECUTE format('CREATE TRIGGER audit_%s AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION maak_audit(%L)', t, t, 'id');
    END IF;
  END LOOP;
END $$;

-- ===================================================================== round three §5: the order catalogue
-- order_type stays the KIND of order. The catalogue is WHAT is ordered; catalogue_specialty says which
-- specialties order it most, which decides what a doctor is shown first. It never restricts: every
-- doctor may search and order any item, and may still type one that is not in the catalogue.
CREATE TABLE IF NOT EXISTS order_catalogue (
  catalogue_id  INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  type_code     TEXT NOT NULL REFERENCES order_type(code),
  name          TEXT NOT NULL,
  name_ar       TEXT NOT NULL,
  needs_site    BOOLEAN NOT NULL DEFAULT false,
  default_site  TEXT,           -- 'Chest' for a chest X-ray; empty where the doctor must name the part
  is_general    BOOLEAN NOT NULL DEFAULT false,   -- offered to every specialty
  search_key    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS catalogue_specialty (
  catalogue_id INTEGER NOT NULL REFERENCES order_catalogue(catalogue_id) ON DELETE CASCADE,
  specialty_id INTEGER NOT NULL REFERENCES specialty(specialty_id) ON DELETE CASCADE,
  PRIMARY KEY (catalogue_id, specialty_id)
);
CREATE INDEX IF NOT EXISTS catalogue_specialty_s ON catalogue_specialty (specialty_id);
ALTER TABLE order_catalogue ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalogue_specialty ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ref_read ON order_catalogue;
CREATE POLICY ref_read ON order_catalogue FOR SELECT TO maak_app USING (true);
DROP POLICY IF EXISTS ref_read ON catalogue_specialty;
CREATE POLICY ref_read ON catalogue_specialty FOR SELECT TO maak_app USING (true);
GRANT SELECT ON order_catalogue, catalogue_specialty TO maak_app;

-- ===================================================================== consent: the grant says what it is
-- A grant used to mean "everything" when it had no grant_scope rows, so a scope that failed to save
-- shared the whole record. scope_mode now says it outright:
--   legacy_full  made before this column existed; behaves exactly as before (no rows = everything)
--   all          the patient ticked every category
--   selected     only the categories in grant_scope; NO rows means NO access
-- Existing rows take legacy_full from the ADD COLUMN; the default then becomes 'selected', so an insert
-- that forgets the scope shares nothing, and a trigger refuses any new legacy_full grant.
ALTER TABLE access_grant ADD COLUMN IF NOT EXISTS scope_mode TEXT NOT NULL DEFAULT 'legacy_full'
  CHECK (scope_mode IN ('legacy_full', 'all', 'selected'));
ALTER TABLE access_grant ALTER COLUMN scope_mode SET DEFAULT 'selected';

CREATE OR REPLACE FUNCTION maak_no_new_legacy() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.scope_mode = 'legacy_full' THEN
    RAISE EXCEPTION 'a new grant must say its scope (all or selected), not legacy_full';
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'access_grant_no_legacy') THEN
    CREATE TRIGGER access_grant_no_legacy BEFORE INSERT ON access_grant FOR EACH ROW EXECUTE FUNCTION maak_no_new_legacy();
  END IF;
END $$;

-- Does this grant cover category cat? One place for the rule.
CREATE OR REPLACE FUNCTION maak_grant_covers(g INTEGER, mode TEXT, cat TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE mode
    WHEN 'all' THEN true
    WHEN 'selected' THEN EXISTS (SELECT 1 FROM grant_scope s WHERE s.grant_id = g AND s.category = cat)
    WHEN 'legacy_full' THEN NOT EXISTS (SELECT 1 FROM grant_scope s WHERE s.grant_id = g)
                         OR EXISTS (SELECT 1 FROM grant_scope s WHERE s.grant_id = g AND s.category = cat)
    ELSE false END
$$;

-- A live grant that shares at least something. A 'selected' grant with no categories shares nothing,
-- not even the patient's name.
CREATE OR REPLACE FUNCTION maak_granted(p INTEGER) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM access_grant g
                 WHERE g.patient_id = p AND g.clinic_id = maak_clinic() AND g.revoked_at IS NULL
                   AND (g.scope_mode <> 'selected' OR EXISTS (SELECT 1 FROM grant_scope s WHERE s.grant_id = g.grant_id)))
$$;

-- A live grant that covers this category.
CREATE OR REPLACE FUNCTION maak_granted(p INTEGER, cat TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM access_grant g
                 WHERE g.patient_id = p AND g.clinic_id = maak_clinic() AND g.revoked_at IS NULL
                   AND maak_grant_covers(g.grant_id, g.scope_mode, cat))
$$;

-- The visit row carries the shareable summary, so another clinic reads it only under 'visits'.
DROP POLICY IF EXISTS visit_read ON visit;
CREATE POLICY visit_read ON visit FOR SELECT TO maak_app USING (
     (maak_role() = 'doctor' AND clinic_id = maak_clinic())
  OR (maak_role() = 'patient' AND status = 'final' AND patient_id = maak_patient())
  OR (maak_role() = 'doctor' AND status = 'final' AND maak_granted(patient_id, 'visits')));

-- A result is only readable with the name of the test it answers, so under 'results' the order row of
-- an order that HAS a result is readable too. Orders still waiting for a result need 'orders'.
CREATE OR REPLACE FUNCTION maak_order_has_result(o INTEGER) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM order_result r WHERE r.order_id = o)
$$;
DROP POLICY IF EXISTS ord_read ON clinic_order;
CREATE POLICY ord_read ON clinic_order FOR SELECT TO maak_app USING (
     maak_visit_sees(visit_id, 'orders')
  OR (maak_visit_sees(visit_id, 'results') AND maak_order_has_result(order_id)));

-- Without 'visits', a clinic that was shared prescriptions, orders or results still needs to know which
-- consultation each came from: date, clinic and doctor. Never the summary.
CREATE OR REPLACE FUNCTION maak_shared_visit_context(p INTEGER)
RETURNS TABLE (visit_id INTEGER, visit_date TEXT, clinic_id INTEGER, doctor_id INTEGER)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.visit_id, v.visit_date, v.clinic_id, v.doctor_id FROM visit v
  WHERE v.patient_id = p AND v.status = 'final' AND maak_role() = 'doctor' AND v.clinic_id <> maak_clinic()
    AND (maak_granted(p, 'prescriptions') OR maak_granted(p, 'orders') OR maak_granted(p, 'results'))
$$;

-- Writes a grant's scope. all five = 'all'; fewer = 'selected' plus one row each. Empty is refused.
CREATE OR REPLACE FUNCTION maak_write_scope(g INTEGER, cats TEXT[]) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE c TEXT[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT x), '{}') INTO c FROM unnest(coalesce(cats, '{}')) x
    WHERE x IN ('visits', 'prescriptions', 'orders', 'results', 'profile');
  IF cardinality(c) = 0 THEN RETURN 'no_categories'; END IF;
  DELETE FROM grant_scope WHERE grant_id = g;
  IF cardinality(c) = 5 THEN
    UPDATE access_grant SET scope_mode = 'all' WHERE grant_id = g;
    RETURN 'all';
  END IF;
  UPDATE access_grant SET scope_mode = 'selected' WHERE grant_id = g;
  INSERT INTO grant_scope (grant_id, category) SELECT g, x FROM unnest(c) x;
  RETURN 'selected';
END $$;

-- The patient changes the scope of one of their own live grants.
CREATE OR REPLACE FUNCTION maak_set_grant_scope(p_grant INTEGER, cats TEXT[]) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF maak_role() IS DISTINCT FROM 'patient' OR NOT EXISTS (SELECT 1 FROM access_grant g
       WHERE g.grant_id = p_grant AND g.patient_id = maak_patient() AND g.revoked_at IS NULL) THEN
    RETURN 'not_found';
  END IF;
  RETURN maak_write_scope(p_grant, cats);
END $$;

-- Approval names what is shared. The request, the grant and its scope change together or not at all:
-- approving with no categories changes nothing and returns 'no_categories'.
CREATE OR REPLACE FUNCTION maak_decide_request(p_request INTEGER, p_approve BOOLEAN, p_categories TEXT[]) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE r access_request%ROWTYPE; g INTEGER; n INTEGER;
BEGIN
  SELECT * INTO r FROM access_request x WHERE x.request_id = p_request FOR UPDATE;
  IF NOT FOUND OR maak_role() IS DISTINCT FROM 'patient' OR r.patient_id <> maak_patient() THEN RETURN 'not_found'; END IF;
  IF r.status <> 'pending' THEN RETURN 'already_decided'; END IF;
  IF p_approve THEN
    SELECT count(DISTINCT x) INTO n FROM unnest(coalesce(p_categories, '{}')) x
      WHERE x IN ('visits', 'prescriptions', 'orders', 'results', 'profile');
    IF n = 0 THEN RETURN 'no_categories'; END IF;
  END IF;
  UPDATE access_request SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, decided_at = now()
    WHERE request_id = p_request;
  IF p_approve THEN
    SELECT grant_id INTO g FROM access_grant WHERE patient_id = r.patient_id AND clinic_id = r.clinic_id AND revoked_at IS NULL;
    IF g IS NULL THEN
      INSERT INTO access_grant (patient_id, clinic_id, request_id, scope_mode)
        VALUES (r.patient_id, r.clinic_id, r.request_id, 'selected') RETURNING grant_id INTO g;
    END IF;
    PERFORM maak_write_scope(g, p_categories);
  END IF;
  RETURN CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END;
END $$;

-- The old two-argument form cannot say what is shared, so it may only reject.
CREATE OR REPLACE FUNCTION maak_decide_request(p_request INTEGER, p_approve BOOLEAN) RETURNS TEXT
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  SELECT maak_decide_request(p_request, p_approve, NULL::text[])
$$;

REVOKE ALL ON FUNCTION maak_write_scope(INTEGER, TEXT[]) FROM PUBLIC, maak_app;
GRANT EXECUTE ON FUNCTION maak_grant_covers(INTEGER, TEXT, TEXT), maak_order_has_result(INTEGER),
  maak_shared_visit_context(INTEGER), maak_set_grant_scope(INTEGER, TEXT[]),
  maak_decide_request(INTEGER, BOOLEAN, TEXT[]) TO maak_app;

-- ===================================================================== a patient's account belongs to them
-- Issuing a patient's app login used to need only maak_knows(): any clinic with an appointment or visit of
-- its own, including one the patient had shared only results with, could set a new password and take the
-- account. Now: the home clinic only, while the patient has not revoked it (maak_home), and only its front
-- desk or clinic administrator. The patient's self-service reset covers everyone else.
CREATE OR REPLACE FUNCTION maak_issue_patient_login(p_patient INTEGER, p_email TEXT, p_hash TEXT, p_name TEXT) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (maak_is_staff() AND maak_home(p_patient) AND (maak_role() = 'assistant' OR maak_is_clinic_admin())) THEN
    RETURN 'forbidden';
  END IF;
  IF EXISTS (SELECT 1 FROM user_account WHERE lower(email) = lower(p_email) AND patient_id IS DISTINCT FROM p_patient) THEN
    RETURN 'email_taken';
  END IF;
  INSERT INTO user_account (email, password_hash, role, display_name, patient_id)
    VALUES (lower(p_email), p_hash, 'patient', p_name, p_patient)
    ON CONFLICT (patient_id) DO UPDATE SET email = EXCLUDED.email, password_hash = EXCLUDED.password_hash,
                                           display_name = EXCLUDED.display_name;
  RETURN 'ok';
END $$;

-- Identity and contact details (name, phone, email, date of birth, national ID) are kept by the home clinic.
-- A clinic that only knows the patient through a grant, a booking or its own visit reads them, never edits.
DROP POLICY IF EXISTS patient_edit ON patient;
CREATE POLICY patient_edit ON patient FOR UPDATE TO maak_app
  USING (maak_is_staff() AND maak_home(patient_id)) WITH CHECK (maak_is_staff() AND maak_home(patient_id));

-- ===================================================================== every account resets its own password
-- The instructor's rule: the doctor resets the doctor's password, the front desk the front desk's, the patient
-- the patient's, and any of them can go back to an administrator. Nobody resets anybody else's.
--   * A clinic issues a patient's FIRST login only (home clinic, front desk or clinic administrator). Once the
--     patient has a login, no staff account can change it.
--   * The clinic administrator no longer sets a colleague's password.
--   * Escalation (US-7.3): the account holder asks for help and is shown a reference. The approver types that
--     reference to authorise; the token stays with the holder's own browser. The approver never sees a token
--     or a password. Clinic administrators approve their own clinic's doctors and front desk; the platform
--     administrator approves patients and clinic administrators.
ALTER TABLE password_reset ADD COLUMN IF NOT EXISTS via_admin BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE password_reset ADD COLUMN IF NOT EXISTS reference_hash TEXT;

CREATE OR REPLACE FUNCTION maak_issue_patient_login(p_patient INTEGER, p_email TEXT, p_hash TEXT, p_name TEXT) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (maak_is_staff() AND maak_home(p_patient) AND (maak_role() = 'assistant' OR maak_is_clinic_admin())) THEN
    RETURN 'forbidden';
  END IF;
  IF EXISTS (SELECT 1 FROM user_account WHERE patient_id = p_patient) THEN RETURN 'has_login'; END IF;
  IF EXISTS (SELECT 1 FROM user_account WHERE lower(email) = lower(p_email)) THEN RETURN 'email_taken'; END IF;
  INSERT INTO user_account (email, password_hash, role, display_name, patient_id)
    VALUES (lower(p_email), p_hash, 'patient', p_name, p_patient);
  RETURN 'ok';
END $$;

-- Does this patient have an app login? Only for staff who may see the patient; nothing else about the account.
CREATE OR REPLACE FUNCTION maak_patient_has_login(p INTEGER) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT maak_is_staff() AND maak_sees_patient(p) AND EXISTS (SELECT 1 FROM user_account WHERE patient_id = p)
$$;

-- Retired: a clinic administrator setting a colleague's password. Kept so nothing that calls it can succeed.
CREATE OR REPLACE FUNCTION maak_reset_staff_password(p_user INTEGER, p_hash TEXT) RETURNS TEXT
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$ SELECT 'forbidden'::text $$;

-- Help requests a clinic administrator may authorise: their own clinic's doctors and front desk, not other
-- clinic administrators, not themselves. Name and when, never the token or the reference.
CREATE OR REPLACE FUNCTION maak_clinic_resets()
RETURNS TABLE (reset_id INTEGER, display_name TEXT, email TEXT, role TEXT, requested_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.reset_id, u.display_name, u.email, u.role, r.requested_at
  FROM password_reset r JOIN user_account u ON u.user_id = r.user_id
  WHERE maak_is_clinic_admin() AND r.via_admin AND r.approved_at IS NULL AND r.used_at IS NULL AND r.expires_at > now()
    AND u.clinic_id = maak_clinic() AND u.role IN ('doctor', 'assistant') AND NOT u.is_clinic_admin
    AND u.user_id <> maak_uid() AND u.deactivated_at IS NULL
  ORDER BY r.requested_at
$$;

CREATE OR REPLACE FUNCTION maak_clinic_approve_reset(p_reset INTEGER, p_reference_hash TEXT) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE r password_reset%ROWTYPE;
BEGIN
  IF NOT maak_is_clinic_admin() THEN RETURN 'forbidden'; END IF;
  SELECT x.* INTO r FROM password_reset x JOIN maak_clinic_resets() m ON m.reset_id = x.reset_id WHERE x.reset_id = p_reset FOR UPDATE OF x;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF r.reference_hash IS DISTINCT FROM p_reference_hash THEN RETURN 'bad_reference'; END IF;
  UPDATE password_reset SET approved_at = now(), approved_by = maak_uid() WHERE reset_id = p_reset;
  RETURN 'ok';
END $$;

GRANT EXECUTE ON FUNCTION maak_patient_has_login(INTEGER), maak_clinic_resets(), maak_clinic_approve_reset(INTEGER, TEXT) TO maak_app;

-- ===================================================================== doctor preferences (December 2026)
-- A doctor's own shortcuts: the usual appointment length, the usual follow-up interval, and the complaints,
-- diagnoses, advice and medicines they reach for. Frequently used items are NOT stored: they are counted
-- from the doctor's own finalised consultations each time, so they follow what the doctor actually does.
CREATE TABLE IF NOT EXISTS doctor_preference (
  doctor_id        INTEGER PRIMARY KEY REFERENCES doctor(doctor_id) ON DELETE CASCADE,
  default_duration INTEGER NOT NULL DEFAULT 15 CHECK (default_duration IN (10, 15, 20, 30, 45, 60)),
  follow_up_days   INTEGER CHECK (follow_up_days BETWEEN 1 AND 365),
  complaints       TEXT[] NOT NULL DEFAULT '{}',
  diagnoses        TEXT[] NOT NULL DEFAULT '{}',
  advice           TEXT[] NOT NULL DEFAULT '{}',
  medicines        JSONB NOT NULL DEFAULT '[]',     -- [{drug, dose, route, frequency, duration, instructions}]
  show_frequent    BOOLEAN NOT NULL DEFAULT true,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE doctor_preference ENABLE ROW LEVEL SECURITY;
-- Colleagues at the same clinic read it (the front desk books with the doctor's usual length);
-- only the doctor writes their own.
DROP POLICY IF EXISTS pref_read ON doctor_preference;
CREATE POLICY pref_read ON doctor_preference FOR SELECT TO maak_app
  USING (maak_is_staff() AND EXISTS (SELECT 1 FROM doctor d WHERE d.doctor_id = doctor_preference.doctor_id AND d.clinic_id = maak_clinic()));
DROP POLICY IF EXISTS pref_insert ON doctor_preference;
CREATE POLICY pref_insert ON doctor_preference FOR INSERT TO maak_app WITH CHECK (maak_role() = 'doctor' AND doctor_id = maak_doctor());
DROP POLICY IF EXISTS pref_update ON doctor_preference;
CREATE POLICY pref_update ON doctor_preference FOR UPDATE TO maak_app
  USING (maak_role() = 'doctor' AND doctor_id = maak_doctor()) WITH CHECK (maak_role() = 'doctor' AND doctor_id = maak_doctor());
GRANT SELECT, INSERT, UPDATE ON doctor_preference TO maak_app;

-- A specialty change is one change: the controlled id AND the old free-text column (still read by the
-- platform administrator's lists), so nothing anywhere keeps showing the previous specialty.
CREATE OR REPLACE FUNCTION maak_set_my_specialty(p_specialty INTEGER) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF maak_role() IS DISTINCT FROM 'doctor' THEN RETURN 'forbidden'; END IF;
  IF p_specialty IS NOT NULL AND NOT EXISTS (SELECT 1 FROM specialty WHERE specialty_id = p_specialty) THEN RETURN 'not_found'; END IF;
  UPDATE doctor SET specialty_id = p_specialty,
                    specialty = (SELECT label FROM specialty WHERE specialty_id = p_specialty)
    WHERE doctor_id = maak_doctor();
  RETURN 'ok';
END $$;
-- Earlier changes left the free text behind; bring it in line once (idempotent).
UPDATE doctor d SET specialty = s.label FROM specialty s WHERE s.specialty_id = d.specialty_id AND d.specialty IS DISTINCT FROM s.label;

-- The clinic's pin on the map: the clinic administrator moves it (a solo doctor is their own administrator).
CREATE OR REPLACE FUNCTION maak_set_clinic_location(p_lat NUMERIC, p_lng NUMERIC) RETURNS TEXT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT maak_is_clinic_admin() THEN RETURN 'forbidden'; END IF;
  IF (p_lat IS NULL) <> (p_lng IS NULL) OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN RETURN 'bad'; END IF;
  UPDATE clinic SET lat = round(p_lat, 6), lng = round(p_lng, 6) WHERE clinic_id = maak_clinic();
  RETURN 'ok';
END $$;
GRANT EXECUTE ON FUNCTION maak_set_my_specialty(INTEGER), maak_set_clinic_location(NUMERIC, NUMERIC) TO maak_app;
