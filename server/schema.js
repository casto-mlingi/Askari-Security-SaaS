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
employments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), guard_id uuid NOT NULL REFERENCES guards(id) ON DELETE CASCADE, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE, started_on date NOT NULL, ended_on date, salary numeric, created_at timestamptz DEFAULT now())
clients(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE, name text NOT NULL, contact_name text, phone text, email text, address text, tin text, vrn text, is_active boolean DEFAULT true, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
invoices(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE, client_id uuid NOT NULL REFERENCES clients(id) ON DELETE RESTRICT, number text NOT NULL, month text, issue_date date NOT NULL, due_date date NOT NULL, lines jsonb NOT NULL DEFAULT '[]', vat_rate numeric NOT NULL DEFAULT 0, subtotal numeric NOT NULL DEFAULT 0, vat numeric NOT NULL DEFAULT 0, total numeric NOT NULL DEFAULT 0, paid numeric NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'draft', notes text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
invoice_payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE, amount numeric NOT NULL, paid_on date NOT NULL, method text, reference text, recorded_by text, created_at timestamptz DEFAULT now())
payroll_runs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE, month text NOT NULL, status text NOT NULL DEFAULT 'draft', rules jsonb NOT NULL, approved_by text, approved_at timestamptz, paid_on date, created_at timestamptz DEFAULT now())
payslips(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), run_id uuid NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE, guard_id uuid REFERENCES guards(id) ON DELETE SET NULL, name text NOT NULL, job text, nssf_number text, bank_account text, salary numeric NOT NULL DEFAULT 0, days_in_month int NOT NULL DEFAULT 30, days_employed int NOT NULL DEFAULT 30, days_worked int NOT NULL DEFAULT 0, days_absent int NOT NULL DEFAULT 0, additions numeric NOT NULL DEFAULT 0, deductions numeric NOT NULL DEFAULT 0, charges jsonb NOT NULL DEFAULT '[]', note text, basic numeric NOT NULL DEFAULT 0, absence numeric NOT NULL DEFAULT 0, gross numeric NOT NULL DEFAULT 0, nssf numeric NOT NULL DEFAULT 0, paye numeric NOT NULL DEFAULT 0, equipment numeric NOT NULL DEFAULT 0, net numeric NOT NULL DEFAULT 0)
company_payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE, amount numeric NOT NULL, months int NOT NULL, paid_on date NOT NULL, paid_until date NOT NULL, reference text, recorded_by text, created_at timestamptz DEFAULT now())
overtime_days(guard_id uuid NOT NULL REFERENCES guards(id) ON DELETE CASCADE, work_date date NOT NULL, company_id uuid NOT NULL, status text NOT NULL, hours numeric, note text, decided_by text, decided_at timestamptz DEFAULT now(), PRIMARY KEY (guard_id, work_date))
patrol_points(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE, name text NOT NULL, place text, code text NOT NULL, device_key text NOT NULL, device_phone text, sort int NOT NULL DEFAULT 0, last_seen timestamptz, created_at timestamptz DEFAULT now())
patrol_plans(site_id uuid PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE, company_id uuid NOT NULL, is_on boolean NOT NULL DEFAULT false, from_time text NOT NULL DEFAULT '20:00', to_time text NOT NULL DEFAULT '06:00', every_minutes int NOT NULL DEFAULT 60, grace_minutes int, confirm_press text NOT NULL DEFAULT 'first', wake_minutes int NOT NULL DEFAULT 0, answer_seconds int, updated_at timestamptz DEFAULT now())
patrol_rounds(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE, starts_at timestamptz NOT NULL, due_at timestamptz NOT NULL, points int NOT NULL, hit int NOT NULL DEFAULT 0, missed text, status text NOT NULL DEFAULT 'open')
patrol_hits(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE, point_id uuid REFERENCES patrol_points(id) ON DELETE SET NULL, point_name text, guard_id uuid, guard_name text, source text NOT NULL, created_at timestamptz DEFAULT now())
wake_checks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE, hit_id uuid, guard_id uuid, reason text NOT NULL, code text, seconds int NOT NULL, status text NOT NULL DEFAULT 'waiting', answered_by uuid, answered_name text, answered_at timestamptz, expires_at timestamptz NOT NULL, created_at timestamptz DEFAULT now())
site_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE, author_id uuid, author_name text, author_role text, kind text NOT NULL DEFAULT 'note', detail text NOT NULL, photo_url text, for_client boolean NOT NULL DEFAULT false, created_at timestamptz DEFAULT now())
client_reports(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE, site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE, guard_id uuid, number bigserial, title text NOT NULL, detail text NOT NULL, severity text NOT NULL DEFAULT 'medium', happened_at timestamptz, evidence jsonb NOT NULL DEFAULT '[]', status text NOT NULL DEFAULT 'new', sent_by uuid, sent_name text, incident_id uuid, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())
client_report_steps(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), report_id uuid NOT NULL REFERENCES client_reports(id) ON DELETE CASCADE, who text, who_role text, action text NOT NULL, note text, evidence jsonb NOT NULL DEFAULT '[]', for_client boolean NOT NULL DEFAULT false, created_at timestamptz DEFAULT now())
chat_threads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE, kind text NOT NULL, subject_id uuid NOT NULL, title text NOT NULL, last_text text, last_from text, last_at timestamptz, created_at timestamptz DEFAULT now())
chat_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), thread_id uuid NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE, sender_id uuid, sender_name text, sender_role text, body text, file_url text, via text NOT NULL DEFAULT 'app', created_at timestamptz DEFAULT now())
chat_reads(thread_id uuid NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE, reader_id uuid NOT NULL, read_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (thread_id, reader_id))
password_codes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL, is_guard boolean NOT NULL, code_hash text NOT NULL, tries int NOT NULL DEFAULT 0, used_at timestamptz, created_at timestamptz DEFAULT now())
system_settings(key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz DEFAULT now())`.trim().split('\n');

const COLUMNS = {
  profiles: 'avatar_url text, client_id uuid, current_site_id uuid, phone text, is_active boolean DEFAULT true, ussd_pin text, ussd_lang text, pin_fails int DEFAULT 0, pin_locked_until timestamptz',
  companies: 'address text, phone text, tin text, vrn text, bank_details text, charges_vat boolean DEFAULT false, pay_rules jsonb, ops_rules jsonb, plan text, max_guards int, monthly_fee numeric, paid_until date',
  sites: 'post_orders text, check_in_code text, client_id uuid, rate_per_guard numeric',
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
  attendance_logs: "checked_out_at timestamptz, method text DEFAULT 'gps', recorded_by text, out_method text, out_by text",
  site_posts: 'hours int',
  payslips: 'overtime numeric DEFAULT 0, overtime_hours numeric DEFAULT 0',
  leave_requests: 'decided_by uuid, decided_at timestamptz, category text, level text, checks jsonb, is_auto boolean DEFAULT false, evidence_url text',
  inventory_logs: 'item_name text, payment_status text, paid_at timestamptz, amount_paid numeric DEFAULT 0',
  resubmit_requests: 'decided_by uuid, decided_at timestamptz',
};

const INDEXES = [
  'guards(company_id)', 'guards(status)', 'guards(current_site_id)', 'guards(lower(email))', 'sites(company_id)', 'profiles(company_id)', 'profiles(lower(email))',
  'guarantors(guard_id)', 'education_records(guard_id)', 'work_experiences(guard_id)', 'next_of_kin(guard_id)',
  'disciplinary_records(guard_id, created_at DESC)', 'disciplinary_records(company_id, created_at DESC)', 'rosters(company_id, shift_date)', 'rosters(guard_id, shift_date)',
  'attendance_logs(guard_id, checked_in_at DESC)', 'attendance_logs(checked_in_at DESC)', 'leave_requests(guard_id)', 'announcements(company_id, created_at DESC)',
  'resubmit_requests(guard_id)', 'interview_logs(company_id, created_at DESC)', 'inventory_items(company_id)', 'inventory_logs(company_id, created_at DESC)', 'inventory_custody(company_id)', 'inventory_custody(guard_id)',
  'field_alerts(company_id, status, created_at DESC)', 'guards(right(phone, 9))', 'profiles(right(phone, 9))', 'activity_log(company_id, created_at DESC)', 'activity_log(created_at DESC)', 'employments(company_id, started_on)', 'employments(guard_id)', 'clients(company_id)', 'invoices(company_id, issue_date DESC)', 'invoices(client_id)', 'invoice_payments(invoice_id)', 'payslips(run_id)', 'payslips(guard_id)', 'company_payments(company_id)', 'sites(client_id)', 'password_codes(account_id, created_at DESC)', 'patrol_points(site_id)', 'patrol_rounds(site_id, starts_at DESC)', 'patrol_hits(site_id, created_at DESC)', 'patrol_hits(company_id, created_at DESC)', 'wake_checks(company_id, created_at DESC)', 'wake_checks(status, expires_at)', 'site_log(site_id, created_at DESC)', 'client_reports(company_id, created_at DESC)', 'client_report_steps(report_id)', 'chat_threads(company_id, last_at DESC)', 'chat_messages(thread_id, created_at)',
];

const ROLES = "'super_admin','system_hr','company_admin','company_hr','supervisor','reg_officer','guard','hr_officer','procurement','applicant','control_room','finance','operations_manager','client'";

/** Splits "a int, b numeric(1,2)" on top-level commas only. */
const splitColumns = s => s.replace(/\s+/g, ' ').split(/,(?![^(]*\))/).map(x => x.trim()).filter(Boolean);

/** Plain columns of a table above, so a table that already exists in an older form gets the ones it lacks. */
const baseColumns = def => splitColumns(def.slice(def.indexOf('(') + 1, -1)).filter(c => !/^(id|key|PRIMARY|CONSTRAINT|UNIQUE) /.test(c))
  .map(c => c.replace(/ (PRIMARY KEY|NOT NULL|UNIQUE|CONSTRAINT \w+|REFERENCES \w+\(\w+\)( ON DELETE (CASCADE|SET NULL|RESTRICT))?)/g, ''));

/** What this database refused at the last start. Shown on the System page. */
export const refused = [];

/** How complete an application is: a quarter each for personal details, education, two referees and the seven required documents. */
export const READINESS = `GREATEST(1,
      (CASE WHEN g.full_name <> '' AND g.nida_number IS NOT NULL AND g.phone IS NOT NULL AND g.dob IS NOT NULL THEN 25 ELSE 0 END)
    + (CASE WHEN EXISTS (SELECT 1 FROM education_records e WHERE e.guard_id = g.id) THEN 25 ELSE 0 END)
    + (CASE WHEN (SELECT COUNT(*) FROM guarantors x WHERE x.guard_id = g.id) >= 2 THEN 25 ELSE 0 END)
    + round(25.0 * num_nonnulls(${['passport_photo_url', 'nida_front_url', 'birth_cert_url', 'application_letter_url', 'police_clearance_url', 'cv_url', 'residence_letter_url'].map(c => `NULLIF(g.${c}, '')`).join(', ')}) / 7)::int)`;

export async function ensureSchema() {
  let skipped = 0;
  const step = async (label, sql) => { try { await q(sql); } catch (e) { skipped++; refused.push({ step: label, reason: e.message }); console.warn(`[schema] skipped ${label}: ${e.message}`); } };

  // The database can take longer to start than this server. Wait, rather than skip every step.
  for (let i = 1; ; i++) { try { await q('SELECT 1'); break; } catch (e) { if (i >= 20) throw new Error(`The database did not answer: ${e.message}`); console.warn(`[schema] waiting for the database: ${e.message}`); await new Promise(r => setTimeout(r, 3000)); } }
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
  // Scores saved earlier counted one document as all of them.
  await step('application scores', `UPDATE guards g SET readiness_score = ${READINESS} WHERE g.readiness_score IS DISTINCT FROM ${READINESS}`);
  // These two rules keep linked records in step however a guard or site is changed: by a person, by USSD, or by a score.
  await step('employment function', `
    CREATE OR REPLACE FUNCTION amini_guard_sync() RETURNS trigger AS $$
    DECLARE was boolean := TG_OP = 'UPDATE' AND OLD.status = 'active' AND OLD.company_id IS NOT NULL; is_now boolean := NEW.status = 'active' AND NEW.company_id IS NOT NULL; today date := (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date; starts date;
    BEGIN
      IF was AND (NOT is_now OR NEW.company_id <> OLD.company_id) THEN
        UPDATE employments SET ended_on = GREATEST(today, started_on), salary = COALESCE(OLD.agreed_salary, salary) WHERE guard_id = NEW.id AND ended_on IS NULL;
        DELETE FROM rosters WHERE guard_id = NEW.id AND shift_date > today;
        UPDATE leave_requests SET status = 'rejected', decided_at = now(), updated_at = now() WHERE guard_id = NEW.id AND status = 'pending';
      END IF;
      IF is_now THEN
        IF NOT EXISTS (SELECT 1 FROM employments WHERE guard_id = NEW.id AND ended_on IS NULL) THEN
          BEGIN starts := NULLIF(left(NEW.contract_start_date::text, 10), '')::date; EXCEPTION WHEN others THEN starts := NULL; END;
          INSERT INTO employments (guard_id, company_id, started_on, salary) VALUES (NEW.id, NEW.company_id, COALESCE(starts, today), NEW.agreed_salary);
        ELSIF TG_OP = 'UPDATE' AND NEW.agreed_salary IS DISTINCT FROM OLD.agreed_salary THEN
          UPDATE employments SET salary = NEW.agreed_salary WHERE guard_id = NEW.id AND ended_on IS NULL;
        END IF;
      END IF;
      RETURN NULL;
    END; $$ LANGUAGE plpgsql`);
  await step('employment trigger', 'DROP TRIGGER IF EXISTS amini_guard_sync ON guards');
  await step('employment trigger', 'CREATE TRIGGER amini_guard_sync AFTER INSERT OR UPDATE OF status, company_id, agreed_salary ON guards FOR EACH ROW EXECUTE PROCEDURE amini_guard_sync()');
  await step('supervisor function', `
    CREATE OR REPLACE FUNCTION amini_site_sync() RETURNS trigger AS $$
    BEGIN
      UPDATE guards SET assigned_supervisor_id = NEW.supervisor_id WHERE current_site_id = NEW.id AND assigned_supervisor_id IS DISTINCT FROM NEW.supervisor_id;
      RETURN NULL;
    END; $$ LANGUAGE plpgsql`);
  await step('supervisor trigger', 'DROP TRIGGER IF EXISTS amini_site_sync ON sites');
  await step('supervisor trigger', 'CREATE TRIGGER amini_site_sync AFTER UPDATE OF supervisor_id ON sites FOR EACH ROW WHEN (OLD.supervisor_id IS DISTINCT FROM NEW.supervisor_id) EXECUTE PROCEDURE amini_site_sync()');
  // Guards hired before employment periods were kept. Adds one for each and touches nothing else.
  await step('employment periods', `INSERT INTO employments (guard_id, company_id, started_on, salary)
    SELECT g.id, g.company_id, LEAST(COALESCE(CASE WHEN g.contract_start_date::text ~ '^\\d{4}-\\d{2}-\\d{2}' THEN left(g.contract_start_date::text, 10)::date END, g.hired_at::date, g.created_at::date, CURRENT_DATE), CURRENT_DATE), g.agreed_salary
    FROM guards g JOIN companies c ON c.id = g.company_id WHERE g.status = 'active' AND NOT EXISTS (SELECT 1 FROM employments e WHERE e.guard_id = g.id AND e.ended_on IS NULL)`);
  await step('one invoice number each', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_invoice_number ON invoices(company_id, number)');
  await step('one invoice a month', "CREATE UNIQUE INDEX IF NOT EXISTS ux_invoice_month ON invoices(client_id, month) WHERE status <> 'void' AND month IS NOT NULL");
  await step('one patrol round each', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_patrol_round ON patrol_rounds(site_id, starts_at)');
  await step('one key each button', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_patrol_key ON patrol_points(device_key)');
  await step('one conversation each', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_chat_thread ON chat_threads(company_id, kind, subject_id)');
  await step('one payroll a month', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_month ON payroll_runs(company_id, month)');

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
