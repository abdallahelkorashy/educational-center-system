# Educational Center System

A working slice of the system described in our requirements document: a learning centre
that takes attendance with a QR code, records fees, and gives the manager one screen with
the numbers that matter.

This is the implementation half of the Systems Analysis and Design project. The
requirements document says what the centre needs; this repository shows the same system as
**frontend → API → backend → database**, which is the chain the course lecture describes.

It runs on one laptop with nothing installed but Node.js: no database server, no internet
connection, no `npm install`.

---

## 1. What it does

| Screen | What you can do |
| --- | --- |
| **Login** | Pick the role (manager, secretary, teacher, student), sign in with email and password. A wrong login answers with the exact message from the document: `Invalid email or password.` |
| **Dashboard** | Number of students, who is present today, money collected this month against what is still owed, the last seven days of attendance, and the latest recorded actions. |
| **Students** | Search the list, see each student's parent contacts and fee position, register a new student, remove one. |
| **Attendance & QR** | Open a class session, generate its QR code, project it, watch students appear in the list as they check in, close the session. |
| **Check-in page** | What the QR code opens on a phone: the class list, one tap to check in, confirmation or the reason it was refused. |
| **Payments** | Who has paid this month, who has not and by how much, record a payment, and the manager approves it. |
| **Student dashboard** | The student's own screen: the course they are in with its teacher and monthly fee, what this month costs and what is still due, their payment history, their attendance session by session, and their upcoming classes. |
| **Traceability** | Every requirement from the document mapped to the endpoint and the screen that carry it, the full API list with methods and status codes, and the daily backups on disk. |

Roles are enforced on the server, not by hiding menu items:

- **manager** — everything, and the only role that can approve a payment or remove a student
- **secretary** — students, attendance, payments (recorded payments wait for approval)
- **teacher** — their own sessions and their students; no payments, no deletion
- **student** — their own dashboard and nothing else: their course, fees, payments, attendance and
  upcoming sessions. No staff screen and no other student's records. The QR code is still how
  attendance is recorded in class

---

## 2. Run it on Windows

Nothing to install except Node.js. No `npm install`, no database, no account.

1. Install **Node.js** (the LTS version) from <https://nodejs.org>. Keep the default options.
2. Check it worked: press `Win + R`, type `cmd`, press Enter, then type `node -v` and press
   Enter. You should see something like `v22.11.0`. If you see an error, reinstall Node and
   restart the computer.
3. Download this project: on the repository page click **Code → Download ZIP**, then
   right-click the ZIP → **Extract All…** and extract it, for example to
   `C:\Users\YourName\Desktop\educational-center-system`.
4. Open the extracted folder so you can see `server.js`.
5. Click the address bar of that window, type `cmd`, press Enter. A black window opens in
   the right folder.
6. In the black window type:

   ```
   node server.js
   ```

   and press Enter. You should see:

   ```
     Educational Center System
     -------------------------
     Open:      http://localhost:3000
   ```

   The first run also creates `data\db.json` with demo students, sessions and payments.
7. Leave the black window open (that is the server). Open Chrome and go to
   <http://localhost:3000>.
8. To stop the server: click the black window and press `Ctrl + C`.

If port 3000 is already used by something else, run it on another port instead:

```
set PORT=4000 && node server.js
```

and open <http://localhost:4000>.

### Accounts

| Role | Email | Password |
| --- | --- | --- |
| Manager | `manager@center.test` | `manager123` |
| Secretary | `secretary@center.test` | `secretary123` |
| Teacher | `teacher@center.test` | `teacher123` |
| Student | `s1001@student.center.test` (then `s1002` … `s1014`) | `student123` |

Clicking a role on the login screen fills in that account. There is one student login per
student, built from the student code: `S-1001` signs in as `s1001@student.center.test`,
`S-1004` (Salma Fathy, who has not paid this month) as `s1004@student.center.test`, and so on.

### Try the QR attendance flow (2 minutes)

1. Sign in as **manager** (or secretary/teacher) and open **Attendance & QR**.
2. Pick today's **Mathematics - Section 3** session. Its QR code is on the right; the token
   under it is what the code contains.
3. Click **Open check-in page**. That is the page the student's phone gets when it scans the
   code. It opens in a new tab at phone size.
4. Pick a name and check in. Switch back to the first tab: the student appears in the
   **Checked in** table within three seconds, because that table polls the API.
5. Check the same student in again: the page refuses with *already checked in* (409).
6. Back on the attendance screen, click **Close session**, then try to check in again: the
   QR code is now refused (410 Gone). **Generate new code** gives the session a fresh one.

To try it with a real phone: keep the laptop and the phone on the same Wi-Fi, and use the
`http://192.168.x.x:3000` address that the server prints at start-up.

### Try the student screen (1 minute)

1. Sign out, pick **Student** on the login screen, and sign in as
   `s1001@student.center.test` / `student123`.
2. That is the student's whole workspace: their course and teacher, this month's fee and every
   payment recorded for them, their attendance session by session with the percentage, and the
   upcoming sessions of their course.
3. Sign out and sign in as `s1004@student.center.test` with the same password. That student has
   not paid this month, so the fee card turns red and says *Unpaid*; nothing of the first
   student's record is visible.
4. Try opening `#/students` in the address bar while signed in as a student: the app puts you
   back on the student dashboard, and the API answers `403` anyway. The server is what enforces
   the role.

---

## 3. What is in the repository

```
server.js              HTTP server: route table, role checks, business rules
lib/
  store.js             data access: read/write the JSON database, daily backup
  auth.js              password hashing (PBKDF2) and signed session tokens
  qr.js                QR code encoder (byte mode, ECC level M), no dependencies
  seed.js              demo data written on the first run
  traceability.js      the requirements list behind the Traceability page
public/
  index.html           app shell and login screen
  app.js               screens, routing, calls to the API
  styles.css           the interface
  checkin.html         the page the QR code opens on a phone
test/
  smoke.js             36 checks against a running server (see below)
data/                  created at first run: db.json, backups/, session.key
```

### The API

All of it is listed inside the app, on the **Traceability** page, with roles and status
codes, read from the server's own route table. The short version:

```
POST   /api/auth/login            sign in, returns a token
POST   /api/auth/logout           end the session
GET    /api/auth/me               who am I
GET    /api/dashboard             counts, money, recent activity
GET    /api/students              list with fee position
POST   /api/students              register a student
PUT    /api/students/:id          update a student
DELETE /api/students/:id          remove a student (manager only)
GET    /api/courses               courses, fees, teachers
GET    /api/sessions              class sessions
POST   /api/sessions              open a session
GET    /api/sessions/:id/qr       the QR code the session is showing
POST   /api/sessions/:id/qr       generate a new QR code for the session
POST   /api/sessions/:id/close    close the session, kill the QR code
GET    /api/sessions/:id/attendance   who is present
GET    /api/public/session/:token     class list for the phone page (no login)
POST   /api/attendance/checkin       one check-in from the QR token (no login)
GET    /api/payments              payment records
POST   /api/payments              record a payment (waits for approval)
POST   /api/payments/:id/approve  approve it (manager only)
GET    /api/payments/status       paid / partial / unpaid for every student
GET    /api/student/profile       the signed-in student, their course and fee position
GET    /api/student/payments      their own payments and what is still due
GET    /api/student/attendance    their own attendance record, session by session
GET    /api/student/schedule      their upcoming sessions
GET    /api/meta/traceability     requirements, routes and screens
GET    /api/meta/backups          the daily backup files
```

Status codes used: `200`, `201`, `204`, `400`, `401`, `403`, `404`, `405`, `409`, `410`,
`500`. `401` means the token is missing or expired; `403` means the role is not allowed;
`410` means the QR code is dead.

### The database

One JSON document, `data/db.json`, holding seven tables with the same shape the MySQL
schema would have:

```
users       id, name, email, role, passwordHash, active, createdAt,
            studentId (student accounts only: which student row they belong to)
courses     id, name, subject, level, feeEGP, teacherId, room, schedule
students    id, code, name, grade, phone, email, parentName, parentPhone,
            parentEmail, courseId, enrolledAt
sessions    id, courseId, date, startTime, durationMinutes, room, topic, status,
            qrToken, qrIssuedAt, qrExpiresAt, createdBy
attendance  id, sessionId, studentId, checkedInAt, method, recordedBy, feeWarning
payments    id, studentId, courseId, amountEGP, purpose, method, status, month,
            paidAt, recordedBy, approvedBy, approvedAt, note
audit       id, action, entity, entityId, actorId, at, detail
```

Every write goes through `lib/store.js`, so moving to MySQL later means replacing that one
file, not the API.

---

## 4. Business rules the code actually enforces

- A payment counts only after the **manager** approves it. A secretary records it as
  `pending`; a teacher or secretary asking to approve gets `403`.
- A QR code belongs to **one session**, expires after the length of the class, and dies
  immediately when the session is closed (`410 Gone`).
- One check-in per student per session; a second attempt answers `409`.
- A student can only check in to a course they are enrolled in (`403`).
- **Unpaid fees do not stop a student entering.** The check-in is recorded and flagged, and
  the row shows *Fees due* on the attendance screen. The requirements document lists this
  as an open question; this is the answer the demo takes.
- Every payment, check-in and session change is written to `audit` with the user and the
  time, and the dashboard shows the latest entries.
- The database is copied to `data/backups/db-YYYY-MM-DD.json` once a day.

---

## 5. Design decisions worth defending in the discussion

- **No dependencies.** The requirements name React, Express, MySQL, bcrypt and JWT. A demo
  that needs `npm install`, a MySQL server and internet access fails in a classroom, so
  this build uses only Node's standard library. The *architecture* is the one the document
  asks for: pages → HTTP API → server logic → data. Swapping in Express is a routing
  change, not a redesign.
- **JSON instead of MySQL.** Same tables, same relationships, no server to install. The
  data access layer is isolated for exactly this reason.
- **PBKDF2 instead of bcrypt.** bcrypt is a native module that needs a compiler on Windows.
  PBKDF2-SHA256 is in Node's standard library and gives the property that matters: the
  database never stores a plain password, and every password has its own salt.
- **Signed tokens instead of a JWT package.** The token is an HS256 JWT in everything but
  the library: header, payload with `exp`, HMAC signature, sent as
  `Authorization: Bearer <token>`.
- **Own QR encoder.** The requirement says "pre-existing QR code library"; an npm package
  would need internet at install time. `lib/qr.js` implements the standard (byte mode,
  error correction level M) and was checked against an independent decoder before use.

## 6. Testing

With the server running in one window, open a second `cmd` in the same folder and run:

```
node test/smoke.js
```

It checks the API end to end: logins and role refusals, the student role and its own-record
endpoints, student creation and deletion, the QR cycle (generate → check in → duplicate →
close → refused), payments and approvals, the dashboard, and the metadata endpoints.
44 checks, all passing.

## 7. What this demo does not cover

- **Expenses and profit.** The revenue side is built; expenses need their own screen.
- **Parent notifications by SMS or email.** Needs a provider, so it cannot work offline.
  Every student already stores the parent phone and email.
- **Participation and exam marks.** Attendance is the part of the performance score this
  slice has.
- **Paying fees online, and a student registering themselves for a course.** The student
  dashboard shows the position and the history; money is still taken at the desk and approved
  by the manager.
- **Printable per-student reports** and a full timetable view.

The Traceability page marks each of these as *Partial* or *Out of scope* rather than
pretending otherwise.
