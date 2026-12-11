'use strict';
/*
 * Educational Center System - demo API server.
 *
 * Layers, top to bottom (the structure the course lecture describes):
 *   1. HTTP / router      - reads the request, picks a route, checks the role
 *   2. Service layer      - the business rules (payments need approval, a QR
 *                           expires, a student checks in once, and so on)
 *   3. Data access        - lib/store.js
 *   4. Database           - data/db.json, one JSON document with tables
 *
 * Run it with:  node server.js
 * Nothing to install: the only dependencies are Node's own modules.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const store = require('./lib/store');
const auth = require('./lib/auth');
const qr = require('./lib/qr');
const { REQUIREMENTS, SCREENS } = require('./lib/traceability');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 1024 * 512;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function fail(status, message, extra) {
  throw new HttpError(status, message, extra);
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function todayStr(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function monthStr(date = new Date()) {
  return todayStr(date).slice(0, 7);
}

function nowIso() {
  return new Date().toISOString();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(400, 'Request body is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        const parsed = JSON.parse(text);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new HttpError(400, 'Request body must be valid JSON.'));
      }
    });
    req.on('error', () => reject(new HttpError(400, 'Could not read the request body.')));
  });
}

function sendJson(res, status, payload) {
  const body = payload === undefined ? '' : JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  });
  res.end(body);
}

function sendEmpty(res, status) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end();
}

// ---------------------------------------------------------------------------
// Service layer: business rules
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Enrolments: one row per student per course
// A student can be in more than one course. The row starts as 'pending' when
// the student asks for a course from their Courses tab, and becomes 'active'
// when the secretary accepts it: she is the one who knows how many students are
// in the room. The manager approves the money, never the seat. students.courseId
// is kept as the first course, so a database written before enrolments existed
// still reads correctly.
// ---------------------------------------------------------------------------
function enrollmentsOf(studentId, status) {
  return store.where('enrollments', (e) => e.studentId === studentId && (!status || e.status === status));
}

function activeCourseIds(student) {
  const ids = enrollmentsOf(student.id, 'active').map((e) => e.courseId);
  if (ids.length) return ids;
  return student.courseId ? [student.courseId] : [];
}

function pendingCourseIds(student) {
  return enrollmentsOf(student.id, 'pending').map((e) => e.courseId);
}

function courseRows(ids) {
  return ids.map((id) => store.byId('courses', id)).filter(Boolean);
}

function enrolledStudents(courseId) {
  return store.where('students', (s) => s.active && activeCourseIds(s).includes(courseId));
}

function isEnrolled(student, courseId) {
  return activeCourseIds(student).includes(courseId);
}

function courseFeeTotal(student) {
  return courseRows(activeCourseIds(student)).reduce((sum, course) => sum + Number(course.feeEGP || 0), 0);
}

// The part of a payment the centre keeps. Each course stores its own percentage.
function centerPercent(courseId) {
  const course = store.byId('courses', courseId);
  const percent = course ? Number(course.centerSharePercent) : NaN;
  return Number.isFinite(percent) ? percent : 30;
}

function centerShareOf(payment) {
  return Math.round((Number(payment.amountEGP) * centerPercent(payment.courseId)) / 100);
}

// BR: the fee for a course is due once a month. What a student still owes is the
// course fee minus everything the manager approved this month.
function feePosition(student, month = monthStr()) {
  // The monthly fee is the sum of the courses the student is enrolled in.
  const fee = courseFeeTotal(student);
  const approved = store
    .where('payments', (p) => p.studentId === student.id && p.month === month && p.status === 'approved')
    .reduce((sum, p) => sum + p.amountEGP, 0);
  // Money the desk has taken but the manager has not approved yet: 'pending' is
  // recorded at the desk, 'paid' means the cash is in hand. Neither counts as
  // paid until the manager approves it.
  const waiting = store
    .where('payments', (p) => p.studentId === student.id && p.month === month && ['pending', 'paid'].includes(p.status))
    .reduce((sum, p) => sum + p.amountEGP, 0);
  const inHand = store
    .where('payments', (p) => p.studentId === student.id && p.month === month && p.status === 'paid')
    .reduce((sum, p) => sum + p.amountEGP, 0);
  const outstanding = Math.max(0, fee - approved);
  let status = 'unpaid';
  if (outstanding === 0) status = 'paid';
  else if (approved > 0) status = 'partial';
  return { feeEGP: fee, paidEGP: approved, pendingEGP: waiting, inHandEGP: inHand, outstandingEGP: outstanding, status };
}

function studentView(student, month = monthStr()) {
  const courses = courseRows(activeCourseIds(student));
  const position = feePosition(student, month);
  return {
    id: student.id,
    code: student.code,
    name: student.name,
    grade: student.grade,
    phone: student.phone,
    email: student.email,
    parentName: student.parentName,
    parentPhone: student.parentPhone,
    parentEmail: student.parentEmail,
    courseId: courses.length ? courses[0].id : student.courseId,
    courseName: courses.map((course) => course.name).join(' + '),
    courses: courses.map((course) => ({
      id: course.id,
      name: course.name,
      subject: course.subject,
      teacherName: userName(course.teacherId),
    })),
    requestedCourses: courseRows(pendingCourseIds(student)).map((course) => ({ id: course.id, name: course.name })),
    enrolledAt: student.enrolledAt,
    active: student.active,
    ...position,
  };
}

function userName(id) {
  const user = store.byId('users', id);
  return user ? user.name : 'system';
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

// Student codes: S-1001, S-1002, ... The number comes from the highest code on
// file, never from the number of students. Removing a student from the middle
// of the list must not hand that live code to the next registration, so a code
// is unique, and a code that was ever issued is never given to anyone else.
function nextStudentCode() {
  let highest = 1000;
  for (const student of store.all('students')) {
    const match = String(student.code || '').match(/^S-(\d+)$/);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  const taken = new Set(store.all('students').map((student) => String(student.code || '').toUpperCase()));
  let candidate = highest + 1;
  while (taken.has(`S-${candidate}`)) candidate += 1;
  return `S-${candidate}`;
}

// A session row per sign-in. The token carries its jti; a token whose session
// row is revoked stops working, which is what makes logout end the session on
// the server and not only in the browser tab.
function openSession(user, token, req) {
  const payload = auth.readToken(token);
  const row = {
    id: store.nextId('userSessions', 'USN'),
    jti: payload.jti,
    userId: user.id,
    role: user.role,
    createdAt: nowIso(),
    expiresAt: new Date(payload.exp * 1000).toISOString(),
    revokedAt: null,
    address: (req && req.socket && req.socket.remoteAddress) || '',
  };
  store.insert('userSessions', row);
  return row;
}

function sessionOf(jti) {
  if (!jti) return null;
  return store.find('userSessions', (row) => row.jti === jti) || null;
}

// BR: every significant action is stored with the user and the time.
function audit(actorId, action, entity, entityId, detail) {
  store.insert('audit', {
    id: store.nextId('audit', 'LOG'),
    action,
    entity,
    entityId,
    actorId: actorId || 'system',
    at: nowIso(),
    detail,
  });
}

function sessionQrState(session) {
  if (session.status !== 'open') return 'closed';
  if (!session.qrToken) return 'none';
  if (session.qrExpiresAt && new Date(session.qrExpiresAt).getTime() < Date.now()) return 'expired';
  return 'active';
}

function sessionView(session) {
  const course = store.byId('courses', session.courseId);
  const enrolled = enrolledStudents(session.courseId).length;
  const present = store.where('attendance', (a) => a.sessionId === session.id).length;
  return {
    id: session.id,
    courseId: session.courseId,
    courseName: course ? course.name : '',
    subject: course ? course.subject : '',
    teacherName: course ? userName(course.teacherId) : '',
    room: session.room,
    date: session.date,
    startTime: session.startTime,
    durationMinutes: session.durationMinutes,
    topic: session.topic,
    status: session.status,
    enrolled,
    present,
    qrState: sessionQrState(session),
    qrIssuedAt: session.qrIssuedAt || null,
    qrExpiresAt: session.qrExpiresAt || null,
  };
}

function attendanceRows(sessionId) {
  return store
    .where('attendance', (a) => a.sessionId === sessionId)
    .sort((a, b) => new Date(a.checkedInAt) - new Date(b.checkedInAt))
    .map((a) => {
      const student = store.byId('students', a.studentId);
      return {
        id: a.id,
        studentId: a.studentId,
        studentCode: student ? student.code : '',
        studentName: student ? student.name : '(removed)',
        checkedInAt: a.checkedInAt,
        method: a.method,
        // A check-in saved on the phone and sent later says so on the record.
        methodLabel: a.method === 'qr-offline' ? 'QR, sent later' : a.method === 'qr' ? 'QR scan' : 'Entered by hand',
        feeWarning: a.feeWarning,
        recordedBy: userName(a.recordedBy),
      };
    });
}

function lastSevenDays() {
  const days = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    days.push(todayStr(day));
  }
  return days;
}

function dashboard(user) {
  const month = monthStr();
  const teacherCourses = user.role === 'teacher'
    ? store.where('courses', (c) => c.teacherId === user.id).map((c) => c.id)
    : null;

  const students = store.where('students', (s) => s.active &&
    (!teacherCourses || activeCourseIds(s).some((id) => teacherCourses.includes(id))));

  const todaySessions = store.where('sessions', (s) => s.date === todayStr() &&
    (!teacherCourses || teacherCourses.includes(s.courseId)));

  const todaySessionIds = new Set(todaySessions.map((s) => s.id));
  const presentToday = store.where('attendance', (a) => todaySessionIds.has(a.sessionId)).length;
  const expectedToday = todaySessions.reduce((sum, s) => sum + enrolledStudents(s.courseId).length, 0);

  const positions = students.map((s) => studentView(s, month));
  const collected = store
    .where('payments', (p) => p.month === month && p.status === 'approved' &&
      (!teacherCourses || teacherCourses.includes(p.courseId)))
    .reduce((sum, p) => sum + p.amountEGP, 0);
  const outstanding = positions.reduce((sum, s) => sum + s.outstandingEGP, 0);
  const pendingApprovals = store.where('payments', (p) => p.status === 'pending' &&
    (!teacherCourses || teacherCourses.includes(p.courseId))).length;
  const pendingEnrolments = store.where('enrollments', (e) => e.status === 'pending').length;

  // Money split: the centre keeps a percentage of every lesson, the teacher the
  // rest, and the teacher pays that share to the centre (the manager's expenses).
  const monthApproved = store.where('payments', (p) => p.month === month && p.status === 'approved' &&
    (!teacherCourses || teacherCourses.includes(p.courseId)));
  const centerShareEGP = monthApproved.reduce((sum, p) => sum + centerShareOf(p), 0);
  const teacherPaidEGP = store.where('centerPayments', (p) => p.month === month &&
    (!teacherCourses || teacherCourses.includes(p.courseId)))
    .reduce((sum, p) => sum + p.amountEGP, 0);

  const trend = lastSevenDays().map((day) => {
    const ids = new Set(store
      .where('sessions', (s) => s.date === day && (!teacherCourses || teacherCourses.includes(s.courseId)))
      .map((s) => s.id));
    return {
      date: day,
      present: store.where('attendance', (a) => ids.has(a.sessionId)).length,
    };
  });

  const byCourse = store.all('courses')
    .filter((c) => !teacherCourses || teacherCourses.includes(c.id))
    .map((c) => {
      const seats = courseSeatInfo(c.id);
      return {
        courseId: c.id,
        name: c.name,
        students: seats.enrolled,
        feeEGP: c.feeEGP,
        room: seats.room,
        capacity: seats.capacity,
        seatsLeft: seats.seatsLeft,
      };
    });

  const recent = store.all('audit')
    .filter((entry) => !String(entry.action).startsWith('auth.'))
    .slice()
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, 8)
    .map((entry) => ({
      id: entry.id,
      action: entry.action,
      detail: entry.detail,
      actor: userName(entry.actorId),
      at: entry.at,
    }));

  // Revenue minus the centre's own running costs: the figure the document's
  // problem statement is about. Only the manager sees it.
  const expensesEGP = store.where('expenses', (e) => e.month === month).reduce((sum, e) => sum + e.amountEGP, 0);

  const cards = {
    students: students.length,
    expensesEGP,
    profitEGP: collected - expensesEGP,
    sessionsToday: todaySessions.length,
    presentToday,
    expectedToday,
    attendanceRateToday: expectedToday ? Math.round((presentToday / expectedToday) * 100) : 0,
    collectedEGP: collected,
    centerShareEGP,
    teacherShareEGP: collected - centerShareEGP,
    teacherPaidEGP,
    outstandingEGP: outstanding,
    pendingApprovals,
    pendingEnrolments,
    unpaidStudents: positions.filter((p) => p.status !== 'paid').length,
  };
  // A teacher's dashboard is their classes and their own account with the
  // centre. What the students still owe, and the approvals waiting at the desk,
  // are not theirs to see, so those numbers never leave the server for a teacher.
  if (user.role !== 'manager') {
    delete cards.expensesEGP;
    delete cards.profitEGP;
  }
  if (user.role === 'teacher') {
    delete cards.outstandingEGP;
    delete cards.unpaidStudents;
    delete cards.pendingApprovals;
    delete cards.pendingEnrolments;
  }

  return {
    role: user.role,
    generatedAt: nowIso(),
    month,
    cards,
    trend,
    byCourse,
    recent,
  };
}

// ---------------------------------------------------------------------------
// Route table
// Each route carries the metadata the traceability page shows, so the
// documentation and the code cannot drift apart.
// ---------------------------------------------------------------------------
const routes = [];

function route(method, pattern, meta, handler) {
  const keys = [];
  const regex = new RegExp(`^${pattern.replace(/:[A-Za-z]+/g, (match) => {
    keys.push(match.slice(1));
    return '([^/]+)';
  })}$`);
  routes.push({ method, pattern, regex, keys, handler, ...meta });
}

// --- Authentication -------------------------------------------------------

route('POST', '/api/auth/login', {
  roles: 'public',
  summary: 'Sign in with a role, an email and a password',
  screen: 'Login',
  requirements: ['R1'],
  codes: '200 OK, 400 Bad Request, 401 Unauthorized',
}, async (ctx) => {
  const { email, password, role } = ctx.body;
  if (!email || !password || !role) {
    fail(400, 'Role, email and password are required.', { fields: ['role', 'email', 'password'] });
  }
  const user = store.find('users', (u) => String(u.email).toLowerCase() === String(email).trim().toLowerCase());
  // One message for every failure: wrong email, wrong password or wrong role.
  if (!user || !user.active || user.role !== role || !auth.verifyPassword(password, user.passwordHash)) {
    fail(401, 'Invalid email or password.');
  }
  const token = auth.createToken({ sub: user.id, role: user.role, name: user.name });
  const session = openSession(user, token, ctx.req);
  audit(user.id, 'auth.login', 'users', user.id, `${user.name} signed in as ${user.role}`);
  return { status: 200, body: { token, user: publicUser(user), sessionId: session.id } };
});

route('POST', '/api/auth/logout', {
  roles: ['manager', 'secretary', 'teacher', 'student'],
  summary: 'End the session',
  screen: 'All screens',
  requirements: ['R3'],
  codes: '204 No Content, 401 Unauthorized',
}, async (ctx) => {
  // The token stays signed and unexpired, so the server has to remember that
  // this session is over: the row it was issued with is marked revoked and
  // every later request with that token answers 401.
  const session = sessionOf(ctx.user.sessionJti);
  if (session) store.update('userSessions', session.id, { revokedAt: nowIso(), endedBy: ctx.user.id });
  audit(ctx.user.id, 'auth.logout', 'users', ctx.user.id, `${ctx.user.name} signed out`);
  return { status: 204 };
});

route('GET', '/api/auth/me', {
  roles: ['manager', 'secretary', 'teacher', 'student'],
  summary: 'The signed-in user and role',
  screen: 'All screens',
  requirements: ['R2'],
  codes: '200 OK, 401 Unauthorized',
}, async (ctx) => ({ status: 200, body: { user: publicUser(store.byId('users', ctx.user.id)) } }));

// --- Students -------------------------------------------------------------

route('GET', '/api/students', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'List students with course and fee position',
  screen: 'Students',
  requirements: ['R6', 'R15', 'R34'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const isTeacher = ctx.user.role === 'teacher';
  const myCourses = isTeacher
    ? store.where('courses', (c) => c.teacherId === ctx.user.id).map((c) => c.id)
    : null;
  const students = store.where('students', (s) => s.active &&
    (!myCourses || activeCourseIds(s).some((id) => myCourses.includes(id))))
    .map((s) => {
      const view = studentView(s);
      if (!isTeacher) return view;
      // A teacher needs the names on their class list, nothing else: no parent
      // numbers and no fee position, because the money is between the student,
      // the desk and the centre.
      return {
        ...view,
        parentName: '',
        parentPhone: '',
        parentEmail: '',
        feeEGP: null,
        paidEGP: null,
        pendingEGP: null,
        outstandingEGP: null,
        status: null,
      };
    });
  return { status: 200, body: { students } };
});

route('POST', '/api/students', {
  roles: ['manager', 'secretary'],
  summary: 'Register a new student',
  screen: 'Students',
  requirements: ['R4'],
  codes: '201 Created, 400 Bad Request, 403 Forbidden',
}, async (ctx) => {
  const body = ctx.body;
  const required = ['name', 'grade', 'phone', 'parentName', 'parentPhone', 'email', 'courseId'];
  const missing = required.filter((field) => !String(body[field] || '').trim());
  if (missing.length) {
    fail(400, `Missing required field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`, { fields: missing });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.email))) {
    fail(400, 'The student email is not a valid email address.', { fields: ['email'] });
  }
  const course = store.byId('courses', body.courseId);
  if (!course) fail(400, 'The selected course does not exist.', { fields: ['courseId'] });

  const student = store.insert('students', {
    id: store.nextId('students', 'STU'),
    code: nextStudentCode(),
    name: String(body.name).trim(),
    grade: String(body.grade).trim(),
    phone: String(body.phone).trim(),
    email: String(body.email).trim(),
    parentName: String(body.parentName).trim(),
    parentPhone: String(body.parentPhone).trim(),
    parentEmail: String(body.parentEmail || '').trim(),
    courseId: course.id,
    enrolledAt: nowIso(),
    active: true,
  });
  // A student the desk registers has to be able to sign in: the dashboard, the
  // Courses tab and the check-in page all need their own account. The password
  // is generated once and shown to the secretary to hand over.
  const login = createStudentLogin(student, generatePassword());
  audit(ctx.user.id, 'student.created', 'students', student.id, `${student.name} registered in ${course.name}`);
  return {
    status: 201,
    body: {
      student: studentView(student),
      login: login.password
        ? { email: login.user.email, password: login.password }
        : { email: login.user.email, password: null, note: 'This student already had a login; its password was not changed.' },
    },
  };
});

route('PUT', '/api/students/:id', {
  roles: ['manager', 'secretary'],
  summary: 'Update a student record',
  screen: 'Students',
  requirements: ['R5'],
  codes: '200 OK, 400 Bad Request, 404 Not Found',
}, async (ctx) => {
  const student = store.byId('students', ctx.params.id);
  if (!student) fail(404, 'Student not found.');
  const allowed = ['name', 'grade', 'phone', 'email', 'parentName', 'parentPhone', 'parentEmail', 'courseId'];
  const patch = {};
  for (const key of allowed) {
    if (ctx.body[key] !== undefined) patch[key] = String(ctx.body[key]).trim();
  }
  if (patch.courseId && !store.byId('courses', patch.courseId)) {
    fail(400, 'The selected course does not exist.', { fields: ['courseId'] });
  }
  if (patch.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.email)) {
    fail(400, 'The student email is not a valid email address.', { fields: ['email'] });
  }
  const updated = store.update('students', student.id, patch);
  audit(ctx.user.id, 'student.updated', 'students', student.id, `${updated.name} record updated`);
  return { status: 200, body: { student: studentView(updated) } };
});

route('DELETE', '/api/students/:id', {
  roles: ['manager'],
  summary: 'Remove a student and their records',
  screen: 'Students',
  requirements: ['R5'],
  codes: '204 No Content, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const student = store.byId('students', ctx.params.id);
  if (!student) fail(404, 'Student not found.');
  for (const row of store.where('attendance', (a) => a.studentId === student.id)) store.remove('attendance', row.id);
  for (const row of store.where('payments', (p) => p.studentId === student.id)) store.remove('payments', row.id);
  for (const row of store.where('enrollments', (e) => e.studentId === student.id)) store.remove('enrollments', row.id);
  for (const account of store.where('users', (u) => u.studentId === student.id)) {
    for (const session of store.where('userSessions', (row) => row.userId === account.id)) store.remove('userSessions', session.id);
    store.remove('users', account.id);
  }
  store.remove('students', student.id);
  audit(ctx.user.id, 'student.removed', 'students', student.id, `${student.name} removed with their records and login`);
  return { status: 204 };
});

// --- User accounts: staff, roles and passwords (manager only) -------------
// Every role has an account row. Before this existed, accounts came from the
// seed file only: the centre could not hire a secretary, change a role, switch
// an account off or reset a password, and a student registered at the desk got
// no login at all.

const ROLES = ['manager', 'secretary', 'teacher', 'student'];

function userView(user) {
  const student = user.studentId ? store.byId('students', user.studentId) : null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active !== false,
    createdAt: user.createdAt || null,
    studentId: user.studentId || null,
    studentCode: student ? student.code : null,
    linkedStudent: student ? student.name : null,
  };
}

// A password the secretary can read out once and the student can change later.
// No 0/O/1/l, so it survives being read aloud at a busy desk.
function generatePassword(length = 8) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = require('crypto').randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

// The login a student gets: built from their code, the same shape the seed uses
// (S-1015 -> s1015@student.center.test).
function studentLoginEmail(code) {
  return `${String(code).replace('-', '').toLowerCase()}@student.center.test`;
}

function createStudentLogin(student, password) {
  const email = studentLoginEmail(student.code);
  const existing = store.find('users', (u) => String(u.email).toLowerCase() === email);
  if (existing) return { user: existing, password: null };
  const user = store.insert('users', {
    id: store.nextId('users', 'USR'),
    name: student.name,
    email,
    role: 'student',
    studentId: student.id,
    passwordHash: auth.hashPassword(password),
    active: true,
    createdAt: nowIso(),
  });
  return { user, password };
}

function emailTaken(email, exceptId) {
  const value = String(email).toLowerCase();
  return store.all('users').some((u) => String(u.email).toLowerCase() === value && u.id !== exceptId);
}

route('GET', '/api/users', {
  roles: ['manager'],
  summary: 'Every account, with its role, its state and the student it belongs to',
  screen: 'Staff & accounts',
  requirements: ['R38', 'R39'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const role = ctx.query.get('role');
  const users = store.all('users')
    .filter((u) => !role || u.role === role)
    .map(userView)
    .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  const counts = {};
  for (const r of ROLES) counts[r] = users.filter((u) => u.role === r).length;
  return { status: 200, body: { users, counts, roles: ROLES } };
});

route('POST', '/api/users', {
  roles: ['manager'],
  summary: 'Create an account for any role, with a password set or generated',
  screen: 'Staff & accounts',
  requirements: ['R38', 'R39'],
  codes: '201 Created, 400 Bad Request, 403 Forbidden, 409 Conflict',
}, async (ctx) => {
  const { name, email, role, password, studentId } = ctx.body;
  const missing = ['name', 'email', 'role'].filter((field) => !String(ctx.body[field] || '').trim());
  if (missing.length) fail(400, `Missing required field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`, { fields: missing });
  if (!ROLES.includes(String(role))) fail(400, `The role must be one of: ${ROLES.join(', ')}.`, { fields: ['role'] });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) fail(400, 'That is not a valid email address.', { fields: ['email'] });
  if (emailTaken(email)) fail(409, 'Another account already uses that email address.', { fields: ['email'] });
  let linkedStudentId = null;
  if (role === 'student') {
    const student = store.byId('students', String(studentId || ''));
    if (!student) fail(400, 'A student account has to name the student record it belongs to.', { fields: ['studentId'] });
    linkedStudentId = student.id;
  }
  const initialPassword = String(password || '').trim() || generatePassword();
  if (initialPassword.length < 6) fail(400, 'The password must be at least 6 characters.', { fields: ['password'] });
  const user = store.insert('users', {
    id: store.nextId('users', 'USR'),
    name: String(name).trim(),
    email: String(email).trim(),
    role: String(role),
    studentId: linkedStudentId,
    passwordHash: auth.hashPassword(initialPassword),
    active: true,
    createdAt: nowIso(),
  });
  audit(ctx.user.id, 'user.created', 'users', user.id, `${user.name} created as ${user.role}`);
  return { status: 201, body: { user: userView(user), password: initialPassword } };
});

route('PUT', '/api/users/:id', {
  roles: ['manager'],
  summary: 'Change a name, an email, a role or the active flag',
  screen: 'Staff & accounts',
  requirements: ['R38', 'R39'],
  codes: '200 OK, 400 Bad Request, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const user = store.byId('users', ctx.params.id);
  if (!user) fail(404, 'Account not found.');
  const patch = {};
  if (ctx.body.name !== undefined) patch.name = String(ctx.body.name).trim();
  if (ctx.body.email !== undefined) {
    const email = String(ctx.body.email).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'That is not a valid email address.', { fields: ['email'] });
    if (emailTaken(email, user.id)) fail(409, 'Another account already uses that email address.', { fields: ['email'] });
    patch.email = email;
  }
  if (ctx.body.role !== undefined) {
    if (!ROLES.includes(String(ctx.body.role))) fail(400, `The role must be one of: ${ROLES.join(', ')}.`, { fields: ['role'] });
    patch.role = String(ctx.body.role);
    // A student account without a student record cannot open the student
    // screens, so the link is required and dropped when the role changes.
    if (patch.role === 'student') {
      const student = store.byId('students', String(ctx.body.studentId || user.studentId || ''));
      if (!student) fail(400, 'A student account has to name the student record it belongs to.', { fields: ['studentId'] });
      patch.studentId = student.id;
    } else {
      patch.studentId = null;
    }
  }
  if (ctx.body.active !== undefined) {
    // The last manager cannot be switched off: nobody would be left to approve
    // the money or to bring the accounts back.
    if (user.role === 'manager' && ctx.body.active === false) {
      const managers = store.where('users', (u) => u.role === 'manager' && u.active !== false);
      if (managers.length <= 1) fail(409, 'This is the only active manager. Give another account the manager role first.');
    }
    patch.active = Boolean(ctx.body.active);
    if (patch.active === false) {
      for (const session of store.where('userSessions', (row) => row.userId === user.id && !row.revokedAt)) {
        store.update('userSessions', session.id, { revokedAt: nowIso(), endedBy: ctx.user.id });
      }
    }
  }
  const updated = store.update('users', user.id, patch);
  audit(ctx.user.id, 'user.updated', 'users', user.id,
    `${updated.name} updated${patch.role ? ` to ${patch.role}` : ''}${patch.active === false ? ' (switched off)' : ''}`);
  return { status: 200, body: { user: userView(updated) } };
});

route('POST', '/api/users/:id/password', {
  roles: ['manager'],
  summary: 'Set a new password for an account and hand it over once',
  screen: 'Staff & accounts',
  requirements: ['R39'],
  codes: '200 OK, 400 Bad Request, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const user = store.byId('users', ctx.params.id);
  if (!user) fail(404, 'Account not found.');
  const given = String((ctx.body && ctx.body.password) || '').trim();
  const password = given || generatePassword();
  if (password.length < 6) fail(400, 'The password must be at least 6 characters.', { fields: ['password'] });
  store.update('users', user.id, { passwordHash: auth.hashPassword(password), passwordChangedAt: nowIso() });
  // Every open session of that account ends: a reset is also how a lost phone
  // stops being signed in.
  for (const session of store.where('userSessions', (row) => row.userId === user.id && !row.revokedAt)) {
    store.update('userSessions', session.id, { revokedAt: nowIso(), endedBy: ctx.user.id });
  }
  audit(ctx.user.id, 'user.password', 'users', user.id, `Password reset for ${user.name}`);
  return { status: 200, body: { user: userView(user), password } };
});

route('DELETE', '/api/users/:id', {
  roles: ['manager'],
  summary: 'Delete an account (a student account goes with its student)',
  screen: 'Staff & accounts',
  requirements: ['R38'],
  codes: '204 No Content, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const user = store.byId('users', ctx.params.id);
  if (!user) fail(404, 'Account not found.');
  if (user.id === ctx.user.id) fail(409, 'You cannot delete the account you are signed in with.');
  if (user.role === 'manager') {
    const managers = store.where('users', (u) => u.role === 'manager' && u.active !== false && u.id !== user.id);
    if (!managers.length) fail(409, 'This is the last manager account. Give another account the manager role first.');
  }
  if (user.role === 'teacher') {
    const course = store.find('courses', (c) => c.teacherId === user.id && c.active !== false);
    if (course) fail(409, `${user.name} still teaches ${course.name}. Move the course to another teacher first.`);
  }
  for (const session of store.where('userSessions', (row) => row.userId === user.id)) store.remove('userSessions', session.id);
  store.remove('users', user.id);
  audit(ctx.user.id, 'user.deleted', 'users', user.id, `${user.name} (${user.role}) account deleted`);
  return { status: 204 };
});

// --- Courses --------------------------------------------------------------

route('GET', '/api/courses', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'List courses with teacher, room, fee and seats',
  screen: 'Dashboard',
  requirements: ['R7', 'R36'],
  codes: '200 OK, 401 Unauthorized',
}, async (ctx) => {
  // A teacher sees the courses they teach; the desk and the manager see the
  // whole timetable.
  const mine = ctx.user.role === 'teacher'
    ? store.where('courses', (c) => c.teacherId === ctx.user.id).map((c) => c.id)
    : null;
  return {
    status: 200,
    body: {
      courses: store.all('courses')
        .filter((c) => !mine || mine.includes(c.id))
        .map((c) => {
          const seats = courseSeatInfo(c.id);
          return {
            ...c,
            teacherName: userName(c.teacherId),
            active: c.active !== false,
            students: seats.enrolled,
            capacity: seats.capacity,
            seatsLeft: seats.seatsLeft,
          };
        }),
    },
  };
});

// --- Courses: the manager's own editor -----------------------------------
// The three courses used to be seed data with a read-only API, so the manager
// could not add a course, set its fee or change its capacity, which the
// document gives him as a core job.

function coursePayload(body, existing) {
  const patch = {};
  if (body.name !== undefined) patch.name = String(body.name).trim();
  if (body.subject !== undefined) patch.subject = String(body.subject).trim();
  if (body.level !== undefined) patch.level = String(body.level).trim();
  if (body.room !== undefined) patch.room = String(body.room).trim();
  if (body.schedule !== undefined) patch.schedule = String(body.schedule).trim();
  if (body.teacherId !== undefined) {
    const teacher = store.byId('users', String(body.teacherId));
    if (!teacher || teacher.role !== 'teacher' || teacher.active === false) {
      fail(400, 'The teacher has to be an active teaching account.', { fields: ['teacherId'] });
    }
    patch.teacherId = teacher.id;
  }
  if (body.feeEGP !== undefined) {
    const fee = Number(body.feeEGP);
    if (!Number.isFinite(fee) || fee <= 0) fail(400, 'The monthly fee must be a number greater than zero.', { fields: ['feeEGP'] });
    patch.feeEGP = fee;
  }
  if (body.capacity !== undefined) {
    const capacity = Number(body.capacity);
    if (!Number.isFinite(capacity) || capacity < 1) fail(400, 'The capacity must be at least one seat.', { fields: ['capacity'] });
    patch.capacity = Math.round(capacity);
  }
  if (body.centerSharePercent !== undefined) {
    const percent = Number(body.centerSharePercent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      fail(400, 'The centre share must be between 0 and 100.', { fields: ['centerSharePercent'] });
    }
    patch.centerSharePercent = percent;
  }
  if (body.active !== undefined) patch.active = Boolean(body.active);
  if (!existing) {
    const required = ['name', 'subject', 'level', 'teacherId', 'room', 'feeEGP'];
    const missing = required.filter((field) => !String(body[field] === undefined ? '' : body[field]).trim());
    if (missing.length) {
      fail(400, `Missing required field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`, { fields: missing });
    }
  }
  return patch;
}

route('POST', '/api/courses', {
  roles: ['manager'],
  summary: 'Create a course (manager only)',
  screen: 'Courses',
  requirements: ['R48'],
  codes: '201 Created, 400 Bad Request, 403 Forbidden',
}, async (ctx) => {
  const patch = coursePayload(ctx.body, null);
  const course = store.insert('courses', {
    id: store.nextId('courses', 'CRS'),
    name: patch.name,
    subject: patch.subject,
    level: patch.level,
    teacherId: patch.teacherId,
    room: patch.room,
    schedule: patch.schedule || '',
    feeEGP: patch.feeEGP,
    centerSharePercent: patch.centerSharePercent === undefined ? 30 : patch.centerSharePercent,
    capacity: patch.capacity === undefined ? 20 : patch.capacity,
    active: true,
    createdAt: nowIso(),
  });
  audit(ctx.user.id, 'course.created', 'courses', course.id, `${course.name} created`);
  return { status: 201, body: { course: { ...course, teacherName: userName(course.teacherId) } } };
});

route('PUT', '/api/courses/:id', {
  roles: ['manager'],
  summary: 'Edit a course: name, teacher, room, slot, fee, capacity or the centre share',
  screen: 'Courses',
  requirements: ['R48'],
  codes: '200 OK, 400 Bad Request, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const course = store.byId('courses', ctx.params.id);
  if (!course) fail(404, 'Course not found.');
  const patch = coursePayload(ctx.body, course);
  if (!Object.keys(patch).length) fail(400, 'Nothing to change.', { fields: ['name', 'feeEGP', 'capacity'] });
  const updated = store.update('courses', course.id, patch);
  audit(ctx.user.id, 'course.updated', 'courses', course.id, `${updated.name} updated`);
  return { status: 200, body: { course: { ...updated, teacherName: userName(updated.teacherId) } } };
});

route('DELETE', '/api/courses/:id', {
  roles: ['manager'],
  summary: 'Delete a course that has no students and no sessions',
  screen: 'Courses',
  requirements: ['R48'],
  codes: '204 No Content, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const course = store.byId('courses', ctx.params.id);
  if (!course) fail(404, 'Course not found.');
  const students = enrolledStudents(course.id).length;
  const sessions = store.where('sessions', (s) => s.courseId === course.id).length;
  if (students || sessions) {
    fail(409, `${course.name} has ${students} student${students === 1 ? '' : 's'} and ${sessions} session${sessions === 1 ? '' : 's'} on file. `
      + 'Switch it off instead of deleting it, so the records stay.', { students, sessions });
  }
  store.remove('courses', course.id);
  audit(ctx.user.id, 'course.deleted', 'courses', course.id, `${course.name} deleted`);
  return { status: 204 };
});

// --- Sessions and QR attendance ------------------------------------------

route('GET', '/api/sessions', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'Class sessions, newest first, optionally for one date',
  screen: 'Attendance',
  requirements: ['R24', 'R13'],
  codes: '200 OK, 401 Unauthorized',
}, async (ctx) => {
  const date = ctx.query.get('date');
  const mine = ctx.user.role === 'teacher'
    ? store.where('courses', (c) => c.teacherId === ctx.user.id).map((c) => c.id)
    : null;
  const sessions = store.all('sessions')
    .filter((s) => (!date || s.date === date) && (!mine || mine.includes(s.courseId)))
    .slice()
    .sort((a, b) => `${b.date} ${b.startTime}`.localeCompare(`${a.date} ${a.startTime}`))
    .map(sessionView);
  return { status: 200, body: { sessions, today: todayStr() } };
});

route('POST', '/api/sessions', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'Create a class session',
  screen: 'Attendance',
  requirements: ['R24'],
  codes: '201 Created, 400 Bad Request, 403 Forbidden',
}, async (ctx) => {
  const { courseId, date, startTime, durationMinutes, room, topic } = ctx.body;
  const course = store.byId('courses', courseId);
  if (!course) fail(400, 'The selected course does not exist.', { fields: ['courseId'] });
  if (ctx.user.role === 'teacher' && course.teacherId !== ctx.user.id) {
    fail(403, 'A teacher can only open sessions for their own courses.');
  }
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) fail(400, 'A date in YYYY-MM-DD form is required.', { fields: ['date'] });
  if (!startTime || !/^\d{2}:\d{2}$/.test(String(startTime))) fail(400, 'A start time in HH:MM form is required.', { fields: ['startTime'] });

  const session = store.insert('sessions', {
    id: store.nextId('sessions', 'SES'),
    courseId: course.id,
    date: String(date),
    startTime: String(startTime),
    durationMinutes: Number(durationMinutes) || 120,
    room: String(room || course.room),
    topic: String(topic || ''),
    status: 'open',
    createdBy: ctx.user.id,
    createdAt: nowIso(),
    qrToken: null,
    qrIssuedAt: null,
    qrExpiresAt: null,
  });
  audit(ctx.user.id, 'session.created', 'sessions', session.id, `${course.name} session on ${session.date} ${session.startTime}`);
  return { status: 201, body: { session: sessionView(session) } };
});

route('PUT', '/api/sessions/:id', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'Change a session: its date, time, length, room, topic, or open or closed',
  screen: 'Attendance',
  requirements: ['R24', 'R52'],
  codes: '200 OK, 400 Bad Request, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const session = store.byId('sessions', ctx.params.id);
  if (!session) fail(404, 'Session not found.');
  const course = store.byId('courses', session.courseId);
  if (ctx.user.role === 'teacher' && (!course || course.teacherId !== ctx.user.id)) {
    fail(403, 'A teacher can only change their own sessions.');
  }
  const body = ctx.body || {};
  const patch = {};
  const taken = store.where('attendance', (a) => a.sessionId === session.id).length;

  if (body.courseId !== undefined && String(body.courseId) !== session.courseId) {
    const next = store.byId('courses', String(body.courseId));
    if (!next) fail(400, 'The selected course does not exist.', { fields: ['courseId'] });
    if (ctx.user.role === 'teacher' && next.teacherId !== ctx.user.id) {
      fail(403, 'A teacher can only move a session to their own course.');
    }
    // Moving a session that already has check-ins would leave those records
    // pointing at a class the students are not in.
    if (taken) fail(409, `This session already has ${taken} check-in${taken > 1 ? 's' : ''}. A session with attendance cannot move to another course.`);
    patch.courseId = next.id;
  }
  if (body.date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.date))) fail(400, 'A date in YYYY-MM-DD form is required.', { fields: ['date'] });
    patch.date = String(body.date);
  }
  if (body.startTime !== undefined) {
    if (!/^\d{2}:\d{2}$/.test(String(body.startTime))) fail(400, 'A start time in HH:MM form is required.', { fields: ['startTime'] });
    patch.startTime = String(body.startTime);
  }
  if (body.durationMinutes !== undefined) {
    const minutes = Number(body.durationMinutes);
    if (!Number.isFinite(minutes) || minutes < 15) fail(400, 'A session has to last at least 15 minutes.', { fields: ['durationMinutes'] });
    patch.durationMinutes = Math.round(minutes);
  }
  if (body.room !== undefined) patch.room = String(body.room || '').trim();
  if (body.topic !== undefined) patch.topic = String(body.topic || '').trim();
  if (body.status !== undefined) {
    const status = String(body.status);
    if (!['open', 'closed'].includes(status)) fail(400, 'The status is open or closed.', { fields: ['status'] });
    patch.status = status;
    if (status === 'closed' && session.status !== 'closed') {
      // Closing is what kills the code: the QR stops working at that moment.
      patch.closedAt = nowIso();
      patch.closedBy = ctx.user.id;
    }
    if (status === 'open' && session.status === 'closed') {
      // Reopening starts a fresh code; the old one stays dead.
      patch.reopenedAt = nowIso();
      patch.reopenedBy = ctx.user.id;
      patch.qrToken = null;
      patch.qrIssuedAt = null;
      patch.qrExpiresAt = null;
    }
  }
  if (!Object.keys(patch).length) fail(400, 'Nothing to change.', { fields: ['date', 'startTime', 'room', 'topic', 'status'] });
  patch.updatedBy = ctx.user.id;
  patch.updatedAt = nowIso();
  const updated = store.update('sessions', session.id, patch);
  const changed = Object.keys(patch).filter((key) => !['updatedBy', 'updatedAt'].includes(key));
  audit(ctx.user.id, 'session.updated', 'sessions', session.id,
    `Session ${session.id} changed (${changed.join(', ')})${taken ? ` with ${taken} check-in${taken > 1 ? 's' : ''}` : ''}`);
  return { status: 200, body: { session: sessionView(updated), changed } };
});

route('GET', '/api/sessions/:id/qr', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'The QR code a session is showing right now',
  screen: 'Attendance',
  requirements: ['R8'],
  codes: '200 OK, 404 Not Found',
}, async (ctx) => {
  const session = store.byId('sessions', ctx.params.id);
  if (!session) fail(404, 'Session not found.');
  if (session.status !== 'open' || !session.qrToken || sessionQrState(session) !== 'active') {
    fail(404, 'This session has no active QR code.');
  }
  const checkInUrl = `${ctx.origin}/checkin.html?t=${session.qrToken}`;
  const { svg } = qr.toSvg(checkInUrl, { scale: 8, quietZone: 4 });
  return {
    status: 200,
    body: {
      session: sessionView(session),
      token: session.qrToken,
      checkInUrl,
      expiresAt: session.qrExpiresAt,
      qrSvg: svg,
    },
  };
});

route('POST', '/api/sessions/:id/qr', {
  // Change requested after the first demo: the secretary is the only role that
  // issues a QR code. The manager and the teacher get 403 Forbidden from the
  // server; they can still see a code the secretary already issued.
  roles: ['secretary'],
  summary: 'Issue a fresh QR code for one session (secretary only)',
  screen: 'Attendance',
  requirements: ['R8', 'R10', 'R31'],
  codes: '200 OK, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const session = store.byId('sessions', ctx.params.id);
  if (!session) fail(404, 'Session not found.');
  if (session.status !== 'open') fail(409, 'This session is closed. Open a new session to take attendance.');
  const course = store.byId('courses', session.courseId);

  const token = require('crypto').randomBytes(12).toString('hex');
  // The code lives for the length of the class, and closing the session kills it.
  const expiresAt = new Date(Date.now() + (session.durationMinutes || 120) * 60 * 1000).toISOString();
  store.update('sessions', session.id, { qrToken: token, qrIssuedAt: nowIso(), qrExpiresAt: expiresAt });

  const checkInUrl = `${ctx.origin}/checkin.html?t=${token}`;
  const { svg } = qr.toSvg(checkInUrl, { scale: 8, quietZone: 4 });
  audit(ctx.user.id, 'session.qr', 'sessions', session.id, `QR code generated for ${course.name}`);
  return {
    status: 200,
    body: {
      session: sessionView(store.byId('sessions', session.id)),
      token,
      checkInUrl,
      expiresAt,
      qrSvg: svg,
    },
  };
});

route('POST', '/api/sessions/:id/close', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'Close a session, which invalidates its QR code',
  screen: 'Attendance',
  requirements: ['R10'],
  codes: '200 OK, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const session = store.byId('sessions', ctx.params.id);
  if (!session) fail(404, 'Session not found.');
  if (ctx.user.role === 'teacher') {
    const course = store.byId('courses', session.courseId);
    if (!course || course.teacherId !== ctx.user.id) fail(403, 'A teacher can only close their own sessions.');
  }
  if (session.status === 'closed') fail(409, 'This session is already closed.');
  const updated = store.update('sessions', session.id, { status: 'closed', closedAt: nowIso() });
  audit(ctx.user.id, 'session.closed', 'sessions', session.id, `Session ${session.id} closed, QR code invalidated`);
  return { status: 200, body: { session: sessionView(updated) } };
});

route('GET', '/api/sessions/:id/attendance', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'Who is present in a session',
  screen: 'Attendance',
  requirements: ['R13', 'R12'],
  codes: '200 OK, 404 Not Found',
}, async (ctx) => {
  const session = store.byId('sessions', ctx.params.id);
  if (!session) fail(404, 'Session not found.');
  if (ctx.user.role === 'teacher') {
    const course = store.byId('courses', session.courseId);
    if (!course || course.teacherId !== ctx.user.id) fail(403, 'A teacher can only see their own sessions.');
  }
  return { status: 200, body: { session: sessionView(session), attendance: attendanceRows(session.id) } };
});

// --- The student's phone: no login, the QR token is the credential -------

route('GET', '/api/public/session/:token', {
  roles: 'public',
  summary: 'Which class a QR code belongs to, for the check-in page',
  screen: 'Check-in page (mobile)',
  requirements: ['R9', 'R10'],
  codes: '200 OK, 404 Not Found, 410 Gone',
}, async (ctx) => {
  const session = store.find('sessions', (s) => s.qrToken === ctx.params.token);
  if (!session) fail(404, 'This QR code is not recognised.');
  if (session.status !== 'open') fail(410, 'This class has ended, so the QR code no longer works.');
  if (session.qrExpiresAt && new Date(session.qrExpiresAt).getTime() < Date.now()) {
    fail(410, 'This QR code has expired. Ask the teacher for the new one.');
  }
  const course = store.byId('courses', session.courseId);
  // The class list is not on this page any more: the token is on a projector,
  // so anyone in the street could read it. Who is checking in is decided by the
  // student's own sign-in, and the page only needs to know which class this is.
  return {
    status: 200,
    body: {
      session: sessionView(session),
      course: { id: course.id, name: course.name, subject: course.subject, room: session.room },
      checkedIn: attendanceRows(session.id).length,
    },
  };
});

route('POST', '/api/attendance/checkin', {
  // Change requested in the audit: the page used to list the class and trust
  // whichever name was tapped, so one phone could mark a friend present. The
  // student signs in (one tap once the phone remembers them) and the server
  // takes the identity from that session, never from the request body.
  roles: ['student'],
  summary: 'Record the signed-in student\'s attendance from the QR code',
  screen: 'Check-in page (mobile)',
  requirements: ['R9', 'R10', 'R11', 'R12', 'R17', 'R37'],
  codes: '201 Created, 400 Bad Request, 401 Unauthorized, 403 Forbidden, 404 Not Found, 409 Conflict, 410 Gone',
}, async (ctx) => {
  const student = currentStudent(ctx.user);
  const { token, studentCode } = ctx.body || {};
  if (!token) fail(400, 'The QR token is required.');
  // A body that names somebody else is refused instead of ignored, so a caller
  // cannot think it checked in a classmate.
  if (studentCode && String(studentCode).trim().toLowerCase() !== String(student.code).toLowerCase()) {
    fail(403, 'This check-in belongs to the signed-in student. Sign in as yourself to check in.');
  }

  const session = store.find('sessions', (s) => s.qrToken === String(token));
  if (!session) fail(404, 'This QR code is not recognised.');
  if (session.status !== 'open') fail(410, 'This class has ended, so the QR code no longer works.');
  if (session.qrExpiresAt && new Date(session.qrExpiresAt).getTime() < Date.now()) {
    fail(410, 'This QR code has expired. Ask the teacher for the new one.');
  }

  // BR: a student can only attend a class they are enrolled in.
  if (!isEnrolled(student, session.courseId)) {
    fail(403, 'You are not enrolled in this course.');
  }

  // BR: one check-in per student per session.
  const existing = store.find('attendance', (a) => a.sessionId === session.id && a.studentId === student.id);
  if (existing) {
    fail(409, 'You already checked in for this class.', { checkedInAt: existing.checkedInAt });
  }

  // BR: unpaid fees do not stop the student entering, but the record is flagged.
  const position = feePosition(student);
  const feeWarning = position.outstandingEGP > 0;

  const record = store.insert('attendance', {
    id: store.nextId('attendance', 'ATT'),
    sessionId: session.id,
    studentId: student.id,
    checkedInAt: nowIso(),
    method: 'qr',
    recordedBy: ctx.user.id,
    feeWarning,
  });
  audit(student.id, 'attendance.checkin', 'attendance', record.id,
    `${student.name} checked in to ${session.id}${feeWarning ? ' (fees outstanding)' : ''}`);

  return {
    status: 201,
    body: {
      attendance: {
        id: record.id,
        studentName: student.name,
        studentCode: student.code,
        checkedInAt: record.checkedInAt,
        sessionId: session.id,
      },
      feeWarning,
      feeMessage: feeWarning
        ? `You still owe ${position.outstandingEGP} EGP for this month. Attendance is recorded; please pass by the secretary.`
        : null,
      present: attendanceRows(session.id).length,
    },
  };
});

// --- Attendance recorded with no connection -------------------------------
// The check-in page keeps a check-in on the phone when the server cannot be
// reached, and sends it here when the connection comes back. The timestamp is
// the one taken on the phone when the student scanned, so a code that has since
// closed or expired still counts for the class it was shown in. A check-in is
// never counted twice: the phone gives each queued item an id, and the pair of
// student and session is unique anyway.

const OFFLINE_GRACE_MINUTES = 30;

function sessionWindow(session) {
  const start = new Date(`${session.date}T${session.startTime}:00`).getTime();
  const end = start + (Number(session.durationMinutes) || 120) * 60 * 1000;
  return { from: start - OFFLINE_GRACE_MINUTES * 60 * 1000, to: end + OFFLINE_GRACE_MINUTES * 60 * 1000 };
}

route('POST', '/api/attendance/sync', {
  roles: ['student'],
  summary: 'Send the check-ins this phone saved while it had no connection',
  screen: 'Check-in page (mobile)',
  requirements: ['R17', 'R37', 'R53'],
  codes: '200 OK, 400 Bad Request, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const student = currentStudent(ctx.user);
  const items = Array.isArray(ctx.body && ctx.body.items) ? ctx.body.items.slice(0, 50) : [];
  if (!items.length) fail(400, 'There is nothing to send.', { fields: ['items'] });

  const results = [];
  let synced = 0;
  for (const item of items) {
    const localId = String((item && item.localId) || '').slice(0, 80);
    const token = String((item && item.token) || '');
    const at = new Date(String((item && item.checkedInAt) || ''));
    if (!localId || !token || Number.isNaN(at.getTime())) {
      results.push({ localId, status: 'rejected', reason: 'The saved check-in is incomplete.' });
      continue;
    }
    // Already sent under this id? Say so instead of writing a second row.
    const sameRef = store.find('attendance', (a) => a.clientRef === localId && a.studentId === student.id);
    if (sameRef) {
      results.push({ localId, status: 'duplicate', attendance: { id: sameRef.id, sessionId: sameRef.sessionId, checkedInAt: sameRef.checkedInAt } });
      continue;
    }
    const session = store.find('sessions', (s) => s.qrToken === token);
    if (!session) {
      results.push({ localId, status: 'rejected', reason: 'That QR code is not recognised, so the check-in cannot be placed.' });
      continue;
    }
    if (!isEnrolled(student, session.courseId)) {
      results.push({ localId, status: 'rejected', reason: 'You are not enrolled in that course.' });
      continue;
    }
    const window = sessionWindow(session);
    const when = at.getTime();
    if (when < window.from || when > window.to) {
      results.push({ localId, status: 'rejected', reason: 'The saved time is outside that class, so it cannot be recorded.' });
      continue;
    }
    const existing = store.find('attendance', (a) => a.sessionId === session.id && a.studentId === student.id);
    if (existing) {
      results.push({ localId, status: 'duplicate', attendance: { id: existing.id, sessionId: existing.sessionId, checkedInAt: existing.checkedInAt } });
      continue;
    }
    const position = feePosition(student);
    const record = store.insert('attendance', {
      id: store.nextId('attendance', 'ATT'),
      sessionId: session.id,
      studentId: student.id,
      checkedInAt: at.toISOString(),
      method: 'qr-offline',
      recordedBy: ctx.user.id,
      feeWarning: position.outstandingEGP > 0,
      clientRef: localId,
      syncedAt: nowIso(),
    });
    audit(ctx.user.id, 'attendance.synced', 'attendance', record.id,
      `${student.name} offline check-in to ${session.id} sent at ${record.syncedAt} for ${record.checkedInAt}`);
    synced += 1;
    results.push({ localId, status: 'synced', attendance: { id: record.id, sessionId: session.id, checkedInAt: record.checkedInAt } });
  }
  return {
    status: 200,
    body: {
      results,
      synced,
      rejected: results.filter((r) => r.status === 'rejected').length,
      duplicates: results.filter((r) => r.status === 'duplicate').length,
    },
  };
});

// --- Correcting an attendance record -------------------------------------
// A check-in can be wrong: the wrong student, the wrong time, a manual entry.
// The desk and the manager can correct or remove one, and the correction is
// written to the audit table like every other change.

route('PUT', '/api/attendance/:id', {
  roles: ['manager', 'secretary'],
  summary: 'Correct an attendance record (time, method or the student it belongs to)',
  screen: 'Attendance',
  requirements: ['R45'],
  codes: '200 OK, 400 Bad Request, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const record = store.byId('attendance', ctx.params.id);
  if (!record) fail(404, 'Attendance record not found.');
  const session = store.byId('sessions', record.sessionId);
  const patch = {};
  if (ctx.body.studentId !== undefined && String(ctx.body.studentId) !== record.studentId) {
    const student = store.byId('students', String(ctx.body.studentId));
    if (!student) fail(404, 'Student not found.');
    if (!isEnrolled(student, record.sessionId ? session.courseId : '')) {
      fail(403, 'That student is not enrolled in this course.');
    }
    const clash = store.find('attendance', (a) => a.sessionId === record.sessionId &&
      a.studentId === student.id && a.id !== record.id);
    if (clash) fail(409, 'That student already has a record for this session.', { attendanceId: clash.id });
    patch.studentId = student.id;
  }
  if (ctx.body.checkedInAt !== undefined) {
    const when = new Date(String(ctx.body.checkedInAt));
    if (Number.isNaN(when.getTime())) fail(400, 'That is not a date and time.', { fields: ['checkedInAt'] });
    patch.checkedInAt = when.toISOString();
  }
  if (ctx.body.method !== undefined) {
    const methods = ['qr', 'manual', 'qr-offline'];
    if (!methods.includes(String(ctx.body.method))) fail(400, `The method must be one of: ${methods.join(', ')}.`, { fields: ['method'] });
    patch.method = String(ctx.body.method);
  }
  if (ctx.body.feeWarning !== undefined) patch.feeWarning = Boolean(ctx.body.feeWarning);
  if (!Object.keys(patch).length) fail(400, 'Nothing to change.', { fields: ['checkedInAt', 'method', 'studentId'] });
  patch.correctedBy = ctx.user.id;
  patch.correctedAt = nowIso();
  const updated = store.update('attendance', record.id, patch);
  const student = store.byId('students', updated.studentId);
  audit(ctx.user.id, 'attendance.corrected', 'attendance', updated.id,
    `${student ? student.name : updated.studentId} check-in in ${record.sessionId} corrected`);
  return {
    status: 200,
    body: { attendance: attendanceRows(record.sessionId).find((row) => row.id === updated.id) },
  };
});

route('DELETE', '/api/attendance/:id', {
  roles: ['manager', 'secretary'],
  summary: 'Delete a wrong attendance record',
  screen: 'Attendance',
  requirements: ['R45'],
  codes: '204 No Content, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const record = store.byId('attendance', ctx.params.id);
  if (!record) fail(404, 'Attendance record not found.');
  const student = store.byId('students', record.studentId);
  store.remove('attendance', record.id);
  audit(ctx.user.id, 'attendance.deleted', 'attendance', record.id,
    `${student ? student.name : record.studentId} check-in in ${record.sessionId} deleted`);
  return { status: 204 };
});

// --- Payments -------------------------------------------------------------

route('GET', '/api/payments', {
  // A teacher does not see the students' payments one by one. A teacher's money
  // is their share of their own lessons and what they owe the centre, which is
  // GET /api/payments/summary. The desk takes the money and the manager approves
  // it, so the records belong to those two roles.
  roles: ['manager', 'secretary'],
  summary: 'Payment records the front desk and the manager can see, newest first',
  screen: 'Payments',
  requirements: ['R14', 'R17', 'R33', 'R34'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const month = ctx.query.get('month') || monthStr();
  const payments = store.where('payments', (p) => (!month || p.month === month))
    .slice()
    .sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt))
    .map((p) => {
      const student = store.byId('students', p.studentId);
      const course = store.byId('courses', p.courseId);
      return {
        id: p.id,
        studentId: p.studentId,
        studentName: student ? student.name : '(removed)',
        studentCode: student ? student.code : '',
        courseId: p.courseId,
        courseName: course ? course.name : '',
        amountEGP: p.amountEGP,
        purpose: p.purpose,
        method: p.method,
        status: p.status,
        month: p.month,
        paidAt: p.paidAt,
        recordedBy: userName(p.recordedBy),
        approvedBy: p.approvedBy ? userName(p.approvedBy) : null,
        approvedAt: p.approvedAt || null,
        collectedBy: p.collectedBy ? userName(p.collectedBy) : null,
        collectedAt: p.collectedAt || null,
        source: p.source || 'desk',
        note: p.note || '',
      };
    });
  return { status: 200, body: { month, payments } };
});

route('POST', '/api/payments', {
  roles: ['manager', 'secretary'],
  summary: 'Record a payment (waiting for the manager\'s approval)',
  screen: 'Payments',
  requirements: ['R14', 'R16'],
  codes: '201 Created, 400 Bad Request, 404 Not Found',
}, async (ctx) => {
  const { studentId, courseId, amountEGP, purpose, method, note } = ctx.body;
  const student = store.byId('students', studentId);
  if (!student || !student.active) fail(404, 'Student not found.');
  // A payment belongs to one course. Without one it is the student's first
  // course, which is what the desk takes when nothing else is said. A course the
  // student has asked for can be paid too, and that payment activates it.
  const activeIds = activeCourseIds(student);
  const targetCourseId = courseId ? String(courseId) : (activeIds[0] || student.courseId);
  const course = store.byId('courses', targetCourseId);
  if (!course) fail(400, 'The selected course does not exist.', { fields: ['courseId'] });
  if (courseId && !activeIds.concat(pendingCourseIds(student)).includes(String(courseId))) {
    fail(400, 'The student is not in that course and has not asked for it.', { fields: ['courseId'] });
  }
  const amount = Number(amountEGP);
  if (!Number.isFinite(amount) || amount <= 0) fail(400, 'The amount must be a number greater than zero.', { fields: ['amountEGP'] });
  const purposes = ['subscription', 'lesson', 'test'];
  if (!purposes.includes(purpose)) fail(400, `The purpose must be one of: ${purposes.join(', ')}.`, { fields: ['purpose'] });
  const methods = ['cash', 'card', 'transfer'];
  if (method && !methods.includes(method)) fail(400, `The method must be one of: ${methods.join(', ')}.`, { fields: ['method'] });

  const payment = store.insert('payments', {
    id: store.nextId('payments', 'PAY'),
    studentId: student.id,
    courseId: targetCourseId,
    amountEGP: amount,
    purpose,
    method: method || 'cash',
    status: 'pending',
    month: monthStr(),
    paidAt: nowIso(),
    recordedBy: ctx.user.id,
    note: String(note || ''),
    createdAt: nowIso(),
  });
  audit(ctx.user.id, 'payment.recorded', 'payments', payment.id,
    `${amount} EGP ${purpose} recorded for ${student.name}`);
  return {
    status: 201,
    body: { payment: { id: payment.id, status: payment.status, amountEGP: payment.amountEGP }, student: studentView(student) },
  };
});

route('PUT', '/api/payments/:id', {
  roles: ['manager', 'secretary'],
  summary: 'Correct a payment record (the secretary while it is not yet approved)',
  screen: 'Payments',
  requirements: ['R47'],
  codes: '200 OK, 400 Bad Request, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const payment = store.byId('payments', ctx.params.id);
  if (!payment) fail(404, 'Payment not found.');
  const isManager = ctx.user.role === 'manager';
  // Once the manager has approved a payment it is in the books: only the
  // manager may still change it.
  if (!isManager && payment.status === 'approved') {
    fail(409, 'The manager has approved this payment. Only the manager can change it now.');
  }
  const patch = {};
  if (ctx.body.amountEGP !== undefined) {
    const amount = Number(ctx.body.amountEGP);
    if (!Number.isFinite(amount) || amount <= 0) fail(400, 'The amount must be a number greater than zero.', { fields: ['amountEGP'] });
    patch.amountEGP = amount;
  }
  if (ctx.body.purpose !== undefined) {
    const purposes = ['subscription', 'lesson', 'test'];
    if (!purposes.includes(String(ctx.body.purpose))) fail(400, `The purpose must be one of: ${purposes.join(', ')}.`, { fields: ['purpose'] });
    patch.purpose = String(ctx.body.purpose);
  }
  if (ctx.body.method !== undefined) {
    const methods = ['cash', 'card', 'transfer'];
    if (!methods.includes(String(ctx.body.method))) fail(400, `The method must be one of: ${methods.join(', ')}.`, { fields: ['method'] });
    patch.method = String(ctx.body.method);
  }
  if (ctx.body.note !== undefined) patch.note = String(ctx.body.note);
  if (ctx.body.paidAt !== undefined) {
    const when = new Date(String(ctx.body.paidAt));
    if (Number.isNaN(when.getTime())) fail(400, 'That is not a date and time.', { fields: ['paidAt'] });
    patch.paidAt = when.toISOString();
  }
  if (ctx.body.status !== undefined) {
    if (!isManager) fail(403, 'Only the manager can set the status of a payment.');
    const statuses = ['pending', 'paid', 'approved'];
    if (!statuses.includes(String(ctx.body.status))) fail(400, `The status must be one of: ${statuses.join(', ')}.`, { fields: ['status'] });
    patch.status = String(ctx.body.status);
  }
  if (!Object.keys(patch).length) fail(400, 'Nothing to change.', { fields: ['amountEGP', 'purpose', 'method', 'note', 'paidAt'] });
  patch.editedBy = ctx.user.id;
  patch.editedAt = nowIso();
  const updated = store.update('payments', payment.id, patch);
  const student = store.byId('students', updated.studentId);
  audit(ctx.user.id, 'payment.edited', 'payments', updated.id,
    `${updated.amountEGP} EGP payment of ${student ? student.name : updated.studentId} corrected`);
  return { status: 200, body: { payment: { id: updated.id, amountEGP: updated.amountEGP, status: updated.status, method: updated.method } } };
});

// The desk takes the cash and says so: pending -> paid. The manager's approval
// is still the only thing that makes the fee count, so this is a middle step,
// not a shortcut past the approval.
route('POST', '/api/payments/:id/paid', {
  roles: ['manager', 'secretary'],
  summary: 'Mark a payment as received at the desk (the manager still approves it)',
  screen: 'Payments',
  requirements: ['R47'],
  codes: '200 OK, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const payment = store.byId('payments', ctx.params.id);
  if (!payment) fail(404, 'Payment not found.');
  if (payment.status === 'approved') fail(409, 'This payment is already approved.');
  if (payment.status === 'paid') fail(409, 'This payment is already marked as received.');
  const updated = store.update('payments', payment.id, {
    status: 'paid',
    collectedBy: ctx.user.id,
    collectedAt: nowIso(),
  });
  const student = store.byId('students', payment.studentId);
  audit(ctx.user.id, 'payment.collected', 'payments', payment.id,
    `${payment.amountEGP} EGP received from ${student ? student.name : payment.studentId}, waiting for approval`);
  return { status: 200, body: { payment: { id: updated.id, status: updated.status, collectedAt: updated.collectedAt } } };
});

route('POST', '/api/payments/:id/approve', {
  roles: ['manager'],
  summary: 'Approve a payment (manager only)',
  screen: 'Payments',
  requirements: ['R16', 'R17'],
  codes: '200 OK, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const payment = store.byId('payments', ctx.params.id);
  if (!payment) fail(404, 'Payment not found.');
  if (payment.status === 'approved') fail(409, 'This payment is already approved.');
  const student = store.byId('students', payment.studentId);
  // The seat is the secretary's decision, so approving the money never enrols
  // anyone: it only marks the fee as approved. A fee for a course she refused
  // cannot be approved, so money cannot quietly buy a seat behind her back.
  const refused = store.find('enrollments', (e) => e.studentId === payment.studentId &&
    e.courseId === payment.courseId && e.status === 'rejected');
  const alreadyIn = student ? activeCourseIds(student).includes(payment.courseId) : false;
  if (refused && !alreadyIn) {
    fail(409, 'The secretary refused this course request, so this fee cannot be approved. Refund it, or move it to a course the student is in.');
  }
  const updated = store.update('payments', payment.id, {
    status: 'approved',
    approvedBy: ctx.user.id,
    approvedAt: nowIso(),
  });
  audit(ctx.user.id, 'payment.approved', 'payments', payment.id,
    `${payment.amountEGP} EGP approved for ${student ? student.name : payment.studentId}`);
  return { status: 200, body: { payment: { id: updated.id, status: updated.status, approvedAt: updated.approvedAt } } };
});

route('GET', '/api/payments/status', {
  // Who still owes money is the desk's list, not the teacher's.
  roles: ['manager', 'secretary'],
  summary: 'Paid, partial or unpaid for every student this month',
  screen: 'Payments',
  requirements: ['R15', 'R34'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const month = ctx.query.get('month') || monthStr();
  const rows = store.where('students', (s) => s.active)
    .map((s) => studentView(s, month))
    .sort((a, b) => b.outstandingEGP - a.outstandingEGP);
  return {
    status: 200,
    body: {
      month,
      summary: {
        paid: rows.filter((r) => r.status === 'paid').length,
        partial: rows.filter((r) => r.status === 'partial').length,
        unpaid: rows.filter((r) => r.status === 'unpaid').length,
        outstandingEGP: rows.reduce((sum, r) => sum + r.outstandingEGP, 0),
      },
      students: rows,
    },
  };
});

// --- Course requests: a student asks, the secretary decides --------------
// The secretary is the one who knows how many students are in the room and
// whether it can take one more, so accepting or refusing a request is her
// decision. The manager approves the money, never the seat.

function courseSeatInfo(courseId) {
  const course = store.byId('courses', courseId);
  const capacity = Number(course && course.capacity) || 0;
  const enrolled = enrolledStudents(courseId).length;
  return {
    room: course ? course.room : '',
    capacity,
    enrolled,
    seatsLeft: Math.max(0, capacity - enrolled),
    full: capacity > 0 && enrolled >= capacity,
  };
}

route('GET', '/api/enrollments', {
  roles: ['manager', 'secretary'],
  summary: 'Course requests from students, with the seats left in each course',
  screen: 'Payments',
  requirements: ['R27', 'R32', 'R35', 'R36'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const status = ctx.query.get('status') || 'pending';
  const month = monthStr();
  const enrollments = store.where('enrollments', (e) => !status || e.status === status)
    .slice()
    .sort((a, b) => new Date(b.requestedAt) - new Date(a.requestedAt))
    .map((e) => {
      const student = store.byId('students', e.studentId);
      const course = store.byId('courses', e.courseId);
      const seats = courseSeatInfo(e.courseId);
      // Whether the fee for that course is already at the desk, so the secretary
      // can see both halves of the request on one row.
      const fee = store.find('payments', (p) => p.studentId === e.studentId &&
        p.courseId === e.courseId && p.month === month);
      return {
        id: e.id,
        status: e.status,
        requestedAt: e.requestedAt,
        activatedAt: e.activatedAt || null,
        decidedBy: e.decidedBy ? userName(e.decidedBy) : null,
        studentId: e.studentId,
        studentName: student ? student.name : '(removed)',
        studentCode: student ? student.code : '',
        courseId: e.courseId,
        courseName: course ? course.name : '(removed)',
        feeEGP: course ? course.feeEGP : 0,
        room: seats.room,
        capacity: seats.capacity,
        enrolled: seats.enrolled,
        seatsLeft: seats.seatsLeft,
        full: seats.full,
        feeRecorded: fee ? fee.status : null,
      };
    });
  return { status: 200, body: { status, month, enrollments } };
});

route('POST', '/api/enrollments/:id/approve', {
  // Change requested after the first demo: the secretary accepts a student into
  // a course, because she is the one who knows the number in the room and
  // whether the hall can take one more. The manager gets 403 Forbidden.
  roles: ['secretary'],
  summary: 'Accept a course request and put the student in the course (secretary only)',
  screen: 'Payments',
  requirements: ['R27', 'R32', 'R35', 'R36'],
  codes: '200 OK, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const enrollment = store.byId('enrollments', ctx.params.id);
  if (!enrollment) fail(404, 'Enrolment not found.');
  if (enrollment.status !== 'pending') fail(409, `This request is already ${enrollment.status}.`);
  const course = store.byId('courses', enrollment.courseId);
  const seats = courseSeatInfo(enrollment.courseId);
  // The seat count is a guard, not a rule that replaces her judgement: the room
  // may take one more than the number on file, so she can accept anyway.
  const force = !!(ctx.body && ctx.body.force === true);
  if (seats.full && !force) {
    fail(409, `${seats.room || 'This course'} is full: ${seats.enrolled} of ${seats.capacity} seats taken. Accept anyway only if the room can take one more.`, { seats });
  }
  const updated = store.update('enrollments', enrollment.id, {
    status: 'active',
    activatedAt: nowIso(),
    activatedBy: ctx.user.id,
    decidedBy: ctx.user.id,
  });
  const student = store.byId('students', enrollment.studentId);
  audit(ctx.user.id, 'enrollment.accepted', 'enrollments', enrollment.id,
    `${student ? student.name : enrollment.studentId} accepted into ${course ? course.name : enrollment.courseId}${force && seats.full ? ' (over the seat count)' : ''}`);
  return {
    status: 200,
    body: {
      enrollment: { id: updated.id, status: updated.status, activatedAt: updated.activatedAt },
      seats: courseSeatInfo(enrollment.courseId),
    },
  };
});

route('POST', '/api/enrollments/:id/reject', {
  roles: ['secretary'],
  summary: 'Refuse a course request (secretary only)',
  screen: 'Payments',
  requirements: ['R32', 'R35'],
  codes: '200 OK, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const enrollment = store.byId('enrollments', ctx.params.id);
  if (!enrollment) fail(404, 'Enrolment not found.');
  if (enrollment.status !== 'pending') fail(409, `This request is already ${enrollment.status}.`);
  const updated = store.update('enrollments', enrollment.id, {
    status: 'rejected',
    rejectedAt: nowIso(),
    rejectedBy: ctx.user.id,
    decidedBy: ctx.user.id,
  });
  audit(ctx.user.id, 'enrollment.rejected', 'enrollments', enrollment.id, 'Course request refused');
  return { status: 200, body: { enrollment: { id: updated.id, status: updated.status } } };
});

// --- The class list: a teacher puts a student into their own course --------
// The secretary still decides course *requests*: a request that is waiting for
// her cannot be short-circuited from here. What a teacher can do is take a
// student who is already registered at the centre into a course they teach, and
// take one out again. Nothing here touches money: the fee stays with the desk.

function courseForStaff(ctx, courseId) {
  const course = store.byId('courses', String(courseId || ''));
  if (!course) fail(404, 'Course not found.');
  if (ctx.user.role === 'teacher' && course.teacherId !== ctx.user.id) {
    fail(403, 'That course is not yours.');
  }
  return course;
}

function classListRow(student) {
  // Name and code only: a teacher never sees a parent number or a fee position.
  return { id: student.id, code: student.code, name: student.name, grade: student.grade };
}

route('GET', '/api/courses/:id/students', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'The class list of one course, with the students who could still be added',
  screen: 'Courses',
  requirements: ['R7', 'R27', 'R36'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const course = courseForStaff(ctx, ctx.params.id);
  const seats = courseSeatInfo(course.id);
  const students = enrolledStudents(course.id)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(classListRow);
  const candidates = store
    .where('students', (s) => s.active && !isEnrolled(s, course.id))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => ({ ...classListRow(s), waiting: pendingCourseIds(s).includes(course.id) }));
  return {
    status: 200,
    body: {
      course: {
        id: course.id,
        name: course.name,
        room: seats.room,
        capacity: seats.capacity,
        enrolled: seats.enrolled,
        seatsLeft: seats.seatsLeft,
        full: seats.full,
      },
      students,
      candidates,
    },
  };
});

route('POST', '/api/courses/:id/students', {
  roles: ['secretary', 'teacher'],
  summary: 'Put a registered student into a course (its teacher, or the secretary)',
  screen: 'Courses',
  requirements: ['R7', 'R27', 'R36'],
  codes: '201 Created, 400 Bad Request, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const course = courseForStaff(ctx, ctx.params.id);
  if (course.active === false) fail(409, 'This course is switched off. Switch it on before adding students.');
  const student = store.byId('students', String((ctx.body && ctx.body.studentId) || ''));
  if (!student || !student.active) fail(400, 'Pick a registered student.', { fields: ['studentId'] });
  if (isEnrolled(student, course.id)) fail(409, `${student.name} is already in ${course.name}.`);
  if (pendingCourseIds(student).includes(course.id)) {
    fail(409, `${student.name} has a course request waiting for the secretary. She decides that one, not the class list.`);
  }
  const seats = courseSeatInfo(course.id);
  // Over the seat count is the secretary's call, as it is when she accepts a
  // request: she is the one who knows the room.
  const force = !!(ctx.body && ctx.body.force === true) && ctx.user.role !== 'teacher';
  if (seats.full && !force) {
    fail(409, `${seats.room || 'This course'} is full: ${seats.enrolled} of ${seats.capacity} seats taken. The secretary can accept over the count if the room takes one more.`, { seats });
  }
  const enrollment = store.insert('enrollments', {
    id: store.nextId('enrollments', 'ENR'),
    studentId: student.id,
    courseId: course.id,
    status: 'active',
    requestedAt: nowIso(),
    activatedAt: nowIso(),
    activatedBy: ctx.user.id,
    addedBy: ctx.user.id,
    source: ctx.user.role === 'teacher' ? 'teacher' : 'secretary',
  });
  if (!student.courseId) store.update('students', student.id, { courseId: course.id });
  audit(ctx.user.id, 'enrollment.added', 'enrollments', enrollment.id,
    `${student.name} added to ${course.name} by the ${ctx.user.role}${seats.full ? ' (over the seat count)' : ''}`);
  return {
    status: 201,
    body: {
      enrollment: { id: enrollment.id, status: enrollment.status, source: enrollment.source },
      seats: courseSeatInfo(course.id),
    },
  };
});

route('DELETE', '/api/courses/:id/students/:studentId', {
  roles: ['secretary', 'teacher'],
  summary: 'Take a student out of a course (its teacher, or the secretary)',
  screen: 'Courses',
  requirements: ['R7', 'R27'],
  codes: '200 OK, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const course = courseForStaff(ctx, ctx.params.id);
  const student = store.byId('students', String(ctx.params.studentId || ''));
  if (!student) fail(404, 'Student not found.');
  const enrollment = store.find('enrollments', (e) => e.studentId === student.id &&
    e.courseId === course.id && e.status === 'active');
  if (!enrollment) fail(404, `${student.name} is not in ${course.name}.`);
  // The row is kept as 'removed', so the history and the attendance records
  // that point at it still read.
  store.update('enrollments', enrollment.id, { status: 'removed', removedAt: nowIso(), removedBy: ctx.user.id });
  if (student.courseId === course.id) {
    const left = store.where('enrollments', (e) => e.studentId === student.id && e.status === 'active').map((e) => e.courseId);
    store.update('students', student.id, { courseId: left[0] || '' });
  }
  audit(ctx.user.id, 'enrollment.removed', 'enrollments', enrollment.id,
    `${student.name} removed from ${course.name} by the ${ctx.user.role}`);
  return { status: 200, body: { seats: courseSeatInfo(course.id), studentId: student.id } };
});

// --- Performance: attendance over time ------------------------------------
// The centre keeps attendance, not marks. This is the attendance side of a
// student's performance: the sessions their courses held, how many of them they
// attended, per course and month by month, with the recent sessions listed.
// Nothing here invents a grade, because there are no grades in this data.

function percentOf(part, whole) {
  return whole ? Math.round((part / whole) * 100) : null;
}

function performanceOf(student) {
  const today = todayStr();
  const rows = enrollmentsOf(student.id).filter((e) => ['active', 'removed'].includes(e.status));
  const courseIds = [...new Set(rows.map((e) => e.courseId))];
  if (!courseIds.length && student.courseId) courseIds.push(student.courseId);
  const held = store
    .where('sessions', (s) => courseIds.includes(s.courseId) && s.date <= today)
    .slice()
    .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));
  const attended = new Set(store.where('attendance', (a) => a.studentId === student.id).map((a) => a.sessionId));
  const countIn = (list) => list.filter((s) => attended.has(s.id)).length;

  const byCourse = courseIds.map((id) => {
    const course = store.byId('courses', id);
    const mine = held.filter((s) => s.courseId === id);
    const present = countIn(mine);
    return {
      courseId: id,
      name: course ? course.name : '(removed)',
      teacherName: course ? userName(course.teacherId) : '',
      sessions: mine.length,
      attended: present,
      missed: mine.length - present,
      percent: percentOf(present, mine.length),
    };
  });

  const months = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
  }
  const monthly = months.map((month) => {
    const mine = held.filter((s) => s.date.startsWith(month));
    const present = countIn(mine);
    return { month, sessions: mine.length, attended: present, percent: percentOf(present, mine.length) };
  });

  const recent = held.slice(-8).reverse().map((s) => {
    const course = store.byId('courses', s.courseId);
    return {
      sessionId: s.id,
      date: s.date,
      startTime: s.startTime,
      courseName: course ? course.name : '(removed)',
      topic: s.topic || '',
      attended: attended.has(s.id),
    };
  });

  const present = countIn(held);
  return {
    student: { id: student.id, code: student.code, name: student.name, grade: student.grade },
    overall: { sessions: held.length, attended: present, missed: held.length - present, percent: percentOf(present, held.length) },
    byCourse,
    monthly,
    recent,
    note: 'Attendance is the performance measure this system keeps. Marks and grades are not recorded here, so no exam score appears on this screen.',
  };
}

route('GET', '/api/students/:id/performance', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'One student attendance over time, per course and month by month',
  screen: 'Students',
  requirements: ['R50'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const student = store.byId('students', String(ctx.params.id || ''));
  if (!student) fail(404, 'Student not found.');
  if (ctx.user.role === 'teacher') {
    // A teacher reads only a student who is, or was, in one of their courses.
    const mine = store.where('courses', (c) => c.teacherId === ctx.user.id).map((c) => c.id);
    const shares = enrollmentsOf(student.id).some((e) => e.status !== 'rejected' && mine.includes(e.courseId));
    if (!shares) fail(403, 'That student is not in one of your courses.');
  }
  return { status: 200, body: performanceOf(student) };
});

// --- The week at a glance -------------------------------------------------
// The timetable used to be a list of sessions. This is the week as a grid: the
// course slots that repeat every week, and the dated sessions on top of them.

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseWeeklySlot(text) {
  const raw = String(text || '');
  const time = raw.match(/(\d{1,2}):(\d{2})/);
  const days = [];
  raw.split(/[&,]/).forEach((part) => {
    const token = part.trim().slice(0, 3).toLowerCase();
    const index = WEEKDAYS.findIndex((day) => day.toLowerCase() === token);
    if (index >= 0 && !days.includes(index)) days.push(index);
  });
  return { days, startTime: time ? `${pad(time[1])}:${time[2]}` : '' };
}

function weekStartOf(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  // The centre week starts on Saturday.
  d.setDate(d.getDate() - ((d.getDay() + 1) % 7));
  return todayStr(d);
}

function endTimeOf(startTime, durationMinutes) {
  const [h, m] = String(startTime || '00:00').split(':').map(Number);
  const total = (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0) + Number(durationMinutes || 0);
  return `${pad(Math.floor((total % 1440) / 60))}:${pad(total % 60)}`;
}

route('GET', '/api/schedule/weekly', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'The week as a grid: every course slot and every session, day by day',
  screen: 'Weekly schedule',
  requirements: ['R51'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const start = weekStartOf(ctx.query.get('week') || todayStr());
  const mine = ctx.user.role === 'teacher'
    ? store.where('courses', (c) => c.teacherId === ctx.user.id).map((c) => c.id)
    : null;
  const courses = store.all('courses').filter((c) => c.active !== false && (!mine || mine.includes(c.id)));
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(`${start}T00:00:00`);
    d.setDate(d.getDate() + i);
    const date = todayStr(d);
    const items = [];
    courses.forEach((course) => {
      const slot = parseWeeklySlot(course.schedule);
      if (!slot.days.includes(d.getDay())) return;
      const seats = courseSeatInfo(course.id);
      items.push({
        kind: 'course',
        courseId: course.id,
        name: course.name,
        room: course.room,
        teacherName: userName(course.teacherId),
        startTime: slot.startTime,
        endTime: '',
        seats: { enrolled: seats.enrolled, capacity: seats.capacity },
      });
    });
    store.where('sessions', (s) => s.date === date && (!mine || mine.includes(s.courseId))).forEach((session) => {
      const course = store.byId('courses', session.courseId);
      items.push({
        kind: 'session',
        sessionId: session.id,
        courseId: session.courseId,
        name: course ? course.name : '(removed)',
        room: session.room || (course ? course.room : ''),
        teacherName: course ? userName(course.teacherId) : '',
        startTime: session.startTime,
        endTime: endTimeOf(session.startTime, session.durationMinutes),
        topic: session.topic || '',
        status: session.status,
        present: store.where('attendance', (a) => a.sessionId === session.id).length,
      });
    });
    items.sort((a, b) => String(a.startTime || '99').localeCompare(String(b.startTime || '99')));
    days.push({ date, weekday: WEEKDAYS[d.getDay()], isToday: date === todayStr(), items });
  }
  return {
    status: 200,
    body: { weekStart: start, weekEnd: days[6].date, today: todayStr(), scope: mine ? 'my-courses' : 'whole-centre', days },
  };
});

// --- Money, split by role -------------------------------------------------

route('GET', '/api/payments/summary', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'The money this role is allowed to see, for one month',
  screen: 'Payments',
  requirements: ['R33', 'R34', 'R15'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const month = ctx.query.get('month') || monthStr();
  const isTeacher = ctx.user.role === 'teacher';
  const myCourses = isTeacher
    ? store.where('courses', (c) => c.teacherId === ctx.user.id).map((c) => c.id)
    : null;
  const inScope = (courseId) => !myCourses || myCourses.includes(courseId);

  const monthPayments = store.where('payments', (p) => p.month === month && inScope(p.courseId));
  const approved = monthPayments.filter((p) => p.status === 'approved');
  const pending = monthPayments.filter((p) => p.status === 'pending');
  const total = (rows) => rows.reduce((sum, p) => sum + p.amountEGP, 0);

  const collectedEGP = total(approved);
  const centerShareEGP = approved.reduce((sum, p) => sum + centerShareOf(p), 0);
  const paidToCenterEGP = store.where('centerPayments', (p) => p.month === month &&
    (isTeacher ? p.teacherId === ctx.user.id : inScope(p.courseId)))
    .reduce((sum, p) => sum + p.amountEGP, 0);

  const byCourse = store.all('courses')
    .filter((c) => inScope(c.id))
    .map((c) => {
      const rows = approved.filter((p) => p.courseId === c.id);
      const collected = total(rows);
      const center = rows.reduce((sum, p) => sum + centerShareOf(p), 0);
      return {
        courseId: c.id,
        name: c.name,
        teacherName: userName(c.teacherId),
        centerSharePercent: centerPercent(c.id),
        collectedEGP: collected,
        centerShareEGP: center,
        teacherShareEGP: collected - center,
      };
    });

  const outstandingEGP = store.where('students', (s) => s.active && activeCourseIds(s).some((id) => inScope(id)))
    .map((s) => studentView(s, month))
    .reduce((sum, s) => sum + s.outstandingEGP, 0);

  const body = {
    month,
    role: ctx.user.role,
    scope: isTeacher ? 'my-courses' : 'whole-centre',
    collectedEGP,
    pendingEGP: total(pending),
    approvedCount: approved.length,
    pendingCount: pending.length,
    centerShareEGP,
    teacherShareEGP: collectedEGP - centerShareEGP,
    paidToCenterEGP,
    centerDueEGP: Math.max(0, centerShareEGP - paidToCenterEGP),
    outstandingEGP,
    pendingEnrolments: isTeacher ? 0 : store.where('enrollments', (e) => e.status === 'pending').length,
    byCourse,
  };
  // The teacher's account is with the centre, not with the students. What the
  // students still owe is the desk's business, so those numbers do not leave the
  // server for a teacher at all.
  if (isTeacher) {
    delete body.outstandingEGP;
    delete body.pendingEGP;
    delete body.pendingCount;
  }
  return { status: 200, body };
});

route('GET', '/api/center-payments', {
  roles: ['manager', 'teacher'],
  summary: 'Payments teachers made to the centre: the manager\'s expenses section',
  screen: 'Payments',
  requirements: ['R33'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const month = ctx.query.get('month') || '';
  const payments = store.where('centerPayments', (p) => (!month || p.month === month) &&
    (ctx.user.role === 'manager' || p.teacherId === ctx.user.id))
    .slice()
    .sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt))
    .map((p) => {
      const teacher = store.byId('users', p.teacherId);
      const course = store.byId('courses', p.courseId);
      return {
        id: p.id,
        teacherId: p.teacherId,
        teacherName: teacher ? teacher.name : '(removed)',
        courseId: p.courseId,
        courseName: course ? course.name : '',
        month: p.month,
        amountEGP: p.amountEGP,
        method: p.method,
        paidAt: p.paidAt,
        recordedBy: userName(p.recordedBy),
        note: p.note || '',
      };
    });
  return { status: 200, body: { month: month || monthStr(), payments } };
});

route('POST', '/api/center-payments', {
  roles: ['manager'],
  summary: 'Record a payment a teacher made to the centre (manager only)',
  screen: 'Payments',
  requirements: ['R33', 'R17'],
  codes: '201 Created, 400 Bad Request, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const { teacherId, courseId, amountEGP, method, note, month } = ctx.body;
  const teacher = store.byId('users', teacherId);
  if (!teacher || teacher.role !== 'teacher') fail(404, 'Teacher not found.');
  const amount = Number(amountEGP);
  if (!Number.isFinite(amount) || amount <= 0) {
    fail(400, 'The amount must be a number greater than zero.', { fields: ['amountEGP'] });
  }
  const course = store.byId('courses', courseId);
  if (!course) fail(400, 'The selected course does not exist.', { fields: ['courseId'] });
  if (course.teacherId !== teacher.id) {
    fail(400, 'That course is not taught by this teacher.', { fields: ['courseId'] });
  }
  const methods = ['cash', 'card', 'transfer'];
  if (method && !methods.includes(method)) {
    fail(400, `The method must be one of: ${methods.join(', ')}.`, { fields: ['method'] });
  }
  const payment = store.insert('centerPayments', {
    id: store.nextId('centerPayments', 'CPY'),
    teacherId: teacher.id,
    courseId: course.id,
    month: String(month || monthStr()),
    amountEGP: amount,
    method: method || 'cash',
    paidAt: nowIso(),
    recordedBy: ctx.user.id,
    note: String(note || ''),
  });
  audit(ctx.user.id, 'center.payment', 'centerPayments', payment.id,
    `${amount} EGP received from ${teacher.name} for ${course.name}`);
  return { status: 201, body: { payment } };
});

// --- Parent notifications -------------------------------------------------
// Requirement: the parents hear about an absence the same day, by SMS and by
// email. No gateway is configured in this demo, so a send is recorded in the
// notification log as queued for the outbox: the row holds the exact address,
// subject and body a gateway would receive, and the screen says so. Nothing is
// pretended to have been delivered.

const NOTIFICATION_CHANNELS = ['sms', 'email'];

function absenteesOf(session) {
  const present = new Set(store.where('attendance', (a) => a.sessionId === session.id).map((a) => a.studentId));
  return enrolledStudents(session.courseId).filter((student) => !present.has(student.id));
}

function notificationBody(kind, student, extra = {}) {
  const month = extra.month || monthStr();
  if (kind === 'absence') {
    const session = extra.session;
    const course = session ? store.byId('courses', session.courseId) : null;
    const when = session ? `${session.date} at ${session.startTime}` : 'today';
    return {
      subject: `Absence notice - ${student.name}`,
      body: `Dear ${student.parentName}, ${student.name} was marked absent from ${course ? course.name : 'class'} on ${when}. `
        + 'Please contact the front desk if this is not correct.',
    };
  }
  if (kind === 'monthly') {
    // The same words the Reports screen shows for the monthly parent report: one
    // wording, so what the desk reads out is what the parent receives.
    const rows = studentAttendanceRows(student).filter((row) => String(row.date).slice(0, 7) === month);
    const present = rows.filter((row) => row.present).length;
    return {
      subject: `Monthly report - ${student.name} - ${month}`,
      body: parentReportText(student, month, rows, present, [], feePosition(student, month)),
    };
  }
  return {
    subject: extra.subject || `Message about ${student.name}`,
    body: String(extra.note || ''),
  };
}

function notificationView(row) {
  const student = store.byId('students', row.studentId);
  return {
    id: row.id,
    studentId: row.studentId,
    studentName: student ? student.name : '(removed)',
    studentCode: student ? student.code : '',
    channel: row.channel,
    to: row.to,
    kind: row.kind,
    subject: row.subject,
    body: row.body,
    status: row.status,
    queuedAt: row.queuedAt,
    createdBy: userName(row.createdBy),
  };
}

// The preview: the exact words and the exact address, before anything is sent.
route('POST', '/api/notifications/preview', {
  roles: ['manager', 'secretary'],
  summary: 'The message a parent would get, without sending it',
  screen: 'Notifications',
  requirements: ['R44'],
  codes: '200 OK, 400 Bad Request, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const { studentId, kind = 'absence', sessionId, month, channel = 'sms', subject, note } = ctx.body;
  const student = store.byId('students', String(studentId || ''));
  if (!student) fail(404, 'Student not found.');
  const session = sessionId ? store.byId('sessions', String(sessionId)) : null;
  const content = notificationBody(kind, student, { session, month, subject, note });
  const to = channel === 'email' ? student.parentEmail : student.parentPhone;
  return {
    status: 200,
    body: {
      channel,
      to,
      subject: content.subject,
      body: content.body,
      missing: channel === 'email' ? !student.parentEmail : !student.parentPhone,
    },
  };
});

route('GET', '/api/notifications', {
  roles: ['manager', 'secretary'],
  summary: 'What was sent to parents, to whom and when',
  screen: 'Notifications',
  requirements: ['R44'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const rows = store.all('notifications')
    .slice()
    .sort((a, b) => new Date(b.queuedAt) - new Date(a.queuedAt))
    .slice(0, 200)
    .map(notificationView);
  return { status: 200, body: { notifications: rows, count: rows.length } };
});

route('POST', '/api/notifications', {
  roles: ['manager', 'secretary'],
  summary: 'Send an absence notice, a monthly report or a note to a parent',
  screen: 'Notifications',
  requirements: ['R44'],
  codes: '201 Created, 400 Bad Request, 403 Forbidden, 404 Not Found, 409 Conflict',
}, async (ctx) => {
  const { studentId, kind = 'absence', sessionId, month, channel = 'sms', subject, note } = ctx.body;
  if (!NOTIFICATION_CHANNELS.includes(String(channel))) {
    fail(400, `The channel must be one of: ${NOTIFICATION_CHANNELS.join(', ')}.`, { fields: ['channel'] });
  }
  const student = store.byId('students', String(studentId || ''));
  if (!student) fail(404, 'Student not found.');
  const session = sessionId ? store.byId('sessions', String(sessionId)) : null;
  if (kind === 'absence' && sessionId && !session) fail(404, 'Session not found.');
  const to = String((channel === 'email' ? student.parentEmail : student.parentPhone) || '').trim();
  if (!to) {
    fail(409, channel === 'email'
      ? 'This student has no parent email on file.'
      : 'This student has no parent phone on file.');
  }
  const content = notificationBody(kind, student, { session, month, subject, note });
  const row = store.insert('notifications', {
    id: store.nextId('notifications', 'NTF'),
    studentId: student.id,
    sessionId: session ? session.id : null,
    channel: String(channel),
    to,
    kind: String(kind),
    subject: content.subject,
    body: content.body,
    status: 'queued',
    queuedAt: nowIso(),
    createdBy: ctx.user.id,
  });
  audit(ctx.user.id, 'notification.queued', 'notifications', row.id,
    `${content.subject} queued to ${to} by ${channel}`);
  return { status: 201, body: { notification: notificationView(row) } };
});

// The absent students of one session: what the "notify the parents" action on
// the attendance screen works from.
route('GET', '/api/sessions/:id/absentees', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'Who did not check in to a session, with the parent contact',
  screen: 'Attendance',
  requirements: ['R44'],
  codes: '200 OK, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const session = store.byId('sessions', ctx.params.id);
  if (!session) fail(404, 'Session not found.');
  if (ctx.user.role === 'teacher') {
    const course = store.byId('courses', session.courseId);
    if (!course || course.teacherId !== ctx.user.id) fail(403, 'A teacher can only see their own sessions.');
  }
  const rows = absenteesOf(session).map((student) => ({
    id: student.id,
    code: student.code,
    name: student.name,
    parentName: student.parentName,
    parentPhone: student.parentPhone,
    parentEmail: student.parentEmail || '',
  }));
  return { status: 200, body: { session: sessionView(session), absentees: rows } };
});

// --- Reports --------------------------------------------------------------
// One report, three audiences: the manager sees the whole centre, the
// secretary the whole desk, the teacher only their own courses. A date range
// decides which sessions and which payments count.

function dateRangeOf(query) {
  const today = todayStr();
  const first = `${monthStr()}-01`;
  const from = String(query.get('from') || first);
  const to = String(query.get('to') || today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    fail(400, 'The date range has to be two dates in YYYY-MM-DD form.', { fields: ['from', 'to'] });
  }
  if (from > to) fail(400, 'The start of the range is after its end.', { fields: ['from', 'to'] });
  return { from, to };
}

function reportScope(user) {
  return user.role === 'teacher'
    ? store.where('courses', (c) => c.teacherId === user.id).map((c) => c.id)
    : null;
}

route('GET', '/api/reports', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'Attendance and money between two dates, per student and per course',
  screen: 'Reports',
  requirements: ['R42'],
  codes: '200 OK, 400 Bad Request, 403 Forbidden',
}, async (ctx) => {
  const { from, to } = dateRangeOf(ctx.query);
  const scope = reportScope(ctx.user);
  const courseFilter = ctx.query.get('courseId');
  const inScope = (courseId) => (!scope || scope.includes(courseId)) && (!courseFilter || courseId === courseFilter);

  const sessions = store.where('sessions', (s) => s.date >= from && s.date <= to && inScope(s.courseId));
  const sessionIds = new Set(sessions.map((s) => s.id));
  const attendance = store.where('attendance', (a) => sessionIds.has(a.sessionId));
  const payments = store.where('payments', (p) => p.status === 'approved' && inScope(p.courseId) &&
    String(p.paidAt).slice(0, 10) >= from && String(p.paidAt).slice(0, 10) <= to);

  const studentIds = new Set();
  for (const session of sessions) for (const s of enrolledStudents(session.courseId)) studentIds.add(s.id);
  for (const payment of payments) studentIds.add(payment.studentId);

  const students = [...studentIds].map((id) => {
    const student = store.byId('students', id);
    const theirSessions = student ? sessions.filter((s) => activeCourseIds(student).includes(s.courseId)) : [];
    const present = attendance.filter((a) => a.studentId === id && sessionIds.has(a.sessionId)).length;
    const collected = payments.filter((p) => p.studentId === id).reduce((sum, p) => sum + p.amountEGP, 0);
    return {
      studentId: id,
      code: student ? student.code : '',
      name: student ? student.name : '(removed)',
      grade: student ? student.grade : '',
      sessions: theirSessions.length,
      present,
      absent: theirSessions.length - present,
      rate: theirSessions.length ? Math.round((present / theirSessions.length) * 100) : 0,
      collectedEGP: collected,
      outstandingEGP: student ? feePosition(student).outstandingEGP : 0,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const expected = sessions.reduce((sum, s) => sum + enrolledStudents(s.courseId).length, 0);
  const byCourse = store.all('courses').filter((c) => inScope(c.id)).map((course) => {
    const mine = sessions.filter((s) => s.courseId === course.id);
    const ids = new Set(mine.map((s) => s.id));
    const present = attendance.filter((a) => ids.has(a.sessionId)).length;
    const seats = mine.reduce((sum, s) => sum + enrolledStudents(s.courseId).length, 0);
    return {
      courseId: course.id,
      name: course.name,
      teacherName: userName(course.teacherId),
      sessions: mine.length,
      present,
      expected: seats,
      rate: seats ? Math.round((present / seats) * 100) : 0,
      collectedEGP: payments.filter((p) => p.courseId === course.id).reduce((sum, p) => sum + p.amountEGP, 0),
    };
  });

  return {
    status: 200,
    body: {
      from,
      to,
      scope: ctx.user.role === 'teacher' ? 'my-courses' : 'whole-centre',
      totals: {
        sessions: sessions.length,
        present: attendance.length,
        expected,
        rate: expected ? Math.round((attendance.length / expected) * 100) : 0,
        collectedEGP: payments.reduce((sum, p) => sum + p.amountEGP, 0),
        students: students.length,
      },
      students,
      byCourse,
    },
  };
});

// The monthly sheet a parent gets: attendance session by session, the rate, the
// payments and what is still due.
route('GET', '/api/reports/parent/:studentId', {
  roles: ['manager', 'secretary'],
  summary: 'The monthly report for one student, ready to send to a parent',
  screen: 'Reports',
  requirements: ['R42', 'R43'],
  codes: '200 OK, 400 Bad Request, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const student = store.byId('students', ctx.params.studentId);
  if (!student) fail(404, 'Student not found.');
  const month = ctx.query.get('month') || monthStr();
  if (!/^\d{4}-\d{2}$/.test(month)) fail(400, 'The month has to be in YYYY-MM form.', { fields: ['month'] });
  const rows = studentAttendanceRows(student).filter((row) => String(row.date).slice(0, 7) === month);
  const present = rows.filter((row) => row.present).length;
  const payments = studentPayments(student).filter((p) => p.month === month);
  const fee = feePosition(student, month);
  return {
    status: 200,
    body: {
      month,
      student: {
        id: student.id,
        code: student.code,
        name: student.name,
        grade: student.grade,
        parentName: student.parentName,
        parentPhone: student.parentPhone,
        parentEmail: student.parentEmail,
      },
      courses: studentCourses(student).map((course) => course.name),
      attendance: {
        sessions: rows.length,
        present,
        absent: rows.length - present,
        rate: rows.length ? Math.round((present / rows.length) * 100) : 0,
        rows,
      },
      fee,
      payments,
      text: parentReportText(student, month, rows, present, payments, fee),
    },
  };
});

function parentReportText(student, month, rows, present, payments, fee) {
  const absent = rows.length - present;
  const rate = rows.length ? Math.round((present / rows.length) * 100) : 0;
  const lines = [
    `Educational Center System - monthly report for ${student.name} (${student.code})`,
    `Month: ${month}`,
    '',
    `Sessions: ${rows.length}   Attended: ${present}   Absent: ${absent}   Attendance: ${rate}%`,
  ];
  if (absent) {
    const missed = rows.filter((row) => !row.present).map((row) => `${row.date} ${row.startTime}`);
    lines.push(`Missed: ${missed.join(', ')}`);
  }
  const paid = payments.filter((p) => p.status === 'approved').reduce((sum, p) => sum + p.amountEGP, 0);
  const waiting = payments.filter((p) => p.status === 'pending').reduce((sum, p) => sum + p.amountEGP, 0);
  lines.push('', `Fee: ${fee.feeEGP} EGP   Approved: ${paid} EGP   Waiting: ${waiting} EGP   Still due: ${fee.outstandingEGP} EGP`);
  lines.push('', 'Please contact the front desk if anything here looks wrong.');
  return lines.join('\n');
}

// --- Expenses and profit -------------------------------------------------
// Requirement 6.5: profit is revenue minus rent, electricity, water,
// maintenance and salaries. Until now the system had revenue only, and the
// manager's "expenses" section was the teachers' share, which is a different
// thing: that is income for the centre, not a cost.

const EXPENSE_CATEGORIES = ['rent', 'electricity', 'water', 'maintenance', 'salaries', 'other'];

function expenseView(row) {
  return {
    id: row.id,
    category: row.category,
    amountEGP: row.amountEGP,
    month: row.month,
    spentAt: row.spentAt,
    note: row.note || '',
    recordedBy: userName(row.recordedBy),
  };
}

function revenueOf(month) {
  return store.where('payments', (p) => p.month === month && p.status === 'approved')
    .reduce((sum, p) => sum + p.amountEGP, 0);
}

function expensesOf(month) {
  return store.where('expenses', (e) => e.month === month).reduce((sum, e) => sum + e.amountEGP, 0);
}

function financeOf(month) {
  const rows = store.where('expenses', (e) => e.month === month);
  const byCategory = {};
  for (const category of EXPENSE_CATEGORIES) byCategory[category] = 0;
  for (const row of rows) byCategory[row.category] = (byCategory[row.category] || 0) + row.amountEGP;
  const revenueEGP = revenueOf(month);
  const expensesEGP = rows.reduce((sum, e) => sum + e.amountEGP, 0);
  const teacherShareEGP = store
    .where('payments', (p) => p.month === month && p.status === 'approved')
    .reduce((sum, p) => sum + (p.amountEGP - centerShareOf(p)), 0);
  return {
    month,
    revenueEGP,
    expensesEGP,
    profitEGP: revenueEGP - expensesEGP,
    marginPercent: revenueEGP ? Math.round(((revenueEGP - expensesEGP) / revenueEGP) * 100) : 0,
    byCategory,
    teacherShareEGP,
    centerShareEGP: revenueEGP - teacherShareEGP,
    entries: rows.length,
  };
}

route('GET', '/api/expenses', {
  roles: ['manager'],
  summary: 'The centre\'s running costs for a month, by category',
  screen: 'Expenses & profit',
  requirements: ['R40'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const month = ctx.query.get('month') || monthStr();
  const expenses = store.where('expenses', (e) => e.month === month)
    .slice()
    .sort((a, b) => new Date(b.spentAt) - new Date(a.spentAt))
    .map(expenseView);
  return { status: 200, body: { month, categories: EXPENSE_CATEGORIES, expenses } };
});

route('POST', '/api/expenses', {
  roles: ['manager'],
  summary: 'Record a centre expense (manager only)',
  screen: 'Expenses & profit',
  requirements: ['R40'],
  codes: '201 Created, 400 Bad Request, 403 Forbidden',
}, async (ctx) => {
  const { category, amountEGP, month, spentAt, note } = ctx.body;
  if (!EXPENSE_CATEGORIES.includes(String(category))) {
    fail(400, `The category must be one of: ${EXPENSE_CATEGORIES.join(', ')}.`, { fields: ['category'] });
  }
  const amount = Number(amountEGP);
  if (!Number.isFinite(amount) || amount <= 0) {
    fail(400, 'The amount must be a number greater than zero.', { fields: ['amountEGP'] });
  }
  const when = spentAt ? String(spentAt) : nowIso();
  const row = store.insert('expenses', {
    id: store.nextId('expenses', 'EXP'),
    category: String(category),
    amountEGP: amount,
    month: String(month || monthStr(new Date(when))),
    spentAt: when,
    note: String(note || ''),
    recordedBy: ctx.user.id,
    createdAt: nowIso(),
  });
  audit(ctx.user.id, 'expense.recorded', 'expenses', row.id, `${amount} EGP ${category} recorded`);
  return { status: 201, body: { expense: expenseView(row), finance: financeOf(row.month) } };
});

route('PUT', '/api/expenses/:id', {
  roles: ['manager'],
  summary: 'Correct an expense',
  screen: 'Expenses & profit',
  requirements: ['R40'],
  codes: '200 OK, 400 Bad Request, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const row = store.byId('expenses', ctx.params.id);
  if (!row) fail(404, 'Expense not found.');
  const patch = {};
  if (ctx.body.category !== undefined) {
    if (!EXPENSE_CATEGORIES.includes(String(ctx.body.category))) {
      fail(400, `The category must be one of: ${EXPENSE_CATEGORIES.join(', ')}.`, { fields: ['category'] });
    }
    patch.category = String(ctx.body.category);
  }
  if (ctx.body.amountEGP !== undefined) {
    const amount = Number(ctx.body.amountEGP);
    if (!Number.isFinite(amount) || amount <= 0) fail(400, 'The amount must be a number greater than zero.', { fields: ['amountEGP'] });
    patch.amountEGP = amount;
  }
  if (ctx.body.month !== undefined) patch.month = String(ctx.body.month);
  if (ctx.body.spentAt !== undefined) patch.spentAt = String(ctx.body.spentAt);
  if (ctx.body.note !== undefined) patch.note = String(ctx.body.note);
  const updated = store.update('expenses', row.id, patch);
  audit(ctx.user.id, 'expense.updated', 'expenses', row.id, `${updated.amountEGP} EGP ${updated.category} corrected`);
  return { status: 200, body: { expense: expenseView(updated), finance: financeOf(updated.month) } };
});

route('DELETE', '/api/expenses/:id', {
  roles: ['manager'],
  summary: 'Delete an expense',
  screen: 'Expenses & profit',
  requirements: ['R40'],
  codes: '204 No Content, 403 Forbidden, 404 Not Found',
}, async (ctx) => {
  const row = store.byId('expenses', ctx.params.id);
  if (!row) fail(404, 'Expense not found.');
  store.remove('expenses', row.id);
  audit(ctx.user.id, 'expense.deleted', 'expenses', row.id, `${row.amountEGP} EGP ${row.category} deleted`);
  return { status: 204 };
});

route('GET', '/api/finance/summary', {
  roles: ['manager'],
  summary: 'Revenue, expenses and profit for a month, with the year so far',
  screen: 'Expenses & profit',
  requirements: ['R40', 'R41'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const month = ctx.query.get('month') || monthStr();
  const [year, monthNumber] = month.split('-').map(Number);
  const months = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(year, monthNumber - 1 - i, 1);
    months.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
  }
  const series = months
    .map((m) => financeOf(m))
    .filter((row) => row.revenueEGP || row.expensesEGP)
    .reverse();
  const yearRevenue = series.reduce((sum, row) => sum + row.revenueEGP, 0);
  const yearExpenses = series.reduce((sum, row) => sum + row.expensesEGP, 0);
  return {
    status: 200,
    body: {
      month,
      finance: financeOf(month),
      series,
      year: {
        revenueEGP: yearRevenue,
        expensesEGP: yearExpenses,
        profitEGP: yearRevenue - yearExpenses,
      },
    },
  };
});

// --- The student's own screens: one student, their own records only ------
// A student login carries a studentId, and every handler below starts from
// that record. No handler takes a student id from the request, so one student
// cannot read another student's fees or attendance by changing a URL.

function currentStudent(user) {
  const student = user && user.studentId ? store.byId('students', user.studentId) : null;
  if (!student || !student.active) {
    fail(403, 'This login is not linked to an active student record.');
  }
  return student;
}

function studentCourses(student) {
  return courseRows(activeCourseIds(student)).map((course) => ({
    id: course.id,
    name: course.name,
    subject: course.subject,
    level: course.level,
    room: course.room,
    schedule: course.schedule,
    feeEGP: course.feeEGP,
    teacherName: userName(course.teacherId),
  }));
}

function studentPayments(student) {
  return store.where('payments', (p) => p.studentId === student.id)
    .slice()
    .sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt))
    .map((p) => {
      const course = store.byId('courses', p.courseId);
      return {
        id: p.id,
        courseName: course ? course.name : '',
        amountEGP: p.amountEGP,
        purpose: p.purpose,
        method: p.method,
        status: p.status,
        month: p.month,
        paidAt: p.paidAt,
        approvedAt: p.approvedAt || null,
        collectedBy: p.collectedBy ? userName(p.collectedBy) : null,
        collectedAt: p.collectedAt || null,
        source: p.source || 'desk',
        note: p.note || '',
      };
    });
}

function studentSessionRows(student) {
  const ids = activeCourseIds(student);
  return store.where('sessions', (s) => ids.includes(s.courseId));
}

function studentAttendanceRows(student) {
  return studentSessionRows(student)
    .filter((s) => s.date <= todayStr())
    .slice()
    .sort((a, b) => `${b.date} ${b.startTime}`.localeCompare(`${a.date} ${a.startTime}`))
    .map((s) => {
      const record = store.find('attendance', (a) => a.sessionId === s.id && a.studentId === student.id);
      return {
        sessionId: s.id,
        date: s.date,
        startTime: s.startTime,
        topic: s.topic || '',
        room: s.room,
        status: s.status,
        present: Boolean(record),
        checkedInAt: record ? record.checkedInAt : null,
        method: record ? record.method : null,
      };
    });
}

route('GET', '/api/student/profile', {
  roles: ['student'],
  summary: 'The signed-in student, their course and this month\'s fee position',
  screen: 'Student dashboard',
  requirements: ['R2', 'R26', 'R27'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const student = currentStudent(ctx.user);
  const month = monthStr();
  return {
    status: 200,
    body: {
      month,
      student: {
        id: student.id,
        code: student.code,
        name: student.name,
        grade: student.grade,
        phone: student.phone,
        email: student.email,
        parentName: student.parentName,
        parentPhone: student.parentPhone,
        enrolledAt: student.enrolledAt,
      },
      courses: studentCourses(student),
      fee: feePosition(student, month),
    },
  };
});

route('GET', '/api/student/payments', {
  roles: ['student'],
  summary: 'The student\'s own payments and what is still owed this month',
  screen: 'Student dashboard',
  requirements: ['R14', 'R15', 'R28'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const student = currentStudent(ctx.user);
  const month = monthStr();
  return {
    status: 200,
    body: {
      month,
      fee: feePosition(student, month),
      payments: studentPayments(student),
    },
  };
});

route('GET', '/api/student/attendance', {
  roles: ['student'],
  summary: 'The student\'s own attendance record, session by session',
  screen: 'Student dashboard',
  requirements: ['R9', 'R13', 'R29'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const student = currentStudent(ctx.user);
  const rows = studentAttendanceRows(student);
  const present = rows.filter((row) => row.present).length;
  return {
    status: 200,
    body: {
      summary: {
        sessions: rows.length,
        present,
        absent: rows.length - present,
        rate: rows.length ? Math.round((present / rows.length) * 100) : 0,
      },
      sessions: rows,
    },
  };
});

route('GET', '/api/student/schedule', {
  roles: ['student'],
  summary: 'The student\'s upcoming sessions for their course',
  screen: 'Student dashboard',
  requirements: ['R24', 'R30'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const student = currentStudent(ctx.user);
  const today = todayStr();
  const sessions = studentSessionRows(student)
    .filter((s) => s.date >= today)
    .slice()
    .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`))
    .map((s) => {
      const course = store.byId('courses', s.courseId);
      const record = store.find('attendance', (a) => a.sessionId === s.id && a.studentId === student.id);
      return {
        id: s.id,
        date: s.date,
        startTime: s.startTime,
        durationMinutes: s.durationMinutes,
        room: s.room,
        topic: s.topic || '',
        courseName: course ? course.name : '',
        teacherName: course ? userName(course.teacherId) : '',
        status: s.status,
        checkedIn: Boolean(record),
      };
    });
  return { status: 200, body: { today, sessions } };
});

// The dashboard a student lands on: one request, everything on the screen.
route('GET', '/api/student/dashboard', {
  roles: ['student'],
  summary: 'Everything on the student dashboard: courses, absences, fees, next session',
  screen: 'Student dashboard',
  requirements: ['R32', 'R27', 'R29', 'R30'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const student = currentStudent(ctx.user);
  const month = monthStr();
  const today = todayStr();
  const rows = studentAttendanceRows(student);
  const present = rows.filter((row) => row.present).length;
  const upcoming = studentSessionRows(student)
    .filter((s) => s.date >= today)
    .slice()
    .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`))
    .slice(0, 8)
    .map((s) => {
      const course = store.byId('courses', s.courseId);
      const record = store.find('attendance', (a) => a.sessionId === s.id && a.studentId === student.id);
      return {
        id: s.id,
        date: s.date,
        startTime: s.startTime,
        room: s.room,
        topic: s.topic || '',
        courseName: course ? course.name : '',
        teacherName: course ? userName(course.teacherId) : '',
        status: s.status,
        checkedIn: Boolean(record),
      };
    });

  return {
    status: 200,
    body: {
      month,
      student: {
        id: student.id,
        code: student.code,
        name: student.name,
        grade: student.grade,
        phone: student.phone,
        email: student.email,
        parentName: student.parentName,
        parentPhone: student.parentPhone,
        enrolledAt: student.enrolledAt,
      },
      courses: studentCourses(student),
      requested: courseRows(pendingCourseIds(student)).map((course) => ({
        id: course.id,
        name: course.name,
        feeEGP: course.feeEGP,
      })),
      fee: feePosition(student, month),
      attendance: {
        sessions: rows.length,
        present,
        absent: rows.length - present,
        rate: rows.length ? Math.round((present / rows.length) * 100) : 0,
        recent: rows.slice(0, 10),
      },
      nextSession: upcoming[0] || null,
      upcoming,
      payments: studentPayments(student).slice(0, 5),
    },
  };
});

// Every course at the centre, marked with the ones this student is in or asked
// for: the Courses tab.
// The student side of "Pay Fees": the student chooses a method and confirms, and
// the request lands at the desk. The money is still taken and approved there,
// because the demo has no card gateway; what changes is that the student starts
// it and the desk sees exactly what was asked for.
route('POST', '/api/student/payments', {
  roles: ['student'],
  summary: 'Ask to pay a course fee, choosing the method',
  screen: 'Student dashboard',
  requirements: ['R46'],
  codes: '201 Created, 400 Bad Request, 403 Forbidden, 409 Conflict',
}, async (ctx) => {
  const student = currentStudent(ctx.user);
  const { courseId, amountEGP, method, note } = ctx.body || {};
  const courses = activeCourseIds(student);
  const targetCourseId = String(courseId || courses[0] || student.courseId || '');
  if (!courses.includes(targetCourseId)) fail(400, 'You are not enrolled in that course.', { fields: ['courseId'] });
  const amount = Number(amountEGP);
  if (!Number.isFinite(amount) || amount <= 0) fail(400, 'The amount must be a number greater than zero.', { fields: ['amountEGP'] });
  const methods = ['cash', 'card', 'transfer'];
  if (method && !methods.includes(String(method))) {
    fail(400, `The method must be one of: ${methods.join(', ')}.`, { fields: ['method'] });
  }
  const month = monthStr();
  const position = feePosition(student, month);
  if (amount > position.outstandingEGP) {
    fail(409, `That is more than you owe this month (${position.outstandingEGP} EGP).`, { fields: ['amountEGP'] });
  }
  const payment = store.insert('payments', {
    id: store.nextId('payments', 'PAY'),
    studentId: student.id,
    courseId: targetCourseId,
    amountEGP: amount,
    purpose: 'subscription',
    method: method || 'cash',
    status: 'pending',
    month,
    paidAt: nowIso(),
    recordedBy: ctx.user.id,
    source: 'student',
    note: String(note || 'Asked for from the student dashboard'),
    createdAt: nowIso(),
  });
  audit(ctx.user.id, 'payment.requested', 'payments', payment.id,
    `${student.name} asked to pay ${amount} EGP by ${payment.method}`);
  return {
    status: 201,
    body: {
      payment: { id: payment.id, status: payment.status, amountEGP: payment.amountEGP, method: payment.method },
      message: 'Request sent. Take it to the front desk: the secretary records the money and the manager approves it.',
    },
  };
});

route('GET', '/api/student/courses', {
  roles: ['student'],
  summary: 'Every course at the centre, with the ones the student is in',
  screen: 'Courses',
  requirements: ['R32', 'R27'],
  codes: '200 OK, 401 Unauthorized, 403 Forbidden',
}, async (ctx) => {
  const student = currentStudent(ctx.user);
  const enrolledIds = activeCourseIds(student);
  const requestedIds = pendingCourseIds(student);
  const courses = store.all('courses')
    .filter((c) => c.active !== false)
    .map((c) => ({
      id: c.id,
      name: c.name,
      subject: c.subject,
      level: c.level,
      room: c.room,
      schedule: c.schedule,
      feeEGP: c.feeEGP,
      teacherName: userName(c.teacherId),
      students: enrolledStudents(c.id).length,
      capacity: Number(c.capacity) || 0,
      seatsLeft: Math.max(0, (Number(c.capacity) || 0) - enrolledStudents(c.id).length),
      enrolled: enrolledIds.includes(c.id),
      requested: requestedIds.includes(c.id),
    }));
  return { status: 200, body: { month: monthStr(), courses, enrolledCount: enrolledIds.length } };
});

// A student asks for a course. The enrolment stays pending until the secretary
// accepts it, which is the point where she checks the seats in the room.
route('POST', '/api/student/enrollments', {
  roles: ['student'],
  summary: 'Ask for a course the student is not in yet',
  screen: 'Courses',
  requirements: ['R32', 'R27'],
  codes: '201 Created, 400 Bad Request, 403 Forbidden, 409 Conflict',
}, async (ctx) => {
  const student = currentStudent(ctx.user);
  const course = store.byId('courses', String((ctx.body && ctx.body.courseId) || ''));
  if (!course) fail(400, 'The selected course does not exist.', { fields: ['courseId'] });
  if (isEnrolled(student, course.id)) fail(409, 'You are already enrolled in this course.');
  const waiting = store.find('enrollments', (e) => e.studentId === student.id &&
    e.courseId === course.id && e.status === 'pending');
  if (waiting) fail(409, 'You already asked for this course. It is waiting for the secretary.');

  const enrollment = store.insert('enrollments', {
    id: store.nextId('enrollments', 'ENR'),
    studentId: student.id,
    courseId: course.id,
    status: 'pending',
    requestedAt: nowIso(),
    requestedBy: ctx.user.id,
  });
  audit(ctx.user.id, 'enrollment.requested', 'enrollments', enrollment.id,
    `${student.name} asked for ${course.name}`);
  return {
    status: 201,
    body: {
      enrollment: { ...enrollment, courseName: course.name, feeEGP: course.feeEGP },
      message: 'Request sent. The secretary checks the seats and accepts you; pay the fee at the desk.',
    },
  };
});

// --- Reports and metadata -------------------------------------------------

route('GET', '/api/dashboard', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'Counts, money and recent activity for the dashboard',
  screen: 'Dashboard',
  requirements: ['R18', 'R19', 'R17'],
  codes: '200 OK, 401 Unauthorized',
}, async (ctx) => ({ status: 200, body: dashboard(ctx.user) }));

route('GET', '/api/meta/traceability', {
  roles: 'public',
  summary: 'Requirements mapped to endpoints and screens',
  screen: 'Traceability',
  requirements: ['R1', 'R18'],
  codes: '200 OK',
}, async () => ({
  status: 200,
  body: {
    generatedAt: nowIso(),
    requirements: REQUIREMENTS,
    screens: SCREENS,
    routes: routes
      .filter((r) => r.pattern.startsWith('/api/'))
      .map((r) => ({
        method: r.method,
        path: r.pattern,
        roles: r.roles === 'public' ? ['public'] : r.roles,
        summary: r.summary,
        screen: r.screen,
        requirements: r.requirements,
        codes: r.codes,
      }))
      .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)),
  },
}));

route('GET', '/api/meta/backups', {
  roles: ['manager', 'secretary', 'teacher'],
  summary: 'Daily database backups on disk',
  screen: 'Traceability',
  requirements: ['R22'],
  codes: '200 OK',
}, async () => {
  const dir = path.join(__dirname, 'data', 'backups');
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().reverse().map((f) => ({
      file: f,
      bytes: fs.statSync(path.join(dir, f)).size,
      createdAt: fs.statSync(path.join(dir, f)).mtime.toISOString(),
    }))
    : [];
  return { status: 200, body: { backups: files } };
});

// ---------------------------------------------------------------------------
// HTTP layer: static files, routing, error handling
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function serveStatic(req, res, pathname) {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.replace(/^\/+/, ''));
  const target = path.join(PUBLIC_DIR, relative);
  if (!target.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }
  fs.readFile(target, (err, data) => {
    if (err) {
      if (pathname !== '/' && !path.extname(pathname)) {
        // Unknown page without an extension: hand back the app shell.
        fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (err2, html) => {
          if (err2) return sendJson(res, 404, { error: 'Not found' });
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(html);
        });
        return;
      }
      return sendJson(res, 404, { error: 'Not found' });
    }
    const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

function authenticate(req) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const payload = auth.readToken(match[1]);
  if (!payload || !payload.jti) return null;
  // A token is only good while the session it was issued with is open. That is
  // what logout changes, and it is checked on every request.
  const session = sessionOf(payload.jti);
  if (!session || session.revokedAt) return null;
  if (new Date(session.expiresAt).getTime() < Date.now()) return null;
  const user = store.byId('users', payload.sub);
  if (!user || !user.active) return null;
  // The session id travels with the user for the handlers that need it
  // (logout), without touching the stored user row.
  return { ...user, sessionId: session.id, sessionJti: payload.jti };
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') return sendEmpty(res, 204);

  if (!requestUrl.pathname.startsWith('/api/')) {
    return serveStatic(req, res, requestUrl.pathname);
  }

  const candidates = routes.filter((r) => r.method === req.method && r.regex.test(requestUrl.pathname));
  if (!candidates.length) {
    // Distinguish "no such endpoint" from "wrong method on a real endpoint".
    const samePath = routes.filter((r) => r.regex.test(requestUrl.pathname));
    if (samePath.length) {
      return sendJson(res, 405, {
        error: `Method ${req.method} is not allowed on ${requestUrl.pathname}.`,
        allowed: [...new Set(samePath.map((r) => r.method))],
      });
    }
    return sendJson(res, 404, { error: `No endpoint for ${req.method} ${requestUrl.pathname}.` });
  }

  const matched = candidates[0];
  const rawParams = matched.regex.exec(requestUrl.pathname).slice(1);
  const params = {};
  matched.keys.forEach((key, index) => { params[key] = rawParams[index]; });

  try {
    let user = null;
    if (matched.roles !== 'public') {
      user = authenticate(req);
      // 401: we do not know who you are.
      if (!user) {
        return sendJson(res, 401, { error: 'Sign in first. Your session is missing or has expired.' });
      }
      // 403: we know who you are, but this is not your screen.
      if (!matched.roles.includes(user.role)) {
        return sendJson(res, 403, { error: `A ${user.role} cannot use this action.` });
      }
    }

    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJsonBody(req) : {};
    const origin = `http://${req.headers.host || `localhost:${PORT}`}`;
    const result = await matched.handler({ req, res, params, query: requestUrl.searchParams, body, user, origin });

    if (result.status === 204) return sendEmpty(res, 204);
    return sendJson(res, result.status, result.body);
  } catch (error) {
    if (error instanceof HttpError) {
      return sendJson(res, error.status, { error: error.message, ...error.extra });
    }
    console.error('Unexpected error:', error);
    return sendJson(res, 500, { error: 'Unexpected server error.' });
  }
});

function localAddresses() {
  const addresses = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const entry of list || []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
    }
  }
  return addresses;
}

const { created, backup } = store.init();

server.listen(PORT, () => {
  console.log('');
  console.log('  Educational Center System');
  console.log('  -------------------------');
  console.log(`  Open:      http://localhost:${PORT}`);
  for (const address of localAddresses()) {
    console.log(`  On a phone: http://${address}:${PORT}   (same Wi-Fi, no internet needed)`);
  }
  console.log('');
  console.log('  Accounts:');
  console.log('    manager@center.test   / manager123');
  console.log('    secretary@center.test / secretary123');
  console.log('    teacher@center.test   / teacher123');
  console.log('    s1001@student.center.test / student123   (one login per student)');
  console.log('');
  if (created) console.log('  First run: the database was created with demo data.');
  if (backup) console.log(`  Daily backup written: data/backups/${backup}`);
  console.log('  Press Ctrl+C to stop.');
  console.log('');
});



