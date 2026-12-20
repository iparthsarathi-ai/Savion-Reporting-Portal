# Savion Reporting Portal

Savion Life Sciences Private Limited’s reporting portal runs on the Next.js App Router. Its JavaScript routes handle sign-in, reports, leave, admin reviews, and Excel exports. The browser keeps the existing Savion screens.

## Run locally

Install Node.js 24 or later. In this directory run:

```sh
npm ci
npm run dev
```

Open http://localhost:3000. For a production build, run `npm run build` and then `npm start`.

## Use the existing data

Set these values in `.env.local` or your deployment environment. The directories and database must be readable and the database directory must be writable by the Node.js process.

| Setting | Purpose |
| --- | --- |
| `SAVION_DATA` | Existing SQLite file. Defaults to `.savion/reporting.sqlite3`. |
| `SAVION_INPUT` | Directory containing the employee workbook and optional holiday, territory and doctor configuration. Defaults to `Input`. |
| `SAVION_ORIGIN` | Public HTTPS origin for sign-in, cookies, and links in exports. For local testing, this can be `http://localhost:3000`. |
| `SAVION_ROSTER` | Optional absolute path to the initial Excel roster. |
| `SAVION_TERRITORY_ROSTER` | Optional absolute path to a separate territory workbook. |

An existing SQLite file preserves profiles, administrator roles, sign-in data, reports, attachments, and saved groups. For a fresh database, place the roster workbook at `Input/Savion EMPLOYEE Data.xlsx`. To grant named administrator access, run `npm run grant-admin -- EMPLOYEE_NUMBER` with a roster employee number. Keep the SQLite file and roster outside public web assets and use a persistent disk when deploying.

Sign-in uses a registered mobile number and the roster date of birth in **DDMMYYYY** format.

## PostgreSQL and Neon

Set `DATABASE_URL` as a server-side secret to use PostgreSQL. Use the pooled connection string from the intended Neon database. Set `DATABASE_URL_UNPOOLED` to its direct connection string for migrations. Without `DATABASE_URL`, Savion uses SQLite.

To migrate existing data, point `SAVION_DATA` at the SQLite file and run `npm run migrate:postgres` **before starting Savion on the empty PostgreSQL database**. The migration reads a consistent SQLite snapshot, copies the application tables in a single PostgreSQL transaction, and checks row counts before committing. An occupied destination is rejected. Active sessions and sign-in attempt counters are recreated as users sign in.

Stop writes to the SQLite deployment during the final migration, then start Savion with the new `DATABASE_URL`. Keep the same roster and territory input settings so the app can still read the work-location lists.

For a runtime that can reach Neon over HTTPS but cannot open a PostgreSQL TCP connection, set `SAVION_POSTGRES_TRANSPORT=websocket`. If your network requires an HTTP proxy, launch Node with `NODE_USE_ENV_PROXY=1`.
