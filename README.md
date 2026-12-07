# Dhamma School Manager

A free, mobile-first website for Dhamma schools (දහම් පාසල් / அறநெறிப் பாடசாலை), in **Sinhala, Tamil and English**.

- Register a school (username, password, working days, grades, subjects)
- Student register with guardian details, filters, CSV export
- **Bulk import from Excel**: download a template, fill it in, upload it, check the preview, import up to 1000 students at once
- **Promote all students at once** at year end (Students → *Promote all*): everyone moves up one grade, the last
  grade becomes *Old students*; grade history and attendance are kept
- Attendance per grade per working day, monthly reports, and **attendance download as Excel for any date range**
  (Attendance report → *Download Excel*, or More → *Download attendance*), one sheet per grade
- Exams per grade with marks entry, ranks and averages
- Events (debates, talent shows, meditation, prefect programs…) with participant marks / places; add a whole grade at once
- Prefect appointments with periods; appoint many students (e.g. a whole grade) to one position at once
- Full student history: grades, attendance, marks, events, prefect periods
- **Download everything as Excel (.xlsx)** at any time

## How it works

```
Phone browser ──► GitHub Pages (this website, free)
      │
      └──────────► Firebase (Google, free "Spark" plan)
                     ├─ Authentication: one login per school
                     └─ Cloud Firestore: the school's data, private to that login
```

There is no server to run or deploy. The website is static files on GitHub Pages; the browser talks directly to
Firebase. Firestore **security rules** (`firestore.rules`) make sure each school can read and write only its own data.

### Free plan limits

The Spark plan needs no credit card. Its daily limits are shared by all schools using your Firebase project:

| | Free | What the app uses |
|---|---|---|
| Document reads | 50,000 / day | Opening the app ≈ 10–20 reads (one per table and per grade) |
| Document writes | 20,000 / day | One save (a grade's attendance, a student…) ≈ 1–3 writes |
| Stored data | 1 GB | A school with 500 students and several years of records ≈ a few MB |

That is enough for dozens of schools. If a limit is reached the app says so, and it resets the next day.
One school can hold about 2,000 students (all students are kept in one Firestore document of max 1 MB).

---

## Setup (one time, about 15 minutes)

You need a Google account and a GitHub account.

### 1. Create the Firebase project

1. Open <https://console.firebase.google.com> → **Create a project**. Name it e.g. `dhamma-school`.
   Google Analytics is not needed (turn it off).
2. The project starts on the free **Spark** plan. Keep it.

### 2. Turn on logins

**Build → Authentication → Get started → Sign-in method → Email/Password → Enable → Save.**
(Only the first switch, "Email/Password". Schools log in with a username; the app turns it into an internal address
`<username>@dhamma-school.local`, so no real e-mail is needed.)

### 3. Create the database

**Build → Firestore Database → Create database**
- Location: **asia-south1 (Mumbai)** — closest to Sri Lanka. (This can't be changed later.)
- Start in **production mode**.

### 4. Publish the security rules

In Firestore open the **Rules** tab, delete what is there, paste the whole content of
[`firestore.rules`](firestore.rules) and click **Publish**.

### 5. Connect the website to Firebase

1. **Project settings** (⚙ next to *Project Overview*) → **Your apps** → click the **`</>`** (Web) icon.
   Give it a name, leave *Firebase Hosting* unticked, click **Register app**.
2. Firebase shows a `firebaseConfig = { … }` block. Copy the values into [`js/config.js`](js/config.js):

```js
export const FIREBASE_CONFIG = {
  apiKey: 'AIza…',
  authDomain: 'dhamma-school.firebaseapp.com',
  projectId: 'dhamma-school',
  storageBucket: 'dhamma-school.firebasestorage.app',
  messagingSenderId: '1234567890',
  appId: '1:1234567890:web:abc123'
};
```

These values are not secret — they only identify the project. The security rules protect the data.

### 6. Publish the website on GitHub Pages

1. Commit and push this folder to a GitHub repository (public, required for free Pages).
2. Repository → **Settings → Pages** → *Source*: **Deploy from a branch**, *Branch*: `main` / `(root)` → Save.
3. After a minute the site is at `https://<your-username>.github.io/<repo-name>/`.
4. In Firebase: **Authentication → Settings → Authorized domains → Add domain** → `<your-username>.github.io`.
5. Open the site on a phone and register your school. In Chrome use **⋮ → Add to Home screen** to install it like an app.

> Until `apiKey` is filled in, the site runs in **demo mode** (data stays in the browser). Don't push an empty
> config to the live site.

### Optional: limit the API key to your website

Google Cloud console → **APIs & Services → Credentials** → the "Browser key" → *Application restrictions*:
**Websites** → add `https://<your-username>.github.io/*` and `http://localhost:5173/*`. This stops other websites
from using your project's free quota.

### Updating later

- Website changes: commit and push; GitHub Pages updates automatically.
- If `firestore.rules` changes: paste it again in **Firestore → Rules → Publish**
  (or run `npm run deploy:rules` after `npx firebase login` and `npx firebase use <project-id>`).

---

## Running it on your computer

You need **Node.js 20+**. In the project folder:

### A. Demo mode (no Firebase at all)

```bash
npm start
```

Open <http://localhost:5173/?demo>. Click **Open sample school** on the login page: it creates a school with sample
students, attendance, an exam, events and prefects (username `demo`, password `demo1234`). Data is kept in the
browser only; **Settings → Reset demo data** clears it.

### B. With the Firebase emulators (a local copy of Firebase, nothing goes online)

Needs Java 11+ (for the Firestore emulator).

```bash
npm install          # once
npm run emulators    # terminal 1: Auth + Firestore emulators, admin UI at http://localhost:4000
npm start            # terminal 2: the website
```

Open <http://localhost:5173/?emulator>, register a school and use the app. The emulator UI at
<http://localhost:4000> shows the users and every Firestore document. Emulator data is wiped when you stop it.

### C. Against your real Firebase project

Fill in `js/config.js` (setup step 5), run `npm start` and open <http://localhost:5173>.
(If you restricted the API key, include `http://localhost:5173/*`.)

## Tests

```bash
npm test               # data service on an in-memory store + translation check (no install needed)
npm run test:firebase  # same tests against the Firebase emulators, including the security rules (needs npm install + Java)
```

- `tools/test-backend.mjs` runs every action: registration, login, students, Excel import, attendance, exams,
  events, prefects, history, promotions, settings, grade rename, password change, Excel download, deletion.
- `tools/check-i18n.mjs` checks that English, Sinhala and Tamil have the same keys and placeholders and that every
  error code has a translation.

## Importing students from Excel

**Students → ⬆ (Import from Excel)**, the *Import students from Excel* button on Home, or **More → Import students**.

1. **Download template** – an `.xlsx` with a *Students* sheet and a *How to fill* sheet (grades, genders, relationships,
   an example row). The *Students* sheet is made to be easy to fill:
   - headings in the current language, required ones (`*`) in a darker colour, header row frozen;
   - **drop-down lists** for Gender, Grade (this school's grades) and Relationship;
   - **date cells** that accept only real dates (shown as `YYYY-MM-DD`; birthday and admission date can't be in the future).
     Excel has no built-in calendar picker, but Google Sheets shows one when you double-click a date cell;
   - phone and text cells formatted as text (phone numbers keep their leading 0) with length checks;
   - registration numbers are checked as you type against the other rows and the school's existing students;
   - a short note on every cell saying what to enter, and empty required cells turn red once a row is started.

   The template is built with [ExcelJS](https://github.com/exceljs/exceljs); if it can't be loaded, a plain template is
   downloaded instead.
2. Fill one student per row in Excel, Google Sheets or a phone app. Dates as `YYYY-MM-DD` or `DD/MM/YYYY`
   (real Excel dates also work). Gender, relationship and grade can be typed in any of the three languages;
   a grade can also be just its number (`5` → `Grade 5`) when that is unambiguous.
3. **Upload** the file (`.xlsx`, `.xls` or `.csv`). The preview shows every row with errors (row number, field and
   reason in the selected language). Rows without errors can be imported right away; fix the rest and upload again.

All rows are saved in one go (all or nothing). Files are read with [SheetJS](https://sheetjs.com), loaded from cdnjs
the first time it is needed.

## Data layout (Firestore)

| Document | Holds |
|---|---|
| `schools/{uid}` | username, settings (name, address, working days, grades, subjects, academic year) |
| `schools/{uid}/tables/students` | all students (`rows: [...]`) |
| `schools/{uid}/tables/gradeHistory` · `exams` · `events` · `eventMarks` · `prefects` | the other tables, one document each |
| `schools/{uid}/examMarks/{examId}` | marks of one exam |
| `schools/{uid}/attendance/{gradeKey}_{year}` | a grade's attendance for a year: `days: {date: {regNo: 'P'/'A'}}` |

Keeping each table in one document makes opening the app cost only a few reads. **Settings → Download Excel file**
builds an `.xlsx` with one sheet per table and one attendance sheet per grade.

## Project layout

| Path | What |
|---|---|
| `index.html`, `css/app.css` | App shell and mobile-first styles (light + dark mode) |
| `js/app.js`, `js/router.js` | Routes (`#/students`, `#/attendance`, …), tab bar / sidebar |
| `js/api.js`, `js/store.js` | Starts the data service (Firebase, emulator or demo), cached school data |
| `js/backend/rules.js` | Validation rules and constants, shared by the screens and the data service |
| `js/backend/service.js` | Every data action (load, saveStudent, saveAttendance, …) |
| `js/backend/firebase-adapter.js` | Connects the service to Firestore + Firebase Authentication |
| `js/backend/memory-adapter.js`, `js/demo/` | In-browser store for demo mode and the tests |
| `js/pages/*.js` | One file per area: auth, dashboard, students, import, attendance, exams, events, prefects, settings |
| `js/i18n/en.js`, `si.js`, `ta.js` | All texts and error messages |
| `firestore.rules`, `firebase.json` | Security rules and emulator settings |

## Security notes

- Passwords are handled by Firebase Authentication (never stored by the app). Firebase blocks repeated wrong logins.
- Firestore rules allow a logged-in school to read and write only `schools/{its own uid}/…`.
- Changing the password signs the school out on other devices within about an hour.
- Firebase projects are owned by the Google account that created them; add other admins under
  **Project settings → Users and permissions**.

## Translations

Sinhala and Tamil texts were drafted for this project — please have a native speaker read through
`js/i18n/si.js` and `js/i18n/ta.js` and correct any wording. Run `npm test` after editing to make sure no key is missing.
