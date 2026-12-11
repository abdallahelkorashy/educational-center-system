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
| **Students** | Search the list, see each student's parent contacts and fee position, register a new student, remove one. A teacher sees their own class list without the parents' numbers or the fees. |
| **Attendance & QR** | Open a class session, issue its QR code (the secretary), project it, watch students appear as they check in, close the session, and **correct or delete a wrong check-in** (the desk and the manager). | Open a class session, issue its QR code (the secretary), project it, watch students appear in the list as they check in, close the session. |
| **Check-in page** | What the QR code opens on a phone: the class it belongs to, the student's own sign-in (remembered after the first time, so the next class is one tap), confirmation or the reason it was refused. |
| **Payments** | One screen, three money views: the **teacher** sees their own account with the centre (what their lessons collected, their share, what they still owe); the **secretary** sees the lesson money, the centre's share, who still has to pay, and accepts or refuses the students' course requests; the **manager** sees what the teachers pay the centre (the expenses) and approves the payments students made. |
| **Student dashboard** | The student's own screen: how many courses they are in, their absences and attendance rate, what this month costs and what is still due, their payment history, their attendance session by session, and their next class. |
| **Courses** | The student's second tab: every course at the centre, with the ones they are in marked, and a button to ask for the rest. |
| **Notifications** | Write to a parent: an absence notice, the monthly report or a note, by SMS or email. The message is **previewed with its exact address and words before it is sent**, and the log shows what went to whom, by which channel and when. |
| **Reports** | A date range, a course filter, attendance and money per student and per course, **Print** (with a print stylesheet) and **Export CSV**, and the monthly report a parent gets. The manager and the secretary see the whole centre; a teacher sees their own courses. |
| **Expenses & profit** | The manager's profit screen: revenue from the approved payments, the centre's own costs by category (rent, electricity, water, maintenance, salaries), profit as the difference, the split by category and the months on file. |
| **Staff & accounts** | The manager's screen for every login at the centre: create an account for any role, change a role, switch one off, reset a password, delete one. The password is shown once when it is made. |
| **Traceability** | Every requirement from the document mapped to the endpoint and the screen that carry it, the full API list with methods and status codes, and the daily backups on disk. |

Roles are enforced on the server, not by hiding menu items:

- **manager** — everything, the only role that can approve a payment or remove a student; the
  Payments screen is the centre's expenses section (what teachers pay it). He does **not** decide
  a course request: that is the secretary's call
- **secretary** — students, attendance, payments. **The secretary is the only role that issues a
  QR code**, and **the only one who accepts or refuses a course request**: she knows the number in
  the room. Recorded payments wait for the manager's approval
- **teacher** — their own sessions and their students, and their own account on the Payments
  screen: what their lessons collected, their share, what they still owe the centre. Not the
  students' payments one by one, and no parent numbers on their class list. No approvals, no deletion
- **student** — their own dashboard (courses, absences, attendance rate, fees, next class) and the
  Courses tab where they can ask for a course. No staff screen and no other student's records.
  Attendance is still one scan of the QR code in class, but the check-in is recorded against the
  student's own login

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

1. Sign in as **secretary** and open **Attendance & QR**.
2. Pick today's **Mathematics - Section 3** session. Its QR code is on the right; the token
   under it is what the code contains. Sign in as the **manager** or the **teacher** and open the
   same screen: the code is visible but there is no button to issue one, and the server would
   answer `403` if the page tried.
3. Click **Open check-in page**. That is the page the student's phone gets when it scans the
   code. It opens in a new tab at phone size.
4. On the phone page, sign in as one of the students in that class (for example
   `s1001@student.center.test` / `student123`) and tap **Check in to this class**. The page
   records the attendance against that login, not against a name picked from a list. Switch
   back to the first tab: the student appears in the **Checked in** table within three
   seconds, because that table polls the API.
5. Check the same student in again: the page refuses with *already checked in* (409).
6. Back on the attendance screen, click **Close session**, then try to check in again: the
   QR code is now refused (410 Gone). **Generate new code** gives the session a fresh one.

To try it with a real phone: keep the laptop and the phone on the same Wi-Fi, and use the
`http://192.168.x.x:3000` address that the server prints at start-up.

### Try the student screen and a course request (2 minutes)

1. Sign out, pick **Student** on the login screen, and sign in as
   `s1001@student.center.test` / `student123`.
2. That is the student's whole workspace: how many courses they are in, their absences and
   attendance rate, this month's fee and every payment recorded for them, their attendance
   session by session, and the upcoming sessions.
3. Open **Courses**: every course at the centre, the one they are in marked *You are in*. Click
   **Ask to join** on another one and confirm. It now shows *Requested*.
4. Sign in as the **secretary**, open **Payments**: the request is waiting in **Course requests**,
   with the seats taken in that room. Click **Accept**; the student is in the course. **Record fee**
   takes the money, and the manager approves it in the payments list.
5. Sign back in as the student: the course is on the dashboard, and the monthly fee is now the sum
   of both courses.
6. Sign out and sign in as `s1004@student.center.test` with the same password. That student has
   not paid this month, so the fee card turns red and says *Unpaid*; nothing of the first
   student's record is visible.
7. Try opening `#/students` in the address bar while signed in as a student: the app puts you
   back on the student dashboard, and the API answers `403` anyway. The server is what enforces
   the role.

### Try the three money views (1 minute)

Sign in as each role and open **Payments**. The teacher sees `4,200 EGP` collected on their own
courses, their share, and what they owe the centre, and no student's payment row. The secretary
sees the lesson money, the centre's share of it, who still has to pay, and the course requests
with the seats in each room. The manager sees the teachers' payments to the centre as the expenses
section, with a **Record teacher payment** button, and approves what the students paid.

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
  sw.js                the service worker that caches that page for a phone with no signal
test/
  smoke.js             294 checks against a running server (see below)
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
PUT    /api/sessions/:id          change it: date, time, length, room, topic, open or closed
GET    /api/sessions/:id/qr       the QR code the session is showing
POST   /api/sessions/:id/qr       issue a new QR code (secretary only)
POST   /api/sessions/:id/close    close the session, kill the QR code
GET    /api/sessions/:id/attendance   who is present
GET    /api/public/session/:token     class list for the phone page (no login)
POST   /api/attendance/checkin       one check-in from the QR token (no login)
POST   /api/attendance/sync          the check-ins a phone saved with no connection
GET    /api/payments              payment records (manager, secretary)
POST   /api/payments              record a payment for a student and a course
POST   /api/payments/:id/approve  approve the money (manager only)
GET    /api/payments/status       paid / partial / unpaid for every student (manager, secretary)
GET    /api/payments/summary      the money this role may see, per course
GET    /api/enrollments           course requests with the seats left in each course
POST   /api/enrollments/:id/approve   accept a course request (secretary only)
POST   /api/enrollments/:id/reject    refuse a course request (secretary only)
GET    /api/courses/:id/students        the class list of one course, and who could still be added
GET    /api/students/:id/performance    one student's attendance per course and month by month
GET    /api/schedule/weekly             the week as a grid: course slots and sessions, day by day
POST   /api/courses/:id/students        put a registered student into a course (its teacher, or the secretary)
DELETE /api/courses/:id/students/:studentId   take a student out of a course (its teacher, or the secretary)
GET    /api/center-payments       what teachers paid the centre (manager, or own rows)
POST   /api/center-payments       record a teacher's payment to the centre (manager only)
GET    /api/student/dashboard     everything on the student dashboard, one request
GET    /api/student/courses       every course, with the ones the student is in
POST   /api/student/enrollments   ask for a course
GET    /api/student/profile       the signed-in student, their courses and fee position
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

One JSON document, `data/db.json`, holding ten tables with the same shape the MySQL
schema would have:

```
users          id, name, email, role, passwordHash, active, createdAt,
               studentId (student accounts only: which student row they belong to)
courses        id, name, subject, level, feeEGP, teacherId, room, schedule,
               centerSharePercent (the part of every lesson the centre keeps),
               capacity (how many students the room takes)
userSessions   id, jti, userId, role, createdAt, expiresAt, revokedAt, address
               (one row per sign-in; logout revokes it, and a token whose row is
               revoked or expired is refused)
students       id, code, name, grade, phone, email, parentName, parentPhone,
               parentEmail, courseId, enrolledAt
enrollments    id, studentId, courseId, status (active | pending | rejected),
               requestedAt, activatedAt, activatedBy, decidedBy
sessions       id, courseId, date, startTime, durationMinutes, room, topic, status,
               qrToken, qrIssuedAt, qrExpiresAt, createdBy
attendance     id, sessionId, studentId, checkedInAt, method, recordedBy, feeWarning
payments       id, studentId, courseId, amountEGP, purpose, method, status, month,
               paidAt, recordedBy, approvedBy, approvedAt, note
centerPayments id, teacherId, courseId, month, amountEGP, method, paidAt,
               recordedBy, note
audit          id, action, entity, entityId, actorId, at, detail
```

A student can be in more than one course, so `enrollments` is the list of courses they are
in and `students.courseId` stays as the first one. A database written by an older version
of this demo is upgraded in place on the next start: `lib/store.js` adds the new tables and
the centre's percentage to the existing courses, so nothing on the laptop has to be deleted.

Every write goes through `lib/store.js`, so moving to MySQL later means replacing that one
file, not the API.

---

## 4. Business rules the code actually enforces

- A payment counts only after the **manager** approves it. It goes through three steps: `pending`
  when the desk records it, `paid` when the secretary has the money in hand, `approved` by the
  manager. The secretary may correct a payment until it is approved and may set it to paid, but only
  the manager approves it or sets a status; a teacher asking to approve gets `403`.
- **Only the secretary issues a QR code.** The manager and the teacher get `403` from
  `POST /api/sessions/:id/qr`; they can still see a code the secretary issued, and closing the
  session still kills it.
- A QR code belongs to **one session**, expires after the length of the class, and dies
  immediately when the session is closed (`410 Gone`).
- One check-in per student per session; a second attempt answers `409`.
- A student can only check in to a course they are enrolled in (`403`).
- **A check-in belongs to a student, not to a phone.** `POST /api/attendance/checkin` is
  student-only: the identity comes from the signed-in student's token, and a request that
  names a classmate answers `403`. The public QR page no longer carries the class list,
  because that page is opened by anyone who can see the projected code.
- **A student code is unique and is never reused.** Codes come from the highest code on file
  (`S-1015` after `S-1014`), not from the number of students, so removing a student from the
  middle of the list cannot hand a live code to the next registration. A database that already
  holds a duplicate is repaired on start: the first holder keeps the code, the later row moves
  to the next free one.
- **Logging out ends the session on the server.** Every sign-in opens a row in `userSessions`
  and the token carries its `jti`; logout marks the row revoked, and the same token answers
  `401` from then on. The screen asks for confirmation before it signs out.
- A student asks for a course from the Courses tab; the enrolment stays `pending` until the
  **secretary accepts it**, because she is the one who knows how many students are in the room
  and whether it can take one more. The manager approving the fee is a separate, money-only
  decision: it never enrols anyone, and a fee for a course she refused answers `409`.
- Each course has a **seat capacity**. Accepting a student into a full course answers `409` with
  the count; the secretary can accept anyway, because the number on file is a guard and not a
  replacement for her judgement.
- The monthly fee is the sum of the courses the student is enrolled in.
- Every course stores the percentage the centre keeps. The teacher's Payments screen shows what
  their lessons collected, their share and what they still owe the centre; the manager records
  the payments teachers make to the centre, which is the expenses section.
- **The students' payments are not the teacher's business.** `GET /api/payments` and
  `GET /api/payments/status` answer `403` to a teacher, the summary leaves the students' debt out
  for that role, and the teacher's student list is their own classes with no parent numbers and
  no fee position.
- **Unpaid fees do not stop a student entering.** The check-in is recorded and flagged, and
  the row shows *Fees due* on the attendance screen. The requirements document lists this
  as an open question; this is the answer the demo takes.
- Every payment, check-in and session change is written to `audit` with the user and the
  time, and the dashboard shows the latest entries.
- **A student registered at the desk gets a login.** `POST /api/students` creates the account too
  (`S-1015` -> `s1015@student.center.test`) with a generated password shown once to the secretary;
  removing the student removes the login with it.
- **Accounts are managed, not seeded.** Only the manager reaches `/api/users`. The last active
  manager cannot be switched off or deleted, a teacher who still teaches a course cannot be
  deleted, and switching an account off or resetting its password ends its open sessions.
- **Profit is revenue minus the centre's own costs.** Revenue is the approved student payments of the
  month; the costs are recorded by category (rent, electricity, water, maintenance, salaries) and the
  manager's dashboard and Expenses & profit screen show the difference. The payments the teachers
  hand in are **income**, not a cost, and stay on the Payments screen as their own figure.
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
endpoints, student creation and deletion, the QR cycle (manager and teacher refused, secretary
issues, check in → duplicate → close → refused), payments and approvals, the three money views
per role, the teacher's refusals, the course request cycle (ask → secretary accepts → enrolled,
refuse, and the full-room check), the check-in identity rules, the student-code rules, the
dashboard, the account and role rules (create, change a role, reset a password, switch off,
delete, and the student login created at registration), expenses and the profit line, and the
metadata endpoints, the reports over a date range, the monthly parent report, and the notification
preview, send and log, the attendance corrections, the student payment request, and the desk's
payment edit with the three-step approval, the course editor, the teacher's class list, the per-student
performance view, the weekly grid, the session edit and the offline check-in. 294 checks, all passing.

## 7. What this demo does not cover

- **A card gateway.** The student now starts the payment from their dashboard and chooses cash, card
  or transfer, and the request reaches the desk with that method; the money is still taken at the
  desk and approved by the manager, because there is no payment provider in this build.
- **A real SMS or email gateway.** Notifications are written, previewed and logged, and a send is
  recorded as **queued for the outbox** with the exact address, subject and body a gateway would
  receive. Nothing claims a delivery that did not happen.
- **Participation and exam marks.** Attendance is the part of the performance score this
  slice has.
- **Printable per-student reports.** The per-student view is on screen and the reports export to CSV; a
  printable single-student sheet is not built.
- **A repeating session rule.** The weekly pattern lives on the course (its weekly slot), not on a
  stored recurrence, so there is no "every Saturday for ten weeks" generator.
- **A service worker over plain HTTP.** The phone page caches itself with a service worker, which a
  browser only allows on localhost or HTTPS. On the centre's plain-HTTP Wi-Fi the page needs one
  online load; the queue itself works either way.

The Traceability page marks each of these as *Partial* or *Out of scope* rather than
pretending otherwise.

---

## 8. Change log

### 11 December 2026, third round, stage 3 (part nine): a check-in with no connection

The audit's tenth gap, the last one: attendance needed the server, so a room with no signal could
not take it.

1. **The phone keeps the check-in.** If the server cannot be reached, the check-in page saves the
   class and the time on the phone and says **saved on this phone**, with the plain sentence that
   nothing is recorded at the centre until it is sent.
2. **`POST /api/attendance/sync`** takes what the phone saved. The timestamp is the one taken when
   the student scanned, so a code that has since closed or expired still counts for the class it
   was shown in; a stamp outside that class is refused.
3. **Never twice.** Each saved item carries its own id, and a student and a session pair is unique,
   so a resend answers *duplicate* with the record that already exists instead of writing another.
   The record is marked **QR, sent later** so the desk can see how it arrived.
4. **The page opens with no signal too**: a service worker caches the page and the class it was
   opened for, so the screen still says which class this is.
5. **Traceability**: R53. **The smoke test grew from 284 to 294 checks.**

### 11 December 2026, third round, stage 3 (part eight): changing a session

The other half of the audit's twelfth gap: a session could be opened and closed but never corrected.

1. **`PUT /api/sessions/:id`**: date, start time, length, room, topic, and open or closed. A teacher
   can change only their own sessions; the desk and the manager can change any.
2. **Closing through the edit kills the QR code** at that moment, and reopening starts a fresh one.
   A session that already has check-ins cannot move to another course (`409`), because those records
   would point at a class the students are not in.
3. **A Change session button** on the session panel opens the form.
4. **Traceability**: R52. **The smoke test grew from 275 to 284 checks.**
5. **Not built**: recurrence. The weekly pattern stays on the course's weekly slot rather than a
   stored repeat rule.

### 11 December 2026, third round, stage 3 (part seven): the week as a grid

The audit's tenth gap: the timetable was a list of sessions, so nobody could see a week at a glance.

1. **`GET /api/schedule/weekly`**: seven days, Saturday first, each day carrying the repeating course
   slots and the dated sessions on top of them. A session that is not on the repeating pattern still
   shows, so a one-off class is not invisible.
2. **A Weekly schedule screen** for the manager, the secretary and the teacher, with the room, the
   teacher, the seats and, for a session, how many have checked in and whether it is open or closed.
3. **A teacher sees only their own courses** on the grid, as everywhere else.
4. **Traceability**: R51. **The smoke test grew from 267 to 275 checks.**

### 11 December 2026, third round, stage 3 (part six): one student's performance

The audit's ninth gap: no per-student view, so a teacher could not answer "how is this one doing".

1. **`GET /api/students/:id/performance`**: attendance per course, month by month over six months,
   and the recent sessions with attended or missed. A teacher can open it only for a student in one
   of their own courses (`403` otherwise).
2. **A Performance button on each student row** opens the view: the overall rate, a row per course,
   the monthly bars and the last few sessions.
3. **Attendance only, and the screen says so.** This slice stores a check-in per session and no
   marks, so the view states plainly that marks and grades are not recorded instead of inventing a
   score.
4. **Traceability**: R50. **The smoke test grew from 258 to 267 checks.**

### 11 December 2026, third round, stage 3 (part five): the teacher's class list

The audit's eighth gap: a teacher could see a course but not touch the students in it, so every
change to a class list went through the secretary.

1. **`GET`, `POST` and `DELETE /api/courses/:id/students`.** The teacher of a course adds a
   student who is already registered at the centre, and takes one out again. The secretary can do
   it for any course. A teacher reaching another teacher's course gets `403`.
2. **The class list is not the course request.** A student whose request is still waiting for the
   secretary cannot be added from here (`409`, and the screen marks them "waiting for the
   secretary"), so her decision keeps its place.
3. **The seat count stays guarded.** A teacher adding over the count gets `409` with the seats;
   accepting over the count is still the secretary's call, as it is when she accepts a request.
4. **Names and codes only.** A teacher's class list never carries a parent number or a fee
   position. Removing a student keeps the enrolment row as `removed`, so attendance history still
   reads, and a student taken out of their last course does not fall back into it.
5. **A Students button on each course** opens the list with a Remove on each row and a picker of
   the students who could still be added.
6. **Traceability**: R49. **The smoke test grew from 238 to 258 checks.**

### 11 December 2026, third round, stage 3 (part four): the course editor

The audit's seventh gap: three seeded courses and a read-only API, so the manager could not add a
course, set its fee or change its capacity, which the document gives him as a core job.

1. **`POST`, `PUT` and `DELETE /api/courses`**, manager only: name, subject, level, teacher, room,
   weekly slot, monthly fee, seats and the centre's share.
2. **A Courses screen for the staff.** The manager creates and edits courses, switches one off or
   deletes it; the secretary and the teacher see the list (a teacher sees their own courses).
3. **A course with students or sessions is not deleted**: the answer is `409` with the counts, and
   the manager switches it off instead so the records behind it stay readable.
4. **Traceability**: R48. **The smoke test grew from 225 to 238 checks.**

### 11 December 2026, third round, stage 3 (part three): the desk corrects a payment

The audit's thirteenth gap: the secretary could not enter the payment date, could not set a payment
to paid, and a wrongly recorded payment could only be left pending.

1. **`PUT /api/payments/:id`**: the amount, the purpose, the method, the note and the paid date can be
   corrected. The secretary may do it while the payment is not yet approved; the manager at any time.
   Only the manager can set a status.
2. **`POST /api/payments/:id/paid`**: the desk marks the money as received, which moves the payment
   from `pending` to `paid`. The manager's approval is still the only thing that makes the fee count,
   so the fee position shows received-but-unapproved money as waiting, with an `inHandEGP` figure.
3. **On the Payments screen** the records table shows the three states, with **Money received** and
   **Edit** for the secretary and **Approve** and **Edit** for the manager.
4. **Traceability**: R47. **The smoke test grew from 213 to 225 checks.**

### 11 December 2026, third round, stage 3 (part two): the student pays

The audit's eleventh gap: the student saw the dues and the history but had no way to act.

1. **`POST /api/student/payments`**: the signed-in student picks a course, an amount and a method
   (cash, card at the desk, or transfer) and confirms. The payment is created as `pending` with
   `source: 'student'` and the chosen method, and the desk sees it in the payment records.
2. **On the student dashboard** a **Pay fees** button appears while money is due, with the amount
   defaulted to what is owed. Asking for more than is owed answers `409`.
3. **The money is still taken and approved at the desk**: there is no card gateway in this build, and
   the screen says so instead of pretending the payment is complete.
4. **Traceability**: R46. **The smoke test grew from 204 to 213 checks.**

### 11 December 2026, third round, stage 3 (part one): attendance corrections

The audit's ninth gap: a mistaken check-in stayed in the record and in the percentage for ever.

1. **`PUT /api/attendance/:id` and `DELETE /api/attendance/:id`**, manager and secretary. The time,
   the method and the student the record belongs to can be corrected; moving a record to a student
   who already has one in that session answers `409`.
2. **On the Attendance screen** each row in the checked-in table carries Edit and Delete for those
   two roles (not for a teacher, who sees the list read-only).
3. **Every correction is an audit row**, so the change is stored with the user and the time, which is
   what the document asks for.
4. **Traceability**: R45. **The smoke test grew from 195 to 204 checks.**

### 11 December 2026, third round, stage 2 (part four): parent notifications

The audit's fifth gap, and the document's headline benefit: the parents hear about an absence the
same day. Nothing was sent before this.

1. **A notifications table and a Notifications screen** (manager and secretary): pick an absence
   notice, the monthly report or a note, choose the channel (SMS to the parent phone, email to the
   parent address), and **preview the exact address and words before anything is sent**. Send is a
   separate action inside the preview.
2. **The log**: every message with its student, channel, address, subject, state, time and who sent
   it. `GET /api/notifications`.
3. **The monthly body is the same text the Reports screen shows**, so what the desk reads out is what
   the parent receives.
4. **Honesty about delivery**: no gateway is configured, so a send is recorded as queued for the
   outbox with exactly what a gateway would receive. The screen says so; nothing claims a delivery.
5. **`GET /api/sessions/:id/absentees`** lists who did not check in, with the parent contact, which is
   what the absence notice is built from.
6. **Traceability**: R44. **The smoke test grew from 183 to 195 checks.**

### 11 December 2026, third round, stage 2 (part three): reports

The audit's fourth gap: the document's "Generate Report" and "View Reports" had no screen and no
endpoint, and the only summary was the dashboard.

1. **One report endpoint, three audiences.** `GET /api/reports?from=&to=&courseId=` returns
   attendance and money per student and per course for a date range. The manager and the secretary
   get the whole centre; a teacher gets their own courses only, which the server enforces.
2. **A Reports screen** with the range, a course filter, **Print** (a print stylesheet hides the app
   around the numbers) and **Export CSV** built from the rows on screen.
3. **The monthly parent report.** `GET /api/reports/parent/:studentId?month=` returns the
   attendance session by session, the rate, the payments and the fee position, plus a text version
   ready to read over the phone or send. Manager and secretary only.
4. **Traceability**: R42 (reports for the three staff roles) and R43 (the parent report).
5. **The smoke test grew from 170 to 183 checks**, including the teacher's scope, a backwards date
   range, and the parent report refusing a teacher.

### 11 December 2026, third round, stage 2 (part two): expenses and profit

The audit's sixth gap: the system had revenue only, so nobody could answer "what is the actual
profit", which is the problem statement of the whole document.

1. **A new `expenses` table and screen.** Categories rent, electricity, water, maintenance, salaries
   (and other), recorded and corrected by the manager, per month.
2. **Profit.** `GET /api/finance/summary` returns revenue (approved payments), expenses, the profit
   and the margin, the split by category, and the months on file. The manager's dashboard carries the
   same profit line; the secretary and the teacher do not see it.
3. **The two kinds of money are now separate.** What the teachers pay the centre is income and stays
   on the Payments screen, relabelled "money the teachers paid the centre"; the centre's own costs
   are on Expenses & profit. The old screen called the teachers' payments "expenses", which was wrong.
4. **Traceability**: R40 (expenses by category) and R41 (profit) with the new screen.
5. **The smoke test grew from 154 to 170 checks**, including that an expense lowers the profit by its
   amount and that deleting it puts the profit back.

### 11 December 2026, third round, stage 2 (part one): accounts and roles

The audit's first two gaps: the centre could not create a staff account, change a role or reset a
password, and a student registered at the desk had no login at all.

1. **Accounts are managed from the app.** `GET/POST /api/users`, `PUT /api/users/:id`,
   `DELETE /api/users/:id` and `POST /api/users/:id/password`, all manager-only, behind a new
   **Staff & accounts** screen: create an account for any of the four roles, change a role,
   switch an account off, reset a password, delete one. A generated password is shown once.
2. **A student the secretary registers gets a working login.** The account is created with the
   student, the password is shown once in the same step, and the login goes when the student goes.
3. **Guards**: the last active manager cannot be deleted or switched off, a teacher who still
   teaches a course cannot be deleted, and switching off an account or resetting a password ends
   that account's open sessions.
4. **Traceability**: R38 (accounts and roles) and R39 (password reset and the student login), plus
   the new screen.
5. **The smoke test grew from 128 to 154 checks.**

### 11 December 2026, third round (after the use-case audit)

The audit went through the 26 use cases of the requirements document against the running
system. This round closes the three defects it found; the missing use cases and the partial
ones follow in the next two stages.

1. **A student code can no longer be given to two students.** The code was `1001 + the number
   of students`, so removing a student from the middle of the list made the next registration
   take a code somebody already held, and check-in took the first match. Codes now come from
   the highest code on file, are unique, and are never reused; existing codes are untouched,
   and a database that already holds a duplicate is repaired on start.
2. **Logout ends the session on the server.** A new `userSessions` table holds one row per
   sign-in, the token carries that row's `jti`, and logout revokes it: `GET /api/auth/me` with
   the same token answers `401` afterwards. The screen also asks for confirmation before it
   signs out, which the document asked for and the demo did not have.
3. **Check-in asks who the student is.** `POST /api/attendance/checkin` is student-only and
   takes the identity from the signed-in student's token; a body naming a classmate answers
   `403`, and the public QR page no longer carries the class list. The phone remembers the
   sign-in, so from the second class on it is still one tap.
4. **Traceability**: R37 (the check-in belongs to a student) added; R3, R4 and R9 rewritten for
   the new behaviour.
5. **The smoke test grew from 108 to 128 checks**, including the removed-student code case, the
   token that must stop working after logout, and the four ways a check-in can be refused.

### 11 December 2026

Asked for after the first demo, and done in this version:

1. **Only the secretary can generate the QR code.** `POST /api/sessions/:id/qr` accepts the
   secretary role only, so the manager and the teacher get `403`; the button is hidden for them
   too, and their screen says the code comes from the front desk. Closing a session, and seeing
   the code, are unchanged.
2. **The student dashboard, and a Courses tab.** The dashboard is one request
   (`GET /api/student/dashboard`): the courses they are in, their absences and attendance rate,
   the fee position, the latest payments and the next session. The Courses tab
   (`GET /api/student/courses`) lists every course at the centre and marks the ones they are in;
   **Ask to join** creates a pending request that the secretary sees on the Payments screen.
3. **Payments per role.** The Payments screen now has three views: the teacher's own lesson
   money and share, the secretary's lesson money plus the centre's share, and the manager's
   expenses section with the payments teachers make to the centre. Each course stores the
   percentage the centre keeps; a new `centerPayments` table records the teachers' payments.

Extra changes made while going through the system:

4. **A student can be in more than one course.** A new `enrollments` table; the monthly fee is
   the sum of the courses, and check-in accepts any course the student is enrolled in.
5. **Existing databases upgrade themselves.** `lib/store.js` migrates an old `data/db.json` on
   start instead of asking for it to be deleted.
6. **A money-split card on the dashboard**, so the centre's share, the teachers' share and what
   was paid to the centre are visible at a glance.
7. **Traceability extended**: three new requirements (R31 the secretary-only QR code, R32 the
   student dashboard and Courses tab, R33 payments per role), the new screens, and R27 updated
   now that a student can ask for a course.
8. **The smoke test grew from 44 to 65 checks**, including the three role rules above.

### 11 December 2026, second round

Asked for after reading the first version:

9. **The teacher no longer sees the students' payments.** `GET /api/payments` and
   `GET /api/payments/status` answer `403` to a teacher; the Payments screen keeps their own
   account (lessons collected, share, what they owe the centre) and drops the payment table.
   The teacher's student list is their own classes only, without the parents' numbers or the
   fee position, and their dashboard shows their share instead of the students' debt.
10. **The secretary decides a course request, not the manager.** `POST /api/enrollments/:id/approve`
   and `/reject` accept the secretary role only; the manager gets `403`, and approving a fee no
   longer enrols anyone. A fee for a refused request answers `409`.
11. **Seats in every course.** The request row shows `7 / 18` and marks a full room; accepting
   into a full course answers `409` unless the secretary accepts anyway. An older database gets a
   default capacity when it upgrades.
12. **Traceability extended** with R34 (the teacher's own account only), R35 (the secretary
   decides the request) and R36 (seat capacity), and R32/R33 rewritten for the new flow.
13. **Smaller fixes**: the course list counts students from `enrollments` instead of the old
   single `students.courseId`, a teacher's session list, session detail and close are limited to
   their own courses, the dashboard's pending count is scoped to the teacher's courses, and
   deleting a student takes their enrolment rows with them.



