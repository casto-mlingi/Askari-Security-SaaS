# AMINI Security

Guard company management: hiring, sites, shifts, the control room, incidents and equipment.

- Website: React, Vite, Tailwind (`npm run build`, served by nginx from the `Dockerfile`)
- Server: Express and PostgreSQL (`npm run server`, port 3001)

## Before you put this version live

1. Back up the database.
2. Set `MASTER_PASSWORD` and `JWT_SECRET` on the server (see below). Without `MASTER_PASSWORD`, `admin@amini.co.tz` cannot sign in.
3. Put the server and the website live together. Older versions do not work with each other.
4. Start the server once. It updates the database by itself and keeps existing data.
5. Everyone signs in again. Guards who never had a password saved need HR to set one (Personnel, Guards, Set password).

## Server settings

| Name | Needed | What it does |
| --- | --- | --- |
| `DATABASE_URL` or `PGHOST`, `PGUSER`, ... | yes | PostgreSQL |
| `MASTER_PASSWORD` | yes | Password for `admin@amini.co.tz`, at least 10 characters |
| `JWT_SECRET` | yes | Signs sessions, at least 16 random characters |
| `UPLOADS_DIR` | | Where files are kept. `/app/uploads` in production |
| `PUBLIC_BASE_URL` | | `https://api.amini.co.tz` unless changed |
| `ALLOWED_ORIGINS` | | Extra website addresses, separated by commas |
| `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`, `ALERT_EMAIL` | | Email for incidents and server errors |
| `OPENROUTER_API_KEY`, `ACTIVE_MODEL` | | AI help. Keep the key here, never in a `VITE_` setting |
| `USSD_CODE` | for patrols | The code guards dial, such as `*384*1234#`. It is written in the awake-check SMS |
| `USSD_KEY` | for USSD | Secret word in the USSD address, at least 16 letters |
| `AT_USERNAME`, `AT_API_KEY`, `AT_SENDER_ID` | for SMS | Africa's Talking |
| `APP_TIMEZONE` | | `Africa/Dar_es_Salaam` unless changed |

The website is built with `VITE_API_URL` (default `https://api.amini.co.tz`).

## USSD

Give your provider this callback: `https://api.amini.co.tz/api/ussd/<USSD_KEY>`.
For SMS replies to awake checks: `https://api.amini.co.tz/api/patrol/sms/<USSD_KEY>`.
It accepts a form post with `sessionId`, `phoneNumber` and `text`, and answers in plain text that starts with `CON` or `END`.
Try every menu first on the USSD phones page.

## Roles

`super_admin`, `system_hr`, `company_admin`, `hr_officer`, `control_room`, `supervisor`, `procurement`, `reg_officer`, `guard`, `applicant`.
Pages for each role are listed in `components/navigation.ts`. The server checks every request again in `server/`.
