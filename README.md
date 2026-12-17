# Record Fill

A web form that saves each entry as a row in a Google Sheet. It also lists, searches, edits and deletes the records already in the Sheet. The Sheet's header row defines the form, so to add or change a field you edit the header row in the Sheet. You don't need to change any code.

## 1. Google setup (one time)

1. Go to https://console.cloud.google.com, create a project (or pick one), and enable the **Google Sheets API**.
2. Go to **IAM & Admin → Service Accounts → Create service account**. Open it, go to **Keys → Add key → JSON**, and download the key file.
3. Create a Google Sheet. Click **Share** and add the service account's email (`...@...iam.gserviceaccount.com`) as an **Editor**.
4. Copy the Sheet ID from its URL: `https://docs.google.com/spreadsheets/d/<SHEET_ID>/edit`.

## 2. Header row = form fields

On first run, an empty `Records` tab gets the headers from `DEFAULT_FIELDS`, plus `ID` and `Timestamp`. After that you can rename, add or remove columns in the Sheet. Add these marks to a header to control how its field works:

| Header in Sheet | Form field |
|---|---|
| `Name*` | required text |
| `Amount (number)` | number |
| `Date (date)`, `Time (time)`, `When (datetime)` | date/time picker |
| `Email (email)`, `Phone (tel)`, `Site (url)` | typed input |
| `Notes (long)` | multi-line box |
| `Paid (checkbox)` | checkbox (TRUE/FALSE) |
| `Status [Pending\|Done\|Cancelled]` | dropdown |
| `ID`, `Timestamp` | filled automatically |

## 3. Run locally

```bash
npm install
cp .env.example .env   # fill it in
node --env-file=.env server.js
```

Open http://localhost:3000.

## 4. Deploy on Railway

1. Push this repo to GitHub.
2. In Railway, choose **New Project → Deploy from GitHub repo** and pick this repo. Railway detects Node and runs `npm start`.
3. Under **Variables**, add:
   - `SHEET_ID`
   - `GOOGLE_SERVICE_ACCOUNT_JSON`: paste the whole key file's contents
   - `APP_PASSWORD`: anyone opening the page must enter this (any username works)
   - optional: `SHEET_TAB`, `APP_TITLE`, `TZ_DISPLAY`, `DEFAULT_FIELDS`
4. Go to **Settings → Networking → Generate Domain** to get the public URL. The health check is at `/health`.

## Notes

- If the Sheet changes while you are editing a record, the app refuses the edit or delete. Refresh and try again.
- Text that starts with `=`, `+` or `@` is stored as plain text, never run as a formula.
- Never commit the key file or `.env`. Both are in `.gitignore`.
