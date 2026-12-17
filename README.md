# Invitations

Guests RSVP on a public page. An admin logs in at `/admin` to see the guest list. Responses are stored in Postgres.

- **Guest page (`/`):** shows the event title and details and the RSVP form. Guests don't log in.
- **Admin page (`/admin`):** needs a username and password. It shows totals (responses, Yes/No/Maybe, number of guests), the guest list with search and filter, edit and delete, and a **Download CSV** button. The CSV opens in Excel or Google Sheets.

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
   | `EVENT_TITLE` | e.g. `Ana & Ben's Wedding` |
   | `EVENT_DETAILS` | date, time, venue |

   Optional: `FIELDS`, `RSVP_CLOSED=true` (stops new RSVPs), `TZ_DISPLAY` (default `Asia/Manila`).
4. Go to **Settings → Networking → Generate Domain**. Send guests that link. You use `<link>/admin`.

The `guests` table is created automatically on first start. The health check is at `/health`.

## Form fields

Set `FIELDS` to a comma-separated list. Add these marks to a field to control how it works:

| In `FIELDS` | Field |
|---|---|
| `Full Name*` | required text |
| `Number of Guests (number)` | number |
| `Date (date)`, `Time (time)` | picker |
| `Email (email)`, `Phone (tel)`, `Site (url)` | typed input |
| `Message (long)` | multi-line box |
| `Vegetarian (checkbox)` | checkbox |
| `Will you attend? [Yes\|No\|Maybe]*` | buttons to pick one |

The first choice field drives the admin totals. The first number field is added up per choice, for example "Yes · 42 number of guests". Each answer is saved under the field's name, so if you rename a field later, older answers stop showing under it.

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
