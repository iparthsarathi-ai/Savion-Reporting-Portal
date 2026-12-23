export const schema = `
            CREATE TABLE IF NOT EXISTS roster_state (id INTEGER PRIMARY KEY CHECK(id=1), pan_key BLOB NOT NULL);
            CREATE TABLE IF NOT EXISTS roster_profiles (id TEXT PRIMARY KEY, profile TEXT NOT NULL, pan BLOB);


            CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, actor TEXT NOT NULL, expires INTEGER);
            CREATE TABLE IF NOT EXISTS named_admin_codes (
                employee TEXT PRIMARY KEY, pan BLOB UNIQUE NOT NULL, salt BLOB NOT NULL, digest BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS admin_sessions (
                token TEXT PRIMARY KEY REFERENCES sessions(token) ON DELETE CASCADE, employee TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sign_in_codes (
                account TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, pan BLOB
            );
            CREATE TABLE IF NOT EXISTS birth_date_logins (
                employee TEXT PRIMARY KEY, salt BLOB NOT NULL, digest BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS reporting_groups (
                name TEXT PRIMARY KEY COLLATE NOCASE, employees TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS employee_towns (
                employee TEXT, category TEXT, town TEXT, PRIMARY KEY(employee, category, town)
            );
            CREATE TABLE IF NOT EXISTS sign_in_attempts (source TEXT NOT NULL, timestamp INTEGER NOT NULL);
            CREATE INDEX IF NOT EXISTS sign_in_attempt_time ON sign_in_attempts(timestamp);
            CREATE TABLE IF NOT EXISTS alternate_email (
                email TEXT PRIMARY KEY, employee TEXT NOT NULL, status TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS access_review_notes (
                email TEXT PRIMARY KEY, note TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS onboarding (
                employee TEXT PRIMARY KEY, review TEXT NOT NULL, confirmed_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS profile_photos (
                employee TEXT PRIMARY KEY, type TEXT NOT NULL, contents BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS days (
                employee TEXT, day TEXT, started TEXT, ended TEXT, claim TEXT, leave_record TEXT,
                PRIMARY KEY (employee, day)
            );
            CREATE TABLE IF NOT EXISTS annual_leave (
                employee TEXT, year TEXT, allowances TEXT NOT NULL, PRIMARY KEY(employee, year)
            );
            CREATE TABLE IF NOT EXISTS monthly_loss_of_pay (
                employee TEXT, month TEXT, days REAL, PRIMARY KEY(employee, month)
            );
            CREATE TABLE IF NOT EXISTS payroll_confirmation (
                employee TEXT, month TEXT, confirmed_at TEXT NOT NULL, PRIMARY KEY(employee, month)
            );
            CREATE TABLE IF NOT EXISTS report_drafts (
                employee TEXT, day TEXT, content TEXT NOT NULL, saved_at TEXT NOT NULL,
                PRIMARY KEY (employee, day), FOREIGN KEY (employee, day) REFERENCES days(employee, day)
            );
            CREATE TABLE IF NOT EXISTS report_corrections (
                employee TEXT, day TEXT, reason TEXT NOT NULL, status TEXT NOT NULL, requested_at TEXT NOT NULL,
                PRIMARY KEY (employee, day), FOREIGN KEY (employee, day) REFERENCES days(employee, day)
            );
            CREATE TABLE IF NOT EXISTS profile_review_status (
                employee TEXT PRIMARY KEY, status TEXT NOT NULL, note TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS employee_access (
                employee TEXT PRIMARY KEY, status TEXT NOT NULL, updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS doctor_assignments (
                client_id TEXT PRIMARY KEY, employee TEXT NOT NULL REFERENCES roster_profiles(id),
                name TEXT NOT NULL, location TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS doctor_assignment_employee ON doctor_assignments(employee);
            CREATE TABLE IF NOT EXISTS employee_hierarchy (
                employee TEXT PRIMARY KEY, manager_id TEXT
            );
            CREATE TABLE IF NOT EXISTS files (
                id TEXT PRIMARY KEY, employee TEXT, day TEXT, kind TEXT, name TEXT, type TEXT, contents BLOB,
                FOREIGN KEY (employee, day) REFERENCES days(employee, day)
            );
        `;
