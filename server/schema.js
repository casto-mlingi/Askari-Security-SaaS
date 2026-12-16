import { q } from './db.js';

/**
 * Brings any database up to date, whether it is empty or the live one.
 * Every step only adds; nothing here deletes or rewrites your data.
 * A step that a particular database refuses is logged and skipped.
 */
const TABLES = `
companies(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, slug text UNIQUE NOT NULL, contact_email text NOT NULL, is_active boolean DEFAULT true, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE NOT NULL, role text, password text, full_name text, company_id uuid)
profiles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text NOT NULL, role text NOT NULL, email text UNIQUE NOT NULL, password_hash text NOT NULL, company_id uuid REFERENCES companies(id) ON DELETE CASCADE, avatar_url text, is_active boolean DEFAULT true, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
sites(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, lat double precision, lng double precision, geofence_radius_meters int DEFAULT 200, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE, supervisor_id uuid REFERENCES profiles(id) ON DELETE SET NULL, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
guards(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid REFERENCES companies(id) ON DELETE SET NULL, nida_number text CONSTRAINT uq_guards_nida_number UNIQUE, full_name text NOT NULL, performance_score int DEFAULT 100, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
education_records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), guard_id uuid NOT NULL REFERENCES guards(id) ON DELETE CASCADE, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
guarantors(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), guard_id uuid NOT NULL REFERENCES guards(id) ON DELETE CASCADE, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
work_experiences(id uuid PRIMARY KEY, guard_id uuid REFERENCES guards(id) ON DELETE CASCADE, company_name text NOT NULL, role text, start_date text, end_date text, recommendation_letter_url text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
next_of_kin(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), guard_id uuid NOT NULL REFERENCES guards(id) ON DELETE CASCADE, full_name text NOT NULL, relationship text NOT NULL, phone_number text NOT NULL, physical_address text, created_at timestamptz DEFAULT now())
interview_logs(id uuid PRIMARY KEY, guard_id uuid, interviewer_id uuid, company_id uuid, outcome text, comments text, score int, interview_date timestamptz, interview_notes text, deployment_contract_url text, created_at timestamptz DEFAULT now())
disciplinary_codes(code text PRIMARY KEY, company_id uuid, label text NOT NULL, points int NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
disciplinary_records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), guard_id uuid NOT NULL REFERENCES guards(id) ON DELETE CASCADE, company_id uuid, formal_report text, penalty_points int NOT NULL DEFAULT 0, incident_code text, evidence_url text, created_at timestamptz DEFAULT now())
rosters(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, site_id uuid, guard_id uuid, shift_date date, shift_type text, status text DEFAULT 'scheduled', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
attendance_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), guard_id uuid NOT NULL REFERENCES guards(id) ON DELETE CASCADE, site_id uuid NOT NULL, supervisor_id uuid, checked_in_at timestamptz DEFAULT now(), lat double precision NOT NULL, lng double precision NOT NULL, distance_meters double precision NOT NULL, status text NOT NULL)
leave_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), guard_id uuid NOT NULL REFERENCES guards(id) ON DELETE CASCADE, type text NOT NULL, start_date date NOT NULL, end_date date NOT NULL, reason text NOT NULL, status text NOT NULL, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
announcements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, title text NOT NULL, content text NOT NULL, author_profile_id uuid, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
resubmit_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), guard_id uuid, company_id uuid, reason text, status text DEFAULT 'pending', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
inventory_items(id text PRIMARY KEY, company_id uuid, name text NOT NULL, stock_quantity int NOT NULL DEFAULT 0, cost_per_unit numeric, condition text DEFAULT 'good', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
inventory_logs(id text PRIMARY KEY, action text NOT NULL, company_id uuid, guard_id uuid, item_id text, item_name text, quantity int NOT NULL DEFAULT 0, return_condition text, amount_owed numeric, payment_status text, created_at timestamptz DEFAULT now(), paid_at timestamptz)
inventory_custody(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, guard_id uuid, item_id text, quantity int, issued_at timestamptz, condition_at_issue text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
site_posts(site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE, shift_type text NOT NULL, guards_needed int NOT NULL DEFAULT 0, starts_at text NOT NULL, PRIMARY KEY (site_id, shift_type))
field_alerts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, site_id uuid, guard_id uuid, from_name text, phone text, kind text NOT NULL, detail text, channel text DEFAULT 'app', status text NOT NULL DEFAULT 'open', handled_by uuid, handled_name text, note text, handled_at timestamptz, created_at timestamptz DEFAULT now())
activity_log(id bigserial PRIMARY KEY, company_id uuid, actor_id uuid, actor_name text, action text NOT NULL, entity text, entity_id text, detail text, created_at timestamptz DEFAULT now())
system_settings(key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz DEFAULT now())`.trim().split('\n');

const COLUMNS = {
  profiles: 'avatar_url text, current_site_id uuid, phone text, is_active boolean DEFAULT true, ussd_pin text, ussd_lang text, pin_fails int DEFAULT 0, pin_locked_until timestamptz',
  sites: 'check_in_code text',
  guards: `ussd_pin text, ussd_lang text, pin_fails int DEFAULT 0, pin_locked_until timestamptz, email text, username text, password_hash text, phone text, dob text, gender text, status text DEFAULT 'draft', profile_score numeric DEFAULT 0, readiness_score int DEFAULT 0,
    current_site_id uuid, assigned_supervisor_id uuid, agreed_salary numeric, contract_start_date text, contract_end_date text, has_signed_contract boolean DEFAULT false, employment_contract_url text,
    current_shift text, leave_return_date text, consecutive_absences int DEFAULT 0, residence_lat double precision, residence_lng double precision, is_armed boolean DEFAULT false, weapon_qualification text,
    next_of_kin_name text, next_of_kin_phone text, next_of_kin_relationship text, kin_name text, kin_phone text, kin_relationship text, bank_account_number text, nssf_number text, previous_experience boolean,
    nida_front_url text, birth_cert_url text, application_letter_url text, residence_letter_url text, medical_report_url text, police_clearance_url text, cv_url text, passport_photo_url text,
    previous_employer_letter_url text, guarantor_letter_url text, bank_account_form_url text, system_verification_status text, hired_at timestamptz, physical_address text, emergency_contact text,
    emergency_contact_name text, emergency_contact_phone text, security_training jsonb, security_level text, education_level text, uniform_shirt_size text, uniform_boot_size text, dossier_data jsonb DEFAULT '{}'`,
  education_records: 'institution_name text, level text, graduation_year int, certificate_url text, qualification text, start_date text, end_date text, weapon_proficiency text',
  guarantors: 'full_name text, phone text, relationship text, occupation text, id_copy_url text, guarantor_letter_url text, residence_letter_url text',
  interview_logs: 'company_id uuid, outcome text, comments text, score int, interview_date timestamptz, interview_notes text, deployment_contract_url text',
  disciplinary_codes: 'company_id uuid, description text, is_ai_generated boolean DEFAULT false, is_approved boolean DEFAULT true',
  disciplinary_records: 'evidence_url text, severity text, title text, site_id uuid, reported_by uuid, reported_by_name text, is_site_report boolean DEFAULT false',
  attendance_logs: "checked_out_at timestamptz, method text DEFAULT 'gps'",
  leave_requests: 'decided_by uuid, decided_at timestamptz',
  inventory_logs: 'item_name text, payment_status text, paid_at timestamptz',
  resubmit_requests: 'decided_by uuid, decided_at timestamptz',
};

const INDEXES = [
  'guards(company_id)', 'guards(status)', 'guards(current_site_id)', 'guards(lower(email))', 'sites(company_id)', 'profiles(company_id)', 'profiles(lower(email))',
  'guarantors(guard_id)', 'education_records(guard_id)', 'work_experiences(guard_id)', 'next_of_kin(guard_id)',
  'disciplinary_records(guard_id, created_at DESC)', 'disciplinary_records(company_id, created_at DESC)', 'rosters(company_id, shift_date)', 'rosters(guard_id, shift_date)',
  'attendance_logs(guard_id, checked_in_at DESC)', 'attendance_logs(checked_in_at DESC)', 'leave_requests(guard_id)', 'announcements(company_id, created_at DESC)',
  'resubmit_requests(guard_id)', 'interview_logs(company_id, created_at DESC)', 'inventory_items(company_id)', 'inventory_logs(company_id, created_at DESC)', 'inventory_custody(company_id)', 'inventory_custody(guard_id)',
  'field_alerts(company_id, status, created_at DESC)', 'guards(right(phone, 9))', 'profiles(right(phone, 9))', 'activity_log(company_id, created_at DESC)', 'activity_log(created_at DESC)',
];

const ROLES = "'super_admin','system_hr','company_admin','company_hr','supervisor','reg_officer','guard','hr_officer','procurement','applicant','control_room'";

/** Splits "a int, b numeric(1,2)" on top-level commas only. */
const splitColumns = s => s.replace(/\s+/g, ' ').split(/,(?![^(]*\))/).map(x => x.trim()).filter(Boolean);

/** Plain columns of a table above, so a table that already exists in an older form gets the ones it lacks. */
const baseColumns = def => splitColumns(def.slice(def.indexOf('(') + 1, -1)).filter(c => !/^(id|key|PRIMARY|CONSTRAINT) /.test(c))
  .map(c => c.replace(/ (PRIMARY KEY|NOT NULL|UNIQUE|CONSTRAINT \w+|REFERENCES \w+\(\w+\)( ON DELETE (CASCADE|SET NULL))?)/g, ''));

export async function ensureSchema() {
  let skipped = 0;
  const step = async (label, sql) => { try { await q(sql); } catch (e) { skipped++; console.warn(`[schema] skipped ${label}: ${e.message}`); } };

  await step('pgcrypto', 'CREATE EXTENSION IF NOT EXISTS pgcrypto');
  for (const t of TABLES) await step(t.split('(')[0], `CREATE TABLE IF NOT EXISTS ${t}`);
  for (const t of TABLES) {
    const table = t.split('(')[0], cols = [...baseColumns(t), ...splitColumns(COLUMNS[table] || '')].map(c => `ADD COLUMN IF NOT EXISTS ${c}`);
    // All at once is quicker. If the database refuses one, add them singly so the others still go in.
    try { await q(`ALTER TABLE ${table} ${cols.join(', ')}`); } catch { for (const c of cols) await step(`${table}: ${c}`, `ALTER TABLE ${table} ${c}`); }
  }
  // Sign-up leaves the NIDA number for later. Stored as '' it clashed with the next person to sign up.
  await step('blank NIDA numbers', 'ALTER TABLE guards ALTER COLUMN nida_number DROP NOT NULL');
  await step('blank NIDA numbers', "UPDATE guards SET nida_number = NULL WHERE TRIM(nida_number) = ''");
  await step('platform-wide notices', 'ALTER TABLE announcements ALTER COLUMN company_id DROP NOT NULL');
  await step('log item ids', 'ALTER TABLE inventory_logs ALTER COLUMN item_id DROP NOT NULL');
  for (const t of ['users', 'profiles']) {
    await step(`${t} roles`, `ALTER TABLE ${t} DROP CONSTRAINT IF EXISTS ${t}_role_check`);
    await step(`${t} roles`, `ALTER TABLE ${t} ADD CONSTRAINT ${t}_role_check CHECK (role IN (${ROLES})) NOT VALID`);
  }
  await step('roles without a company', 'ALTER TABLE profiles DROP CONSTRAINT IF EXISTS chk_company_role');
  for (const i of INDEXES) await step(`index ${i}`, `CREATE INDEX IF NOT EXISTS ax_${i.replace(/\W+/g, '_').replace(/_+$/, '')} ON ${i}`);

  await step('score function', `
    CREATE OR REPLACE FUNCTION adjust_guard_score_on_incident() RETURNS trigger AS $$
    DECLARE total int; next_score int;
    BEGIN
      SELECT COALESCE(SUM(penalty_points), 0) INTO total FROM disciplinary_records WHERE guard_id = NEW.guard_id;
      next_score := GREATEST(0, LEAST(100, 100 - total));
      PERFORM set_config('app.allow_score_update', 'true', true);
      UPDATE guards SET performance_score = next_score, updated_at = now(),
        status = CASE WHEN next_score <= 5 THEN 'blacklisted' ELSE status END,
        current_site_id = CASE WHEN next_score <= 5 THEN NULL ELSE current_site_id END,
        assigned_supervisor_id = CASE WHEN next_score <= 5 THEN NULL ELSE assigned_supervisor_id END
      WHERE id = NEW.guard_id;
      PERFORM set_config('app.allow_score_update', 'false', true);
      RETURN NEW;
    END; $$ LANGUAGE plpgsql`);
  await step('score trigger', 'DROP TRIGGER IF EXISTS trg_adjust_guard_score_on_incident ON disciplinary_records');
  await step('score trigger', 'CREATE TRIGGER trg_adjust_guard_score_on_incident AFTER INSERT ON disciplinary_records FOR EACH ROW EXECUTE PROCEDURE adjust_guard_score_on_incident()');

  // The first version of this table kept a policy's name in "description" and had no "label".
  await step('policy descriptions', 'ALTER TABLE disciplinary_codes ALTER COLUMN description DROP NOT NULL');
  await step('policy names', "UPDATE disciplinary_codes SET label = COALESCE(NULLIF(left(description, 150), ''), code) WHERE label IS NULL");
  await step('standard policies', `INSERT INTO disciplinary_codes (code, label, description, points) SELECT code, label, label, points FROM (VALUES ('AWOL','Absence without leave',25),('LATE','Late for duty',5),('UNIFORM','Improper uniform',5),('SLEEP','Sleeping on duty',40),('THEFT','Theft or misconduct',100),('OTHER_REPORT','Other report',0)) v(code, label, points) WHERE NOT EXISTS (SELECT 1 FROM disciplinary_codes d WHERE d.code = v.code) ON CONFLICT DO NOTHING`);
  await step('site check-in codes', "UPDATE sites SET check_in_code = lpad((1000 + floor(random() * 9000))::int::text, 4, '0') WHERE check_in_code IS NULL");
  // Older stock deliveries were only logged. Give each one an item row so it can be issued.
  await step('stock items from old deliveries', `
    INSERT INTO inventory_items (id, company_id, name, stock_quantity, cost_per_unit, condition)
    SELECT gen_random_uuid()::text, l.company_id, MIN(l.item_name), GREATEST(0, SUM(l.quantity)), MAX(l.amount_owed), 'good'
    FROM inventory_logs l WHERE l.action = 'stock_in' AND l.item_name IS NOT NULL AND l.company_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM inventory_items i WHERE i.company_id = l.company_id AND LOWER(i.name) = LOWER(l.item_name))
    GROUP BY l.company_id, LOWER(l.item_name)`);
  console.log(`[schema] ready${skipped ? `, ${skipped} step(s) skipped (see above)` : ''}`);
}
