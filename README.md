# Geng Geng: The YNT Takeover — invite + RSVP

The animated YNT Christmas & Year-End Party invite. Guests RSVP on the page, the answers go to Postgres, and an admin logs in at `/admin` to see the guest list.

- **Invite (`/`):** dancing gate, countdown, details, dress code, program, posters, and the RSVP form (name, department, going, +1 and their name, food restrictions, talent number, message). No login. RSVP closes Dec 21, 2026 11:59 PM Manila time. A guest can edit their own answer later from the same phone/browser.
- **Admin (`/admin`):** username and password. Shows responses, going, +1 guests, total headcount, not going and talent counts. The guest list is sorted by department and has search, a Yes/No filter, edit, delete and **Download CSV** (opens in Excel or Google Sheets).

Images are in `public/img/`. The page text lives in `public/index.html`.

## Deploy on Railway

1. In Railway, choose **New Project → Deploy from GitHub repo** and pick this repo.
2. In the same project, choose **+ New → Database → PostgreSQL**.
3. Open the app service's **Variables** and add:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (links the database) |
   | `ADMIN_USERNAME` | e.g. `admin` |
   | `ADMIN_PASSWORD` | a strong password |
   | `SESSION_SECRET` | any long random text |
   | `EVENT_TITLE` | `Geng Geng: The YNT Takeover` (shown on the admin page) |

   Optional: `RSVP_CLOSES_AT` (default `2026-12-21T23:59:59+08:00`), `RSVP_CLOSED=true` (closes now), `TZ_DISPLAY` (default `Asia/Manila`).
4. Go to **Settings → Networking → Generate Domain**. Send guests that link. You use `<link>/admin`.

The `guests` table is created automatically on first start. The health check is at `/health`.

## Answer fields

`FIELDS` lists the answers the server accepts and the admin page shows. The default matches the invite's form. The invite page sends them as `full_name`, `department`, `attending`, `plus_one`, `plus_one_name`, `food_restrictions`, `talent_number` and `message`. If you add a question, add it in both `public/index.html` and `FIELDS`.

## Run locally

```bash
npm install
cp .env.example .env   # fill it in; needs a Postgres
node --env-file=.env server.js
```

## Security notes

- Admin logins use a signed, HTTP-only cookie that lasts 12 hours. After 8 wrong passwords, that address is locked out for 15 minutes.
- Only `/admin` can see responses. The public page can only submit them.
- CSV cells that start with `=`, `+`, `-` or `@` are written as plain text, so a spreadsheet won't run them as formulas.
- Never commit `.env`.
