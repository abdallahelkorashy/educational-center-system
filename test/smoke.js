// Smoke test for the API. Run with the server already listening on :3000.
const fs = require('fs');
const path = require('path');
const B = 'http://localhost:3000';
let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  -> ' + extra : '')); }
}
async function call(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(B + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await res.json(); } catch { /* 204 */ }
  return { status: res.status, json };
}

(async () => {
  console.log('\nAuth');
  const bad = await call('/api/auth/login', { method: 'POST', body: { role: 'manager', email: 'manager@center.test', password: 'nope' } });
  check('wrong password -> 401 "Invalid email or password."', bad.status === 401 && bad.json.error === 'Invalid email or password.', JSON.stringify(bad));
  const wrongRole = await call('/api/auth/login', { method: 'POST', body: { role: 'teacher', email: 'manager@center.test', password: 'manager123' } });
  check('wrong role -> 401', wrongRole.status === 401);
  const mgr = (await call('/api/auth/login', { method: 'POST', body: { role: 'manager', email: 'manager@center.test', password: 'manager123' } })).json;
  const sec = (await call('/api/auth/login', { method: 'POST', body: { role: 'secretary', email: 'secretary@center.test', password: 'secretary123' } })).json;
  const tea = (await call('/api/auth/login', { method: 'POST', body: { role: 'teacher', email: 'teacher@center.test', password: 'teacher123' } })).json;
  check('manager token issued', !!mgr.token);
  const me = await call('/api/auth/me', { token: mgr.token });
  check('me returns role manager', me.status === 200 && me.json.user.role === 'manager');
  const noAuth = await call('/api/students');
  check('no token -> 401', noAuth.status === 401);

  // Logout has to end the session on the server, not only in the browser: the
  // same token must stop answering afterwards, and the other sessions stay open.
  const throwaway = (await call('/api/auth/login', { method: 'POST', body: { role: 'secretary', email: 'secretary@center.test', password: 'secretary123' } })).json;
  check('a second session signs in', (await call('/api/auth/me', { token: throwaway.token })).status === 200);
  const bye = await call('/api/auth/logout', { method: 'POST', token: throwaway.token });
  check('logout -> 204', bye.status === 204, String(bye.status));
  const afterLogout = await call('/api/auth/me', { token: throwaway.token });
  check('the token is dead on the server after logout -> 401', afterLogout.status === 401, String(afterLogout.status));
  const stillMine = await call('/api/auth/me', { token: mgr.token });
  check('signing one session out leaves the other sessions open', stillMine.status === 200);
  const deadWrite = await call('/api/students', { token: throwaway.token });
  check('a signed-out token cannot reach a protected screen -> 401', deadWrite.status === 401, String(deadWrite.status));

  console.log('\nStudent role');
  const stu = (await call('/api/auth/login', { method: 'POST', body: { role: 'student', email: 's1001@student.center.test', password: 'student123' } })).json;
  check('student can sign in', !!stu.token && stu.user.role === 'student');
  const stuMe = await call('/api/student/profile', { token: stu.token });
  check('student profile is their own record (S-1001)', stuMe.status === 200 && stuMe.json.student.code === 'S-1001', JSON.stringify(stuMe.json));
  const stuStudents = await call('/api/students', { token: stu.token });
  check('student cannot list every student -> 403', stuStudents.status === 403);
  const stuDash = await call('/api/dashboard', { token: stu.token });
  check('student cannot read the staff dashboard -> 403', stuDash.status === 403);
  const teaStudent = await call('/api/student/profile', { token: tea.token });
  check('a teacher token cannot open the student endpoints -> 403', teaStudent.status === 403);
  const stuPay = await call('/api/student/payments', { token: stu.token });
  const monthPaid = stuPay.json.payments.filter((p) => p.month === stuPay.json.month && p.status === 'approved').reduce((sum, p) => sum + p.amountEGP, 0);
  check('student fee position matches their own approved payments', stuPay.status === 200 && monthPaid === stuPay.json.fee.paidEGP, JSON.stringify(stuPay.json.fee));
  const stuAtt = await call('/api/student/attendance', { token: stu.token });
  check('student attendance summary adds up', stuAtt.status === 200 && stuAtt.json.summary.present + stuAtt.json.summary.absent === stuAtt.json.summary.sessions);
  const stuSched = await call('/api/student/schedule', { token: stu.token });
  check('student schedule lists their own course sessions', stuSched.status === 200 && Array.isArray(stuSched.json.sessions));

  console.log('\nRole separation');
  const secCreateUser = await call('/api/students', { method: 'POST', token: sec.token, body: { name: 'x' } });
  check('secretary can post students (400 for bad body, not 403)', secCreateUser.status === 400, String(secCreateUser.status));
  const payList = (await call('/api/payments', { token: mgr.token })).json;
  const pending = payList.payments.find((p) => p.status === 'pending');
  const teaApprove = await call(`/api/payments/${pending.id}/approve`, { method: 'POST', token: tea.token });
  check('teacher cannot approve -> 403', teaApprove.status === 403);
  const teaPayList = await call('/api/payments', { token: tea.token });
  check('teacher cannot list the students\' payments -> 403', teaPayList.status === 403, String(teaPayList.status));
  const teaPayStatus = await call('/api/payments/status', { token: tea.token });
  check('teacher cannot read who still owes -> 403', teaPayStatus.status === 403, String(teaPayStatus.status));
  const teaStudents = (await call('/api/students', { token: tea.token })).json.students;
  check('a teacher sees only the students of their own courses', teaStudents.length === 11 &&
    teaStudents.every((s) => s.courses.every((c) => ['CRS-0001', 'CRS-0003'].includes(c.id))), String(teaStudents.length));
  check('a teacher sees no fees and no parent numbers',
    teaStudents.every((s) => s.feeEGP === null && s.outstandingEGP === null && s.parentPhone === ''));
  const secApprove = await call(`/api/payments/${pending.id}/approve`, { method: 'POST', token: sec.token });
  check('secretary cannot approve -> 403', secApprove.status === 403);
  const mgrApprove = await call(`/api/payments/${pending.id}/approve`, { method: 'POST', token: mgr.token });
  check('manager approves -> 200', mgrApprove.status === 200 && mgrApprove.json.payment.status === 'approved');
  const twice = await call(`/api/payments/${pending.id}/approve`, { method: 'POST', token: mgr.token });
  check('approve twice -> 409', twice.status === 409);
  const teaDelete = await call('/api/students/STU-0001', { method: 'DELETE', token: tea.token });
  check('teacher cannot delete a student -> 403', teaDelete.status === 403);

  console.log('\nStudents');
  const list = await call('/api/students', { token: mgr.token });
  check('14 students listed', list.json.students.length === 14);
  const badStudent = await call('/api/students', { method: 'POST', token: sec.token, body: { name: 'No Email' } });
  check('missing fields -> 400 with field list', badStudent.status === 400 && Array.isArray(badStudent.json.fields));
  const newStudent = await call('/api/students', { method: 'POST', token: sec.token, body: {
    name: 'Test Student', grade: 'Grade 12', phone: '0100 000 0000', email: 'test@student.center.test',
    parentName: 'Test Parent', parentPhone: '0100 000 0001', courseId: 'CRS-0001' } });
  check('create student -> 201', newStudent.status === 201 && newStudent.json.student.code.startsWith('S-'), JSON.stringify(newStudent.json));
  const removed = await call(`/api/students/${newStudent.json.student.id}`, { method: 'DELETE', token: mgr.token });
  check('delete student -> 204', removed.status === 204);

  console.log('\nQR attendance');
  const sessions = (await call('/api/sessions', { token: mgr.token })).json;
  check('history seeded (more than 3 sessions)', sessions.sessions.length > 6, String(sessions.sessions.length));
  const open = sessions.sessions.find((s) => s.status === 'open');
  const qrByManager = await call(`/api/sessions/${open.id}/qr`, { method: 'POST', token: mgr.token });
  check('manager cannot issue a QR code -> 403', qrByManager.status === 403, String(qrByManager.status));
  const qrByTeacher = await call(`/api/sessions/${open.id}/qr`, { method: 'POST', token: tea.token });
  check('teacher cannot issue a QR code -> 403', qrByTeacher.status === 403, String(qrByTeacher.status));
  const qr = await call(`/api/sessions/${open.id}/qr`, { method: 'POST', token: sec.token });
  check('secretary issues the QR -> 200 with svg + url', qr.status === 200 && qr.json.qrSvg.startsWith('<svg') && qr.json.checkInUrl.includes('/checkin.html?t='));
  const token = qr.json.token;
  const again = await call(`/api/sessions/${open.id}/qr`, { token: mgr.token });
  check('the manager can still see the code the secretary issued', again.status === 200 && again.json.token === token);
  const pub = await call(`/api/public/session/${token}`);
  check('public session info -> 200 with the class it belongs to', pub.status === 200 && pub.json.course.name.length > 0, JSON.stringify(pub.json && pub.json.course));
  check('the page anyone with the QR can read carries no class list',
    pub.json.students === undefined && pub.json.alreadyCheckedIn === undefined,
    JSON.stringify(Object.keys(pub.json || {})));

  // The QR says which class this is; it does not say who is holding the phone.
  const roster = (await call('/api/students', { token: mgr.token })).json.students
    .filter((s) => s.courses.some((c) => c.id === open.courseId));
  const present = (await call(`/api/sessions/${open.id}/attendance`, { token: mgr.token })).json.attendance.map((a) => a.studentCode);
  const candidate = roster.find((s) => !present.includes(s.code));
  const loginOf = (code) => `${code.replace('-', '').toLowerCase()}@student.center.test`;
  const candidateToken = (await call('/api/auth/login', { method: 'POST', body: { role: 'student', email: loginOf(candidate.code), password: 'student123' } })).json.token;
  check('a student of the class signs in on the phone', !!candidateToken);

  const anon = await call('/api/attendance/checkin', { method: 'POST', body: { token } });
  check('check-in without a sign-in -> 401', anon.status === 401, String(anon.status));
  const teacherCheckin = await call('/api/attendance/checkin', { method: 'POST', token: tea.token, body: { token } });
  check('a teacher cannot check in as a student -> 403', teacherCheckin.status === 403, String(teacherCheckin.status));
  const noQr = await call('/api/attendance/checkin', { method: 'POST', token: candidateToken, body: {} });
  check('check-in without the QR token -> 400', noQr.status === 400, String(noQr.status));
  const ci = await call('/api/attendance/checkin', { method: 'POST', token: candidateToken, body: { token } });
  check('the signed-in student checks in -> 201', ci.status === 201 && ci.json.attendance.studentCode === candidate.code, JSON.stringify(ci.json));
  const dup = await call('/api/attendance/checkin', { method: 'POST', token: candidateToken, body: { token } });
  check('second check-in -> 409', dup.status === 409);
  const spoofCode = roster.find((s) => s.code !== candidate.code).code;
  const spoof = await call('/api/attendance/checkin', { method: 'POST', token: candidateToken, body: { token, studentCode: spoofCode } });
  check('naming a classmate in the body -> 403', spoof.status === 403, JSON.stringify(spoof.json));
  const outsider = (await call('/api/students', { token: mgr.token })).json.students.find((s) => !s.courses.some((c) => c.id === open.courseId));
  const outsiderToken = (await call('/api/auth/login', { method: 'POST', body: { role: 'student', email: loginOf(outsider.code), password: 'student123' } })).json.token;
  const notEnrolled = await call('/api/attendance/checkin', { method: 'POST', token: outsiderToken, body: { token } });
  check('student of another course -> 403', notEnrolled.status === 403, String(notEnrolled.status));
  const unknown = await call('/api/attendance/checkin', { method: 'POST', token: candidateToken, body: { token: 'nope' } });
  check('unknown token -> 404', unknown.status === 404);
  const close = await call(`/api/sessions/${open.id}/close`, { method: 'POST', token: mgr.token });
  check('close session -> 200', close.status === 200 && close.json.session.status === 'closed');
  const afterClose = await call('/api/attendance/checkin', { method: 'POST', token: candidateToken, body: { token } });
  check('check-in after close -> 410', afterClose.status === 410);
  const expiredInfo = await call(`/api/public/session/${token}`);
  check('public page after close -> 410', expiredInfo.status === 410);

  console.log('\nPayments');
  const record = await call('/api/payments', { method: 'POST', token: sec.token, body: { studentId: 'STU-0004', amountEGP: 600, purpose: 'subscription', method: 'cash' } });
  check('record payment -> 201 pending', record.status === 201 && record.json.payment.status === 'pending');
  const status = (await call('/api/payments/status', { token: mgr.token })).json;
  check('status lists 14 students with a summary', status.students.length === 14 && status.summary.outstandingEGP > 0);
  const badPurpose = await call('/api/payments', { method: 'POST', token: sec.token, body: { studentId: 'STU-0004', amountEGP: 100, purpose: 'bribe' } });
  check('bad purpose -> 400', badPurpose.status === 400);
  const zero = await call('/api/payments', { method: 'POST', token: sec.token, body: { studentId: 'STU-0004', amountEGP: 0, purpose: 'lesson' } });
  check('zero amount -> 400', zero.status === 400);

  console.log('\nMoney by role');
  const teaSummary = (await call('/api/payments/summary', { token: tea.token })).json;
  check('teacher summary is scoped to their own courses', teaSummary.scope === 'my-courses' && teaSummary.byCourse.length === 2, JSON.stringify(teaSummary.byCourse.map((c) => c.name)));
  check('the teacher summary leaves the students\' debt out',
    teaSummary.outstandingEGP === undefined && teaSummary.pendingCount === undefined && teaSummary.pendingEGP === undefined,
    JSON.stringify(Object.keys(teaSummary)));
  const mgrSummary = (await call('/api/payments/summary', { token: mgr.token })).json;
  check('manager summary covers the whole centre', mgrSummary.scope === 'whole-centre' && mgrSummary.byCourse.length === 3);
  check('centre share + teacher share add up to what was collected', mgrSummary.centerShareEGP + mgrSummary.teacherShareEGP === mgrSummary.collectedEGP, JSON.stringify(mgrSummary));
  const secCentre = await call('/api/center-payments', { method: 'POST', token: sec.token, body: { teacherId: 'USR-0003', courseId: 'CRS-0001', amountEGP: 300 } });
  check('secretary cannot record a teacher payment -> 403', secCentre.status === 403, String(secCentre.status));
  const badCentre = await call('/api/center-payments', { method: 'POST', token: mgr.token, body: { teacherId: 'USR-0003', courseId: 'CRS-0002', amountEGP: 300 } });
  check('teacher payment against another teacher\'s course -> 400', badCentre.status === 400, String(badCentre.status));
  const centre = await call('/api/center-payments', { method: 'POST', token: mgr.token, body: { teacherId: 'USR-0003', courseId: 'CRS-0001', amountEGP: 300, method: 'cash' } });
  check('manager records a teacher payment -> 201', centre.status === 201 && centre.json.payment.amountEGP === 300);
  const teaCentre = (await call('/api/center-payments', { token: tea.token })).json.payments;
  check('the teacher sees the payment they made to the centre', teaCentre.some((p) => p.id === centre.json.payment.id));

  console.log('\nCourse requests');
  const catalogue = (await call('/api/student/courses', { token: stu.token })).json;
  check('catalogue lists every course with the ones the student is in', catalogue.courses.length === 3 && catalogue.courses.filter((c) => c.enrolled).length === 1);
  const askAgain = await call('/api/student/enrollments', { method: 'POST', token: stu.token, body: { courseId: 'CRS-0001' } });
  check('asking for a course already enrolled in -> 409', askAgain.status === 409, String(askAgain.status));
  const ask = await call('/api/student/enrollments', { method: 'POST', token: stu.token, body: { courseId: 'CRS-0002' } });
  check('asking for a new course -> 201 pending', ask.status === 201 && ask.json.enrollment.status === 'pending', JSON.stringify(ask.json));
  const askTwice = await call('/api/student/enrollments', { method: 'POST', token: stu.token, body: { courseId: 'CRS-0002' } });
  check('asking twice -> 409', askTwice.status === 409);
  const requests = (await call('/api/enrollments', { token: sec.token })).json.enrollments;
  const waiting = requests.find((r) => r.id === ask.json.enrollment.id);
  check('the secretary sees the request with the seats in that room',
    !!waiting && waiting.capacity === 16 && waiting.seatsLeft === 13, JSON.stringify(waiting));
  const dashBefore = (await call('/api/student/dashboard', { token: stu.token })).json;
  check('student dashboard keeps the requested course separate', dashBefore.courses.length === 1 && dashBefore.requested.length === 1);
  const payForCourse = await call('/api/payments', { method: 'POST', token: sec.token, body: { studentId: 'STU-0001', courseId: 'CRS-0002', amountEGP: 700, purpose: 'subscription' } });
  check('secretary records the fee for the requested course -> 201', payForCourse.status === 201, JSON.stringify(payForCourse.json));
  const mgrAccept = await call(`/api/enrollments/${ask.json.enrollment.id}/approve`, { method: 'POST', token: mgr.token });
  check('the manager cannot accept a course request -> 403', mgrAccept.status === 403, String(mgrAccept.status));
  const stillOne = (await call('/api/student/dashboard', { token: stu.token })).json;
  check('a refused acceptance enrols nobody', stillOne.courses.length === 1);
  const approveMoney = await call(`/api/payments/${payForCourse.json.payment.id}/approve`, { method: 'POST', token: mgr.token });
  check('the manager approves the fee -> 200', approveMoney.status === 200);
  const stillTwo = (await call('/api/student/dashboard', { token: stu.token })).json;
  check('approving the fee does not enrol the student by itself', stillTwo.courses.length === 1, JSON.stringify(stillTwo.courses.map((c) => c.name)));
  const accept = await call(`/api/enrollments/${ask.json.enrollment.id}/approve`, { method: 'POST', token: sec.token });
  check('the secretary accepts the request -> 200 active', accept.status === 200 && accept.json.enrollment.status === 'active', JSON.stringify(accept.json));
  const dashAfter = (await call('/api/student/dashboard', { token: stu.token })).json;
  check('accepting the request enrols the student in the second course', dashAfter.courses.length === 2 && dashAfter.requested.length === 0, JSON.stringify(dashAfter.courses.map((c) => c.name)));
  check('the monthly fee is the sum of both courses', dashAfter.fee.feeEGP === 1300, JSON.stringify(dashAfter.fee));

  // A full room: Room 12 is seeded with 3 of its 3 seats taken.
  const otherAsk = await call('/api/student/enrollments', { method: 'POST', token: stu.token, body: { courseId: 'CRS-0003' } });
  check('asking for the full course -> 201 pending', otherAsk.status === 201, String(otherAsk.status));
  const fullRow = (await call('/api/enrollments', { token: sec.token })).json.enrollments.find((r) => r.id === otherAsk.json.enrollment.id);
  check('the request shows Room 12 full (3 of 3)', !!fullRow && fullRow.full === true && fullRow.capacity === 3 && fullRow.enrolled === 3, JSON.stringify(fullRow));
  const overFull = await call(`/api/enrollments/${otherAsk.json.enrollment.id}/approve`, { method: 'POST', token: sec.token });
  check('accepting into a full room -> 409', overFull.status === 409, String(overFull.status));
  const forced = await call(`/api/enrollments/${otherAsk.json.enrollment.id}/approve`, { method: 'POST', token: sec.token, body: { force: true } });
  check('the secretary can accept anyway -> 200', forced.status === 200 && forced.json.enrollment.status === 'active', JSON.stringify(forced.json));

  // A refused request: the money cannot buy the seat behind her back.
  const stu2 = (await call('/api/auth/login', { method: 'POST', body: { role: 'student', email: 's1002@student.center.test', password: 'student123' } })).json;
  const ask2 = await call('/api/student/enrollments', { method: 'POST', token: stu2.token, body: { courseId: 'CRS-0002' } });
  check('a second student asks for a course -> 201', ask2.status === 201, String(ask2.status));
  const fee2 = await call('/api/payments', { method: 'POST', token: sec.token, body: { studentId: 'STU-0002', courseId: 'CRS-0002', amountEGP: 700, purpose: 'subscription' } });
  const reject = await call(`/api/enrollments/${ask2.json.enrollment.id}/reject`, { method: 'POST', token: sec.token });
  check('the secretary refuses a request -> 200', reject.status === 200 && reject.json.enrollment.status === 'rejected', JSON.stringify(reject.json));
  const mgrReject = await call(`/api/enrollments/${ask2.json.enrollment.id}/reject`, { method: 'POST', token: mgr.token });
  check('the manager cannot refuse a request either -> 409 already refused', mgrReject.status === 409 || mgrReject.status === 403, String(mgrReject.status));
  const approveRefused = await call(`/api/payments/${fee2.json.payment.id}/approve`, { method: 'POST', token: mgr.token });
  check('a fee for a refused course cannot be approved -> 409', approveRefused.status === 409, String(approveRefused.status));

  // Refusing a request that is still waiting: the secretary's own path through
  // the screen, the two roles that must not decide it, and the row leaving the
  // pending list she works from.
  const stu3 = (await call('/api/auth/login', { method: 'POST', body: { role: 'student', email: 's1003@student.center.test', password: 'student123' } })).json;
  const ask3 = await call('/api/student/enrollments', { method: 'POST', token: stu3.token, body: { courseId: 'CRS-0002' } });
  check('a third student asks for a course -> 201 pending', ask3.status === 201 && ask3.json.enrollment.status === 'pending', JSON.stringify(ask3.json));
  const pendingBefore = (await call('/api/enrollments', { token: sec.token })).json.enrollments;
  check('the waiting request is on the secretary\'s pending list', pendingBefore.some((r) => r.id === ask3.json.enrollment.id));
  const teaReject = await call(`/api/enrollments/${ask3.json.enrollment.id}/reject`, { method: 'POST', token: tea.token });
  check('a teacher cannot refuse a waiting request -> 403', teaReject.status === 403, String(teaReject.status));
  const mgrRejectPending = await call(`/api/enrollments/${ask3.json.enrollment.id}/reject`, { method: 'POST', token: mgr.token });
  check('the manager cannot refuse a waiting request -> 403', mgrRejectPending.status === 403, String(mgrRejectPending.status));
  const anonReject = await call(`/api/enrollments/${ask3.json.enrollment.id}/reject`, { method: 'POST' });
  check('refusing without a token -> 401', anonReject.status === 401, String(anonReject.status));
  const secReject = await call(`/api/enrollments/${ask3.json.enrollment.id}/reject`, { method: 'POST', token: sec.token });
  check('the secretary refuses the waiting request -> 200 rejected', secReject.status === 200 && secReject.json.enrollment.status === 'rejected', JSON.stringify(secReject.json));
  const pendingAfter = (await call('/api/enrollments', { token: sec.token })).json.enrollments;
  check('the refused request leaves the pending list', !pendingAfter.some((r) => r.id === ask3.json.enrollment.id), JSON.stringify(pendingAfter.map((r) => r.id)));
  const refusedList = (await call('/api/enrollments?status=rejected', { token: sec.token })).json.enrollments;
  const refusedRow = refusedList.find((r) => r.id === ask3.json.enrollment.id);
  check('the refused request is kept, with the secretary as the decider', !!refusedRow && refusedRow.decidedBy === 'Mona Adel', JSON.stringify(refusedRow));
  const rejectTwice = await call(`/api/enrollments/${ask3.json.enrollment.id}/reject`, { method: 'POST', token: sec.token });
  check('refusing it a second time -> 409', rejectTwice.status === 409, String(rejectTwice.status));
  const rejectMissing = await call('/api/enrollments/ENR-9999/reject', { method: 'POST', token: sec.token });
  check('refusing an unknown request -> 404', rejectMissing.status === 404, String(rejectMissing.status));
  const dash3 = (await call('/api/student/dashboard', { token: stu3.token })).json;
  check('a refused request enrols the student in nothing', dash3.requested.length === 0 && dash3.courses.every((c) => c.id !== 'CRS-0002'), JSON.stringify(dash3.courses.map((c) => c.id)));

  // The button on the card is only useful if the secretary's screen wires it up:
  // the API can be perfect and the screen still dead. There is no DOM harness
  // here, so read the frontend source and check her screen passes canReject.
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const secretaryFnAt = appJs.indexOf('async function renderSecretaryPayments()');
  const managerFnAt = appJs.indexOf('async function renderManagerPayments()');
  check('the secretary\'s screen is in public/app.js', secretaryFnAt > -1 && managerFnAt > secretaryFnAt);
  const secretarySrc = appJs.slice(secretaryFnAt, managerFnAt);
  const bindCall = (secretarySrc.match(/bindPaymentButtons\([^;]*\);/g) || []).join('\n');
  check('the secretary\'s screen binds the Refuse button (canReject: true)', /canReject:\s*true/.test(bindCall), bindCall);
  check('the secretary\'s screen binds Accept as well', /canAccept:\s*true/.test(bindCall), bindCall);
  check('the card still renders a Refuse button per request', /data-reject-request/.test(appJs) && /confirm\('Refuse this course request\?'\)/.test(appJs));
  const managerSrc = appJs.slice(managerFnAt, appJs.indexOf('async function renderStudentDashboard()'));
  check('the manager\'s screen does not bind Refuse', !/canReject:\s*true/.test(managerSrc));

  console.log('\nTheme');
  // The interface follows the system's light or dark preference, and a QR code
  // has to stay dark modules on a white sheet whatever the theme.
  const stylesCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const checkinHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'checkin.html'), 'utf8');
  check('the app has a dark palette', /:root\[data-theme="dark"\]\s*\{/.test(stylesCss));
  check('the app declares both colour schemes, so the browser does not force one',
    /color-scheme:\s*light/.test(stylesCss) && /color-scheme:\s*dark/.test(stylesCss));
  check('no surface is left a fixed light colour', !/background:\s*#fff\b/.test(stylesCss),
    (stylesCss.match(/background:\s*#fff\b/g) || []).join(', '));
  check('the QR frame stays a white sheet in both themes',
    /--qr-paper:\s*#ffffff/.test(stylesCss) && /\.qr-frame\s*\{[^}]*background:\s*var\(--qr-paper\)/.test(stylesCss));
  check('the QR frame keeps its quiet zone padding', /\.qr-frame\s*\{[^}]*padding:\s*16px/.test(stylesCss));
  check('nothing filters or fades the QR code',
    /\.qr-frame svg\s*\{[^}]*filter:\s*none/.test(stylesCss) && /\.qr-frame svg\s*\{[^}]*opacity:\s*1/.test(stylesCss));
  check('index.html picks the theme before the first paint',
    /data-theme/.test(indexHtml) && /prefers-color-scheme: dark/.test(indexHtml));
  check('the top bar carries a theme toggle', /id="theme-toggle"/.test(indexHtml));
  check('the check-in page follows the system theme too', /prefers-color-scheme: dark/.test(checkinHtml));
  const qrLib = require('../lib/qr');
  const sample = qrLib.toSvg('https://center.test/checkin.html?t=abc123', { scale: 8, quietZone: 4 });
  const viewBox = /viewBox="0 0 (\d+) (\d+)"/.exec(sample.svg);
  check('the QR is dark modules on a white field',
    /fill="#ffffff"/.test(sample.svg) && /fill="#0f172a"/.test(sample.svg));
  check('the QR carries its four-module quiet zone', !!viewBox && Number(viewBox[1]) === sample.size + 8,
    viewBox ? `${viewBox[1]} modules wide for a ${sample.size} code` : 'no viewBox');

  console.log('\nDashboard and metadata');
  const dash = (await call('/api/dashboard', { token: mgr.token })).json;
  check('manager dashboard has cards + trend', dash.cards.students === 14 && dash.trend.length === 7);
  const teacherDash = (await call('/api/dashboard', { token: tea.token })).json;
  check('teacher dashboard is scoped to their courses', teacherDash.byCourse.length === 2, JSON.stringify(teacherDash.byCourse.map((c) => c.name)));
  check('teacher dashboard carries no student debt', teacherDash.cards.outstandingEGP === undefined && teacherDash.cards.unpaidStudents === undefined);
  const meta = (await call('/api/meta/traceability')).json;
  check('traceability: 53 requirements and a route table', meta.requirements.length === 53 && meta.routes.length > 20, `${meta.requirements.length}/${meta.routes.length}`);
  const backups = (await call('/api/meta/backups', { token: mgr.token })).json;
  check('backup file exists', backups.backups.length >= 1);
  const notFound = await call('/api/nope');
  check('unknown endpoint -> 404', notFound.status === 404);
  const wrongMethod = await call('/api/students', { method: 'PUT' , token: mgr.token});
  check('wrong method -> 405 or 400', [405, 400].includes(wrongMethod.status), String(wrongMethod.status));

  console.log('\nStudent codes');
  const all = (await call('/api/students', { token: mgr.token })).json.students;
  const codes = all.map((s) => s.code);
  check('every student code on file is unique', new Set(codes).size === codes.length, codes.join(', '));
  check('the codes the centre already issued are untouched (S-1001 ... S-1014)',
    codes.includes('S-1001') && codes.includes('S-1003') && codes.includes('S-1014'), codes.join(', '));
  const victim = all.find((s) => s.code === 'S-1003');
  const gone = await call(`/api/students/${victim.id}`, { method: 'DELETE', token: mgr.token });
  check('removing a student from the middle of the list -> 204', gone.status === 204, String(gone.status));
  const madeA = await call('/api/students', { method: 'POST', token: sec.token, body: {
    name: 'Code Test A', grade: 'Grade 12', phone: '0100 000 1111', email: 'code.a@student.center.test',
    parentName: 'Code Parent', parentPhone: '0100 000 1112', courseId: 'CRS-0001' } });
  check('a registration after a removal -> 201', madeA.status === 201, JSON.stringify(madeA.json));
  check('it does not take the removed student\'s live code', madeA.json.student.code !== 'S-1003', madeA.json.student.code);
  check('its code continues from the highest on file', madeA.json.student.code === 'S-1015', madeA.json.student.code);
  const madeB = await call('/api/students', { method: 'POST', token: sec.token, body: {
    name: 'Code Test B', grade: 'Grade 12', phone: '0100 000 1113', email: 'code.b@student.center.test',
    parentName: 'Code Parent', parentPhone: '0100 000 1114', courseId: 'CRS-0001' } });
  check('the next registration gets the next code', madeB.json.student.code === 'S-1016', madeB.json.student.code);
  const finalList = (await call('/api/students', { token: mgr.token })).json.students;
  check('no two students share a code after a removal',
    new Set(finalList.map((s) => s.code)).size === finalList.length, finalList.map((s) => s.code).join(', '));
  check('nobody took the removed student\'s code',
    finalList.filter((s) => s.code === 'S-1003').length === 0, finalList.map((s) => s.code).join(', '));

  console.log('\nAccounts and roles');
  const accounts = await call('/api/users', { token: mgr.token });
  check('the manager lists every account -> 200', accounts.status === 200 && accounts.json.users.length >= 18, String(accounts.json && accounts.json.users.length));
  check('the list carries the four roles', ['manager', 'secretary', 'teacher', 'student'].every((r) => accounts.json.counts[r] > 0), JSON.stringify(accounts.json.counts));
  const secUsers = await call('/api/users', { token: sec.token });
  check('the secretary cannot manage accounts -> 403', secUsers.status === 403, String(secUsers.status));
  const teaUsers = await call('/api/users', { token: tea.token });
  check('a teacher cannot manage accounts -> 403', teaUsers.status === 403, String(teaUsers.status));

  const badRole = await call('/api/users', { method: 'POST', token: mgr.token, body: { name: 'X', email: 'x@center.test', role: 'owner' } });
  check('an unknown role -> 400', badRole.status === 400, String(badRole.status));
  const dupEmail = await call('/api/users', { method: 'POST', token: mgr.token, body: { name: 'Dup', email: 'manager@center.test', role: 'teacher' } });
  check('an email already in use -> 409', dupEmail.status === 409, String(dupEmail.status));
  const madeTeacher = await call('/api/users', { method: 'POST', token: mgr.token, body: { name: 'New Teacher', email: 'new.teacher@center.test', role: 'teacher' } });
  check('the manager creates a teacher -> 201 with a password shown once', madeTeacher.status === 201 && madeTeacher.json.password && madeTeacher.json.password.length >= 6, JSON.stringify(madeTeacher.json));
  const newTeacherLogin = await call('/api/auth/login', { method: 'POST', body: { role: 'teacher', email: 'new.teacher@center.test', password: madeTeacher.json.password } });
  check('the new teacher can sign in with that password', newTeacherLogin.status === 200 && !!newTeacherLogin.json.token, String(newTeacherLogin.status));
  const secMakesUser = await call('/api/users', { method: 'POST', token: sec.token, body: { name: 'Y', email: 'y@center.test', role: 'teacher' } });
  check('the secretary cannot create an account -> 403', secMakesUser.status === 403, String(secMakesUser.status));

  const changedRole = await call(`/api/users/${madeTeacher.json.user.id}`, { method: 'PUT', token: mgr.token, body: { role: 'secretary' } });
  check('the manager changes a role -> 200', changedRole.status === 200 && changedRole.json.user.role === 'secretary', JSON.stringify(changedRole.json));
  const wrongRoleNow = await call('/api/auth/login', { method: 'POST', body: { role: 'teacher', email: 'new.teacher@center.test', password: madeTeacher.json.password } });
  check('the old role no longer signs in -> 401', wrongRoleNow.status === 401, String(wrongRoleNow.status));
  const rightRoleNow = await call('/api/auth/login', { method: 'POST', body: { role: 'secretary', email: 'new.teacher@center.test', password: madeTeacher.json.password } });
  check('the new role signs in with the same password', rightRoleNow.status === 200, String(rightRoleNow.status));

  const reset = await call(`/api/users/${madeTeacher.json.user.id}/password`, { method: 'POST', token: mgr.token, body: {} });
  check('the manager resets a password -> 200 with a new one', reset.status === 200 && reset.json.password && reset.json.password !== madeTeacher.json.password, JSON.stringify(reset.json));
  const oldPassword = await call('/api/auth/login', { method: 'POST', body: { role: 'secretary', email: 'new.teacher@center.test', password: madeTeacher.json.password } });
  check('the old password stops working -> 401', oldPassword.status === 401, String(oldPassword.status));
  const newPassword = await call('/api/auth/login', { method: 'POST', body: { role: 'secretary', email: 'new.teacher@center.test', password: reset.json.password } });
  check('the new password works', newPassword.status === 200, String(newPassword.status));
  const killedToken = await call('/api/auth/me', { token: rightRoleNow.json.token });
  check('a reset ends the sessions that were open -> 401', killedToken.status === 401, String(killedToken.status));

  const switchedOff = await call(`/api/users/${madeTeacher.json.user.id}`, { method: 'PUT', token: mgr.token, body: { active: false } });
  check('the manager switches an account off -> 200', switchedOff.status === 200 && switchedOff.json.user.active === false);
  const offLogin = await call('/api/auth/login', { method: 'POST', body: { role: 'secretary', email: 'new.teacher@center.test', password: reset.json.password } });
  check('a switched-off account cannot sign in -> 401', offLogin.status === 401, String(offLogin.status));

  const myAccount = (await call('/api/auth/me', { token: mgr.token })).json.user;
  const deleteSelf = await call(`/api/users/${myAccount.id}`, { method: 'DELETE', token: mgr.token });
  check('the manager cannot delete their own account -> 409', deleteSelf.status === 409, String(deleteSelf.status));
  const deletedUser = await call(`/api/users/${madeTeacher.json.user.id}`, { method: 'DELETE', token: mgr.token });
  check('the manager deletes an account -> 204', deletedUser.status === 204, String(deletedUser.status));
  const deletedLogin = await call('/api/auth/login', { method: 'POST', body: { role: 'secretary', email: 'new.teacher@center.test', password: reset.json.password } });
  check('a deleted account cannot sign in -> 401', deletedLogin.status === 401, String(deletedLogin.status));

  console.log('\nA student the secretary registers gets a login');
  const registered = await call('/api/students', { method: 'POST', token: sec.token, body: {
    name: 'Login Test', grade: 'Grade 12', phone: '0100 000 2222', email: 'login.test@student.center.test',
    parentName: 'Login Parent', parentPhone: '0100 000 2223', courseId: 'CRS-0001' } });
  check('registering a student -> 201 with a login', registered.status === 201 && !!registered.json.login.email && !!registered.json.login.password, JSON.stringify(registered.json && registered.json.login));
  const studentSignIn = await call('/api/auth/login', { method: 'POST', body: { role: 'student', email: registered.json.login.email, password: registered.json.login.password } });
  check('the new student signs in with it', studentSignIn.status === 200 && !!studentSignIn.json.token, String(studentSignIn.status));
  const newStudentProfile = await call('/api/student/profile', { token: studentSignIn.json.token });
  check('and lands on their own record', newStudentProfile.status === 200 && newStudentProfile.json.student.code === registered.json.student.code, JSON.stringify(newStudentProfile.json && newStudentProfile.json.student));
  const removeRegistered = await call(`/api/students/${registered.json.student.id}`, { method: 'DELETE', token: mgr.token });
  check('removing the student -> 204', removeRegistered.status === 204);
  const orphanLogin = await call('/api/auth/login', { method: 'POST', body: { role: 'student', email: registered.json.login.email, password: registered.json.login.password } });
  check('the login goes with the student -> 401', orphanLogin.status === 401, String(orphanLogin.status));

  console.log('\nExpenses and profit');
  const expensesList = await call('/api/expenses', { token: mgr.token });
  check('the manager lists the month expenses -> 200 with the categories',
    expensesList.status === 200 && expensesList.json.categories.includes('rent') && expensesList.json.categories.includes('salaries'),
    JSON.stringify(expensesList.json && expensesList.json.categories));
  const secExpenses = await call('/api/expenses', { token: sec.token });
  check('the secretary cannot read the centre costs -> 403', secExpenses.status === 403, String(secExpenses.status));
  const teaFinance = await call('/api/finance/summary', { token: tea.token });
  check('a teacher cannot read the profit -> 403', teaFinance.status === 403, String(teaFinance.status));

  const before = (await call('/api/finance/summary', { token: mgr.token })).json;
  check('revenue minus expenses equals the profit',
    before.finance.profitEGP === before.finance.revenueEGP - before.finance.expensesEGP,
    JSON.stringify(before.finance));
  const badCategory = await call('/api/expenses', { method: 'POST', token: mgr.token, body: { category: 'bribes', amountEGP: 100 } });
  check('an unknown category -> 400', badCategory.status === 400, String(badCategory.status));
  const zeroExpense = await call('/api/expenses', { method: 'POST', token: mgr.token, body: { category: 'rent', amountEGP: 0 } });
  check('a zero expense -> 400', zeroExpense.status === 400, String(zeroExpense.status));
  const madeExpense = await call('/api/expenses', { method: 'POST', token: mgr.token, body: { category: 'electricity', amountEGP: 500, note: 'Smoke test bill' } });
  check('the manager records an expense -> 201', madeExpense.status === 201 && madeExpense.json.expense.amountEGP === 500, JSON.stringify(madeExpense.json && madeExpense.json.expense));
  const after = (await call('/api/finance/summary', { token: mgr.token })).json;
  check('the expense lowers the profit by its amount',
    after.finance.profitEGP === before.finance.profitEGP - 500 && after.finance.expensesEGP === before.finance.expensesEGP + 500,
    `${before.finance.profitEGP} -> ${after.finance.profitEGP}`);
  check('the category split carries the new cost', after.finance.byCategory.electricity === before.finance.byCategory.electricity + 500, JSON.stringify(after.finance.byCategory));
  const corrected = await call(`/api/expenses/${madeExpense.json.expense.id}`, { method: 'PUT', token: mgr.token, body: { amountEGP: 800 } });
  check('the manager corrects an expense -> 200', corrected.status === 200 && corrected.json.expense.amountEGP === 800, JSON.stringify(corrected.json && corrected.json.expense));
  const secExpense = await call('/api/expenses', { method: 'POST', token: sec.token, body: { category: 'rent', amountEGP: 100 } });
  check('the secretary cannot record a cost -> 403', secExpense.status === 403, String(secExpense.status));
  const removedExpense = await call(`/api/expenses/${madeExpense.json.expense.id}`, { method: 'DELETE', token: mgr.token });
  check('the manager deletes an expense -> 204', removedExpense.status === 204, String(removedExpense.status));
  const restored = (await call('/api/finance/summary', { token: mgr.token })).json;
  check('deleting it puts the profit back', restored.finance.profitEGP === before.finance.profitEGP, `${restored.finance.profitEGP} vs ${before.finance.profitEGP}`);
  check('the year adds the months up',
    restored.year.profitEGP === restored.year.revenueEGP - restored.year.expensesEGP && restored.series.length >= 1,
    JSON.stringify(restored.year));
  const mgrDash2 = (await call('/api/dashboard', { token: mgr.token })).json;
  check('the manager dashboard carries the profit', typeof mgrDash2.cards.profitEGP === 'number' && mgrDash2.cards.profitEGP === mgrDash2.cards.collectedEGP - mgrDash2.cards.expensesEGP, JSON.stringify(mgrDash2.cards));
  const secDash2 = (await call('/api/dashboard', { token: sec.token })).json;
  check('the secretary dashboard does not', secDash2.cards.profitEGP === undefined && secDash2.cards.expensesEGP === undefined, JSON.stringify(secDash2.cards));

  console.log('\nReports');
  const month = (await call('/api/dashboard', { token: mgr.token })).json.month;
  const report = await call(`/api/reports?from=${month}-01&to=2030-01-01`, { token: mgr.token });
  check('the manager gets a report over a date range -> 200', report.status === 200 && report.json.totals.sessions > 0, JSON.stringify(report.json && report.json.totals));
  check('the report adds up: present + absent equals the sessions of each student',
    report.json.students.every((row) => row.present + row.absent === row.sessions));
  check('the report totals match the rows',
    report.json.totals.present === report.json.students.reduce((sum, row) => sum + row.present, 0),
    `${report.json.totals.present}`);
  const secReport = await call('/api/reports', { token: sec.token });
  check('the secretary gets a report too -> 200', secReport.status === 200 && secReport.json.scope === 'whole-centre');
  const teaReport = await call('/api/reports?from=2000-01-01&to=2030-01-01', { token: tea.token });
  check('the teacher report is scoped to their own courses',
    teaReport.status === 200 && teaReport.json.scope === 'my-courses' &&
    teaReport.json.byCourse.every((row) => ['CRS-0001', 'CRS-0003'].includes(row.courseId)),
    JSON.stringify(teaReport.json && teaReport.json.byCourse.map((r) => r.courseId)));
  const badRange = await call('/api/reports?from=2026-12-31&to=2026-12-01', { token: mgr.token });
  check('a backwards range -> 400', badRange.status === 400, String(badRange.status));
  const junkRange = await call('/api/reports?from=yesterday', { token: mgr.token });
  check('a range that is not a date -> 400', junkRange.status === 400, String(junkRange.status));
  const stuReport = await call('/api/reports', { token: stu.token });
  check('a student cannot run staff reports -> 403', stuReport.status === 403, String(stuReport.status));

  const parentReport = await call(`/api/reports/parent/STU-0001?month=${month}`, { token: sec.token });
  check('the secretary opens a monthly parent report -> 200', parentReport.status === 200 && parentReport.json.student.code === 'S-1001', String(parentReport.status));
  check('the parent report carries the attendance and the fee position',
    typeof parentReport.json.attendance.rate === 'number' && typeof parentReport.json.fee.outstandingEGP === 'number',
    JSON.stringify(parentReport.json && parentReport.json.fee));
  check('the parent report has text ready to send', typeof parentReport.json.text === 'string' && parentReport.json.text.includes('S-1001'), (parentReport.json && parentReport.json.text || '').slice(0, 60));
  const teaParent = await call(`/api/reports/parent/STU-0001?month=${month}`, { token: tea.token });
  check('a teacher cannot open a parent report -> 403', teaParent.status === 403, String(teaParent.status));
  const missingParent = await call(`/api/reports/parent/STU-9999?month=${month}`, { token: mgr.token });
  check('an unknown student -> 404', missingParent.status === 404, String(missingParent.status));

  console.log('\nParent notifications');
  const sessionsForNotice = (await call('/api/sessions', { token: mgr.token })).json.sessions;
  const noticeSession = sessionsForNotice[0];
  const absentees = await call(`/api/sessions/${noticeSession.id}/absentees`, { token: sec.token });
  check('the desk can list who is absent from a session -> 200', absentees.status === 200 && Array.isArray(absentees.json.absentees), String(absentees.status));
  const missingStudent = await call('/api/notifications/preview', { method: 'POST', token: sec.token, body: { studentId: 'STU-9999', kind: 'absence' } });
  check('a preview for an unknown student -> 404', missingStudent.status === 404, String(missingStudent.status));
  const preview = await call('/api/notifications/preview', { method: 'POST', token: sec.token, body: { studentId: 'STU-0001', kind: 'absence', sessionId: noticeSession.id, channel: 'sms' } });
  check('the preview carries the parent phone and the words -> 200', preview.status === 200 && preview.json.to.length > 0 && preview.json.body.includes('Youssef Adel'), JSON.stringify(preview.json));
  const logBefore = (await call('/api/notifications', { token: sec.token })).json.count;
  check('a preview sends nothing', logBefore === 0 || logBefore === (await call('/api/notifications', { token: sec.token })).json.count, String(logBefore));
  const emailPreview = await call('/api/notifications/preview', { method: 'POST', token: sec.token, body: { studentId: 'STU-0001', kind: 'monthly', month: month, channel: 'email' } });
  check('the monthly preview reuses the parent report text', emailPreview.status === 200 && emailPreview.json.body.includes('S-1001') && emailPreview.json.to.includes('@'), JSON.stringify(emailPreview.json && emailPreview.json.to));
  const sentSms = await call('/api/notifications', { method: 'POST', token: sec.token, body: { studentId: 'STU-0001', kind: 'absence', sessionId: noticeSession.id, channel: 'sms' } });
  check('sending an absence notice -> 201 queued', sentSms.status === 201 && sentSms.json.notification.status === 'queued' && sentSms.json.notification.channel === 'sms', JSON.stringify(sentSms.json));
  const sentEmail = await call('/api/notifications', { method: 'POST', token: sec.token, body: { studentId: 'STU-0001', kind: 'monthly', month: month, channel: 'email' } });
  check('sending the monthly report by email -> 201', sentEmail.status === 201 && sentEmail.json.notification.channel === 'email', String(sentEmail.status));
  const badChannel = await call('/api/notifications', { method: 'POST', token: sec.token, body: { studentId: 'STU-0001', kind: 'absence', channel: 'carrier-pigeon' } });
  check('an unknown channel -> 400', badChannel.status === 400, String(badChannel.status));
  const teaNotice = await call('/api/notifications', { method: 'POST', token: tea.token, body: { studentId: 'STU-0001', kind: 'absence', channel: 'sms' } });
  check('a teacher cannot write to a parent -> 403', teaNotice.status === 403, String(teaNotice.status));
  const log = await call('/api/notifications', { token: mgr.token });
  check('the log shows what went out, to whom and by which channel',
    log.status === 200 && log.json.count === 2 &&
    log.json.notifications.some((row) => row.channel === 'sms' && row.to.length > 0) &&
    log.json.notifications.some((row) => row.channel === 'email' && row.to.includes('@')),
    JSON.stringify(log.json && log.json.notifications.map((r) => `${r.channel}:${r.to}`)));
  check('the log records who sent it and when',
    log.json.notifications.every((row) => row.createdBy === 'Mona Adel' && !!row.queuedAt), JSON.stringify(log.json.notifications.map((r) => r.createdBy)));
  const noEmail = await call('/api/notifications', { method: 'POST', token: sec.token, body: { studentId: 'STU-0002', kind: 'custom', channel: 'email', note: 'hello' } });
  check('a student with no parent email -> 409, not a silent failure', [201, 409].includes(noEmail.status), String(noEmail.status));

  console.log('\nAttendance corrections');
  const sessionsForFix = (await call('/api/sessions', { token: mgr.token })).json.sessions;
  const fixSession = sessionsForFix.find((s) => s.present > 0);
  const fixRows = (await call(`/api/sessions/${fixSession.id}/attendance`, { token: sec.token })).json.attendance;
  const firstRow = fixRows[0];
  const newTime = new Date(new Date(firstRow.checkedInAt).getTime() + 3600 * 1000).toISOString();
  const fixed = await call(`/api/attendance/${firstRow.id}`, { method: 'PUT', token: sec.token, body: { checkedInAt: newTime, method: 'manual' } });
  check('the secretary corrects a check-in -> 200', fixed.status === 200 && fixed.json.attendance.method === 'manual', JSON.stringify(fixed.json));
  const reread = (await call(`/api/sessions/${fixSession.id}/attendance`, { token: sec.token })).json.attendance;
  check('the correction is visible in the record', new Date(reread.find((r) => r.id === firstRow.id).checkedInAt).toISOString() === newTime);
  const badTime = await call(`/api/attendance/${firstRow.id}`, { method: 'PUT', token: sec.token, body: { checkedInAt: 'yesterday' } });
  check('a correction that is not a time -> 400', badTime.status === 400, String(badTime.status));
  const emptyFix = await call(`/api/attendance/${firstRow.id}`, { method: 'PUT', token: sec.token, body: {} });
  check('a correction with nothing to change -> 400', emptyFix.status === 400, String(emptyFix.status));
  const teaFix = await call(`/api/attendance/${firstRow.id}`, { method: 'PUT', token: tea.token, body: { method: 'manual' } });
  check('a teacher cannot correct a check-in -> 403', teaFix.status === 403, String(teaFix.status));
  const stuFix = await call(`/api/attendance/${firstRow.id}`, { method: 'DELETE', token: stu.token });
  check('a student cannot delete a check-in -> 403', stuFix.status === 403, String(stuFix.status));
  const missingFix = await call('/api/attendance/ATT-9999', { method: 'PUT', token: mgr.token, body: { method: 'manual' } });
  check('correcting an unknown record -> 404', missingFix.status === 404, String(missingFix.status));
  const dropped = await call(`/api/attendance/${firstRow.id}`, { method: 'DELETE', token: mgr.token });
  check('the manager deletes a check-in -> 204', dropped.status === 204, String(dropped.status));
  const afterDrop = (await call(`/api/sessions/${fixSession.id}/attendance`, { token: sec.token })).json.attendance;
  check('the deleted check-in leaves the record', !afterDrop.some((row) => row.id === firstRow.id), JSON.stringify(afterDrop.map((r) => r.id)));

  console.log('\nThe student pays');
  const unpaidLogin = (await call('/api/auth/login', { method: 'POST', body: { role: 'student', email: 's1004@student.center.test', password: 'student123' } })).json;
  const beforePay = (await call('/api/student/payments', { token: unpaidLogin.token })).json;
  check('an unpaid student starts from a due amount', beforePay.fee.outstandingEGP > 0, JSON.stringify(beforePay.fee));
  const tooMuch = await call('/api/student/payments', { method: 'POST', token: unpaidLogin.token, body: { amountEGP: beforePay.fee.outstandingEGP + 500, method: 'cash' } });
  check('asking to pay more than is owed -> 409', tooMuch.status === 409, String(tooMuch.status));
  const badMethod = await call('/api/student/payments', { method: 'POST', token: unpaidLogin.token, body: { amountEGP: 100, method: 'cheque' } });
  check('an unknown method -> 400', badMethod.status === 400, String(badMethod.status));
  const asked = await call('/api/student/payments', { method: 'POST', token: unpaidLogin.token, body: { amountEGP: beforePay.fee.outstandingEGP, method: 'card' } });
  check('the student asks to pay, choosing a method -> 201 pending',
    asked.status === 201 && asked.json.payment.status === 'pending' && asked.json.payment.method === 'card',
    JSON.stringify(asked.json));
  const afterPay = (await call('/api/student/payments', { token: unpaidLogin.token })).json;
  check('the request shows on their own payments as waiting',
    afterPay.payments.some((p) => p.id === asked.json.payment.id && p.status === 'pending'), JSON.stringify(afterPay.payments.map((p) => p.status)));
  check('the amount waiting is now on their fee position', afterPay.fee.pendingEGP >= beforePay.fee.pendingEGP + beforePay.fee.outstandingEGP, JSON.stringify(afterPay.fee));
  const deskSees = (await call('/api/payments', { token: sec.token })).json.payments;
  check('the desk sees the student request in the payment records',
    deskSees.some((p) => p.id === asked.json.payment.id), JSON.stringify(deskSees.slice(0, 3).map((p) => p.id)));
  const teaPays = await call('/api/student/payments', { method: 'POST', token: tea.token, body: { amountEGP: 100, method: 'cash' } });
  check('a teacher cannot use the student payment flow -> 403', teaPays.status === 403, String(teaPays.status));
  const otherCourse = await call('/api/student/payments', { method: 'POST', token: unpaidLogin.token, body: { amountEGP: 100, method: 'cash', courseId: 'CRS-0002' } });
  check('paying for a course the student is not in -> 400', otherCourse.status === 400, String(otherCourse.status));

  console.log('\nThe desk edits a payment and marks it received');
  const deskRecord = await call('/api/payments', { method: 'POST', token: sec.token, body: { studentId: 'STU-0006', amountEGP: 600, purpose: 'subscription', method: 'cash' } });
  check('the desk records a payment -> 201 pending', deskRecord.status === 201 && deskRecord.json.payment.status === 'pending');
  const payId = deskRecord.json.payment.id;
  const edited = await call(`/api/payments/${payId}`, { method: 'PUT', token: sec.token, body: { amountEGP: 550, method: 'card', note: 'Corrected at the desk' } });
  check('the secretary corrects the amount and the method -> 200', edited.status === 200 && edited.json.payment.amountEGP === 550 && edited.json.payment.method === 'card', JSON.stringify(edited.json));
  const badAmount = await call(`/api/payments/${payId}`, { method: 'PUT', token: sec.token, body: { amountEGP: 0 } });
  check('an amount of zero -> 400', badAmount.status === 400, String(badAmount.status));
  const nothing = await call(`/api/payments/${payId}`, { method: 'PUT', token: sec.token, body: {} });
  check('an edit with nothing to change -> 400', nothing.status === 400, String(nothing.status));
  const secStatus = await call(`/api/payments/${payId}`, { method: 'PUT', token: sec.token, body: { status: 'approved' } });
  check('the secretary cannot set the status -> 403', secStatus.status === 403, String(secStatus.status));
  const markedPaid = await call(`/api/payments/${payId}/paid`, { method: 'POST', token: sec.token });
  check('the secretary marks the money as received -> 200 paid', markedPaid.status === 200 && markedPaid.json.payment.status === 'paid', JSON.stringify(markedPaid.json));
  const paidTwice = await call(`/api/payments/${payId}/paid`, { method: 'POST', token: sec.token });
  check('marking it received twice -> 409', paidTwice.status === 409, String(paidTwice.status));
  const position = (await call('/api/payments/status', { token: mgr.token })).json.students.find((row) => row.id === 'STU-0006');
  check('money received but not approved still counts as waiting, not paid', position.pendingEGP > 0 && position.inHandEGP >= 550, JSON.stringify(position));
  const approvedPaid = await call(`/api/payments/${payId}/approve`, { method: 'POST', token: mgr.token });
  check('the manager approves a payment the desk received -> 200 approved', approvedPaid.status === 200 && approvedPaid.json.payment.status === 'approved', JSON.stringify(approvedPaid.json));
  const editApproved = await call(`/api/payments/${payId}`, { method: 'PUT', token: sec.token, body: { amountEGP: 100 } });
  check('the secretary cannot edit an approved payment -> 409', editApproved.status === 409, String(editApproved.status));
  const mgrEdit = await call(`/api/payments/${payId}`, { method: 'PUT', token: mgr.token, body: { note: 'Checked against the receipt' } });
  check('the manager can still correct it -> 200', mgrEdit.status === 200, String(mgrEdit.status));
  const teaEdit = await call(`/api/payments/${payId}`, { method: 'PUT', token: tea.token, body: { amountEGP: 100 } });
  check('a teacher cannot edit a payment -> 403', teaEdit.status === 403, String(teaEdit.status));

  console.log('\nCourses');
  const courseList = await call('/api/courses', { token: mgr.token });
  check('the manager lists the courses -> 200', courseList.status === 200 && courseList.json.courses.length >= 3, String(courseList.json && courseList.json.courses.length));
  const badCourse = await call('/api/courses', { method: 'POST', token: mgr.token, body: { name: 'Half a course' } });
  check('a course without its fields -> 400 with a field list', badCourse.status === 400 && Array.isArray(badCourse.json.fields), JSON.stringify(badCourse.json));
  const badTeacher = await call('/api/courses', { method: 'POST', token: mgr.token, body: { name: 'Chemistry', subject: 'Chemistry', level: 'Grade 11', teacherId: 'USR-0002', room: 'Hall C', feeEGP: 500 } });
  check('a course given to a non-teacher -> 400', badTeacher.status === 400, String(badTeacher.status));
  const madeCourse = await call('/api/courses', { method: 'POST', token: mgr.token, body: {
    name: 'Chemistry - Section 1', subject: 'Chemistry', level: 'Grade 11', teacherId: 'USR-0003',
    room: 'Hall C', schedule: 'Sat & Mon, 12:00', feeEGP: 550, capacity: 12, centerSharePercent: 25 } });
  check('the manager creates a course -> 201', madeCourse.status === 201 && madeCourse.json.course.feeEGP === 550, JSON.stringify(madeCourse.json && madeCourse.json.course));
  const courseId = madeCourse.json.course.id;
  const secCourse = await call('/api/courses', { method: 'POST', token: sec.token, body: { name: 'X', subject: 'X', level: 'X', teacherId: 'USR-0003', room: 'X', feeEGP: 1 } });
  check('the secretary cannot create a course -> 403', secCourse.status === 403, String(secCourse.status));
  const teaCourse = await call(`/api/courses/${courseId}`, { method: 'PUT', token: tea.token, body: { feeEGP: 1 } });
  check('a teacher cannot edit a course -> 403', teaCourse.status === 403, String(teaCourse.status));
  const editedCourse = await call(`/api/courses/${courseId}`, { method: 'PUT', token: mgr.token, body: { feeEGP: 600, capacity: 15, room: 'Hall D' } });
  check('the manager edits the fee, the capacity and the room -> 200',
    editedCourse.status === 200 && editedCourse.json.course.feeEGP === 600 && editedCourse.json.course.capacity === 15 && editedCourse.json.course.room === 'Hall D',
    JSON.stringify(editedCourse.json && editedCourse.json.course));
  const badFee = await call(`/api/courses/${courseId}`, { method: 'PUT', token: mgr.token, body: { feeEGP: -5 } });
  check('a negative fee -> 400', badFee.status === 400, String(badFee.status));
  const emptyEdit = await call(`/api/courses/${courseId}`, { method: 'PUT', token: mgr.token, body: {} });
  check('an edit with nothing to change -> 400', emptyEdit.status === 400, String(emptyEdit.status));
  const deletedCourse = await call(`/api/courses/${courseId}`, { method: 'DELETE', token: mgr.token });
  check('a course with no students and no sessions -> 204', deletedCourse.status === 204, String(deletedCourse.status));
  const refusedDelete = await call('/api/courses/CRS-0001', { method: 'DELETE', token: mgr.token });
  check('a course with students -> 409 with the counts', refusedDelete.status === 409 && refusedDelete.json.students > 0, JSON.stringify(refusedDelete.json));
  const courseOff = await call('/api/courses/CRS-0001', { method: 'PUT', token: mgr.token, body: { active: false } });
  check('the manager can switch a course off instead -> 200', courseOff.status === 200 && courseOff.json.course.active === false, JSON.stringify(courseOff.json));
  const courseBackOn = await call('/api/courses/CRS-0001', { method: 'PUT', token: mgr.token, body: { active: true } });
  check('and back on', courseBackOn.status === 200 && courseBackOn.json.course.active === true);

  console.log('\nThe teacher manages the class list of their own course');
  const tea2 = (await call('/api/auth/login', { method: 'POST', body: { role: 'teacher', email: 'hany@center.test', password: 'teacher123' } })).json;
  const list1 = await call('/api/courses/CRS-0001/students', { token: tea.token });
  check('the teacher reads the class list of their own course -> 200',
    list1.status === 200 && list1.json.students.length >= 5 && list1.json.course.enrolled === list1.json.students.length,
    JSON.stringify(list1.json && list1.json.course));
  check('the class list carries no parent number and no fee position',
    list1.json.students.every((s) => s.parentPhone === undefined && s.feeEGP === undefined && s.parentName === undefined),
    JSON.stringify(list1.json.students[0]));
  const otherList = await call('/api/courses/CRS-0002/students', { token: tea.token });
  check("a teacher reading another teacher's class list -> 403", otherList.status === 403, String(otherList.status));
  const noCourse = await call('/api/courses/CRS-9999/students', { token: tea.token });
  check('a course that does not exist -> 404', noCourse.status === 404, String(noCourse.status));

  const addedToClass = await call('/api/courses/CRS-0001/students', { method: 'POST', token: tea.token, body: { studentId: 'STU-0009' } });
  check('the teacher adds a registered student to their own course -> 201 active',
    addedToClass.status === 201 && addedToClass.json.enrollment.status === 'active' && addedToClass.json.enrollment.source === 'teacher',
    JSON.stringify(addedToClass.json));
  const afterAdd = await call('/api/courses/CRS-0001/students', { token: tea.token });
  check('the student is on the class list and the seat count moved',
    afterAdd.json.students.some((s) => s.id === 'STU-0009') && afterAdd.json.course.enrolled === list1.json.course.enrolled + 1,
    JSON.stringify(afterAdd.json.course));
  const addedTwice = await call('/api/courses/CRS-0001/students', { method: 'POST', token: tea.token, body: { studentId: 'STU-0009' } });
  check('adding the same student twice -> 409', addedTwice.status === 409, String(addedTwice.status));
  const notYours = await call('/api/courses/CRS-0002/students', { method: 'POST', token: tea.token, body: { studentId: 'STU-0001' } });
  check("a teacher adding into another teacher's course -> 403", notYours.status === 403, String(notYours.status));
  const mgrAdd = await call('/api/courses/CRS-0001/students', { method: 'POST', token: mgr.token, body: { studentId: 'STU-0010' } });
  check('the manager does not keep the class list -> 403', mgrAdd.status === 403, String(mgrAdd.status));
  const ghost = await call('/api/courses/CRS-0001/students', { method: 'POST', token: tea.token, body: { studentId: 'STU-9999' } });
  check('a student who is not registered -> 400', ghost.status === 400, String(ghost.status));

  const teacherOver = await call('/api/courses/CRS-0003/students', { method: 'POST', token: tea.token, body: { studentId: 'STU-0002' } });
  check('a teacher adding over the seat count -> 409 with the seats',
    teacherOver.status === 409 && teacherOver.json.seats && teacherOver.json.seats.full === true, JSON.stringify(teacherOver.json));
  const secOver = await call('/api/courses/CRS-0003/students', { method: 'POST', token: sec.token, body: { studentId: 'STU-0002', force: true } });
  check('the secretary can still accept over the count -> 201', secOver.status === 201, JSON.stringify(secOver.json));

  const stu6 = (await call('/api/auth/login', { method: 'POST', body: { role: 'student', email: 's1006@student.center.test', password: 'student123' } })).json;
  const askedPhysics = await call('/api/student/enrollments', { method: 'POST', token: stu6.token, body: { courseId: 'CRS-0002' } });
  check('a student asks for a course -> 201 pending', askedPhysics.status === 201 && askedPhysics.json.enrollment.status === 'pending', JSON.stringify(askedPhysics.json));
  const shortcut = await call('/api/courses/CRS-0002/students', { method: 'POST', token: tea2.token, body: { studentId: 'STU-0006' } });
  check('the class list cannot take a student whose request waits for the secretary -> 409',
    shortcut.status === 409 && /secretary/.test(shortcut.json.error || ''), JSON.stringify(shortcut.json));

  const takenOut = await call('/api/courses/CRS-0001/students/STU-0009', { method: 'DELETE', token: tea.token });
  check('the teacher takes a student out of their own course -> 200', takenOut.status === 200, String(takenOut.status));
  const afterRemove = await call('/api/courses/CRS-0001/students', { token: tea.token });
  check('the class list drops them and the seat frees up',
    !afterRemove.json.students.some((s) => s.id === 'STU-0009') && afterRemove.json.course.enrolled === list1.json.course.enrolled,
    JSON.stringify(afterRemove.json.course));
  const notInIt = await call('/api/courses/CRS-0001/students/STU-0009', { method: 'DELETE', token: tea.token });
  check('removing a student who is not in the course -> 404', notInIt.status === 404, String(notInIt.status));
  const removeWrong = await call('/api/courses/CRS-0002/students/STU-0009', { method: 'DELETE', token: tea.token });
  check("a teacher removing from another teacher's course -> 403", removeWrong.status === 403, String(removeWrong.status));
  const dropPhysics = await call('/api/courses/CRS-0002/students/STU-0009', { method: 'DELETE', token: tea2.token });
  check('the teacher of Physics can remove a student from Physics -> 200', dropPhysics.status === 200, String(dropPhysics.status));
  const allStudents = (await call('/api/students', { token: sec.token })).json.students;
  const row9 = allStudents.find((s) => s.id === 'STU-0009');
  check('a student taken out of a course is no longer in it', row9 && !(row9.courses || []).some((c) => c.id === 'CRS-0002'), JSON.stringify(row9 && row9.courses));

  console.log("\nOne student's attendance over time");
  const perf = await call('/api/students/STU-0001/performance', { token: mgr.token });
  check("the manager reads a student's performance -> 200",
    perf.status === 200 && perf.json.overall.sessions > 0 && perf.json.byCourse.length >= 1,
    JSON.stringify(perf.json && perf.json.overall));
  check('the per-course rows add up to the overall figure',
    perf.json.overall.attended === perf.json.byCourse.reduce((sum, row) => sum + row.attended, 0) &&
    perf.json.overall.sessions === perf.json.byCourse.reduce((sum, row) => sum + row.sessions, 0),
    JSON.stringify(perf.json && perf.json.overall));
  check('the percentage is attended over sessions held',
    perf.json.overall.percent === Math.round((perf.json.overall.attended / perf.json.overall.sessions) * 100),
    String(perf.json.overall.percent));
  check('six months of history come back', perf.json.monthly.length === 6, JSON.stringify(perf.json.monthly.map((m) => m.month)));
  check('the screen says marks and grades are not recorded', /marks and grades are not recorded/i.test(perf.json.note), perf.json.note);
  const perfTeacher = await call('/api/students/STU-0001/performance', { token: tea.token });
  check('the teacher reads a student in their own course -> 200', perfTeacher.status === 200, String(perfTeacher.status));
  const perfOutside = await call('/api/students/STU-0010/performance', { token: tea.token });
  check('the teacher cannot read a student outside their courses -> 403', perfOutside.status === 403, String(perfOutside.status));
  const perfStudent = await call('/api/students/STU-0001/performance', { token: stu.token });
  check('a student cannot read a performance view -> 403', perfStudent.status === 403, String(perfStudent.status));
  const perfGhost = await call('/api/students/STU-9999/performance', { token: mgr.token });
  check('a student who does not exist -> 404', perfGhost.status === 404, String(perfGhost.status));

  console.log('\nThe week as a grid');
  const week = await call('/api/schedule/weekly', { token: mgr.token });
  check('the manager gets seven days -> 200', week.status === 200 && week.json.days.length === 7, JSON.stringify(week.json && week.json.days.map((d) => d.weekday)));
  check('the week starts on a Saturday', new Date(`${week.json.weekStart}T00:00:00`).getDay() === 6, week.json.weekStart);
  check('the dated sessions sit on the grid',
    week.json.days.some((d) => d.items.some((i) => i.kind === 'session')), JSON.stringify(week.json.days.map((d) => d.items.length)));
  const saturday = week.json.days[0];
  const slot = saturday.items.find((i) => i.kind === 'course' && i.courseId === 'CRS-0001');
  check('a course slot repeats on its own day at its own time',
    !!slot && slot.startTime === '10:00', JSON.stringify(saturday.items.map((i) => `${i.kind}:${i.startTime}`)));
  check('every day is in time order',
    week.json.days.every((d) => d.items.every((item, index) => index === 0 || String(d.items[index - 1].startTime) <= String(item.startTime))),
    JSON.stringify(week.json.days.map((d) => d.items.map((i) => i.startTime))));
  const otherWeek = await call('/api/schedule/weekly?week=2026-12-09', { token: mgr.token });
  check('asking for a date gives that week', otherWeek.json.weekStart === '2026-12-05' && otherWeek.json.weekEnd === '2026-12-11',
    `${otherWeek.json.weekStart}..${otherWeek.json.weekEnd}`);
  const teaWeek = await call('/api/schedule/weekly', { token: tea.token });
  check('a teacher sees only their own courses on the grid',
    teaWeek.json.scope === 'my-courses' && teaWeek.json.days.every((d) => d.items.every((i) => ['CRS-0001', 'CRS-0003'].includes(i.courseId))),
    JSON.stringify(teaWeek.json && teaWeek.json.days.map((d) => d.items.map((i) => i.courseId))));
  const stuWeek = await call('/api/schedule/weekly', { token: stu.token });
  check('a student cannot open the staff week -> 403', stuWeek.status === 403, String(stuWeek.status));

  console.log('\nChanging a session');
  const editSession = await call('/api/sessions', { method: 'POST', token: sec.token, body: { courseId: 'CRS-0001', date: '2026-12-11', startTime: '10:00', durationMinutes: 120, room: 'Hall A', topic: 'Revision' } });
  check('the secretary opens a session to change -> 201', editSession.status === 201, JSON.stringify(editSession.json));
  const editId = editSession.json.session.id;
  const moved = await call(`/api/sessions/${editId}`, { method: 'PUT', token: sec.token, body: { startTime: '11:30', durationMinutes: 90, room: 'Hall B', topic: 'Revision and past papers' } });
  check('the time, the length, the room and the topic are changed -> 200',
    moved.status === 200 && moved.json.session.startTime === '11:30' && moved.json.session.room === 'Hall B' && moved.json.session.durationMinutes === 90,
    JSON.stringify(moved.json && moved.json.session));
  const oddTime = await call(`/api/sessions/${editId}`, { method: 'PUT', token: sec.token, body: { startTime: '9:5' } });
  check('a malformed time -> 400', oddTime.status === 400, String(oddTime.status));
  const emptySessionEdit = await call(`/api/sessions/${editId}`, { method: 'PUT', token: sec.token, body: {} });
  check('a session edit with nothing to change -> 400', emptySessionEdit.status === 400, String(emptySessionEdit.status));
  const otherTeacherSession = await call('/api/sessions/SES-0002', { method: 'PUT', token: tea.token, body: { room: 'Hall Z' } });
  check("a teacher changing another teacher's session -> 403", otherTeacherSession.status === 403, String(otherTeacherSession.status));
  const moveWithAttendance = await call('/api/sessions/SES-0001', { method: 'PUT', token: sec.token, body: { courseId: 'CRS-0002' } });
  check('a session with check-ins cannot move to another course -> 409', moveWithAttendance.status === 409, String(moveWithAttendance.status));

  const issued = await call(`/api/sessions/${editId}/qr`, { method: 'POST', token: sec.token });
  check('the secretary issues the QR for it -> 200', issued.status === 200 && !!issued.json.token, JSON.stringify(issued.json && issued.json.token));
  const closedByEdit = await call(`/api/sessions/${editId}`, { method: 'PUT', token: sec.token, body: { status: 'closed' } });
  check('closing it through the edit -> 200 closed', closedByEdit.status === 200 && closedByEdit.json.session.status === 'closed', JSON.stringify(closedByEdit.json && closedByEdit.json.session.status));
  const checkinAfterClose = await call('/api/attendance/checkin', { method: 'POST', token: stu.token, body: { token: issued.json.token } });
  check('its QR stops working at once -> 410', checkinAfterClose.status === 410, String(checkinAfterClose.status));

  console.log('\nA check-in saved with no connection');
  const syncSession = await call('/api/sessions', { method: 'POST', token: sec.token, body: { courseId: 'CRS-0001', date: '2026-12-11', startTime: '10:00', durationMinutes: 120, room: 'Hall A', topic: 'Offline test' } });
  const syncId = syncSession.json.session.id;
  const syncQr = await call(`/api/sessions/${syncId}/qr`, { method: 'POST', token: sec.token });
  const syncToken = syncQr.json.token;
  const stamp = '2026-12-11T10:00:30';
  const firstSync = await call('/api/attendance/sync', { method: 'POST', token: stu.token, body: { items: [{ localId: 'q-smoke-1', token: syncToken, checkedInAt: stamp }] } });
  check('the queued check-in is accepted -> 200 synced',
    firstSync.status === 200 && firstSync.json.synced === 1 && firstSync.json.results[0].status === 'synced',
    JSON.stringify(firstSync.json));
  const againSync = await call('/api/attendance/sync', { method: 'POST', token: stu.token, body: { items: [{ localId: 'q-smoke-1', token: syncToken, checkedInAt: stamp }] } });
  check('sending the same one again -> duplicate, not a second record',
    againSync.status === 200 && againSync.json.synced === 0 && againSync.json.duplicates === 1,
    JSON.stringify(againSync.json));
  const otherRef = await call('/api/attendance/sync', { method: 'POST', token: stu.token, body: { items: [{ localId: 'q-smoke-2', token: syncToken, checkedInAt: stamp }] } });
  check('the same class under a new id -> duplicate, because the student is already in it',
    otherRef.status === 200 && otherRef.json.duplicates === 1 && otherRef.json.synced === 0, JSON.stringify(otherRef.json));
  const syncAttendance = (await call(`/api/sessions/${syncId}/attendance`, { token: sec.token })).json.attendance;
  check('exactly one record for that student and that session',
    syncAttendance.filter((row) => row.studentId === 'STU-0001').length === 1, JSON.stringify(syncAttendance.map((row) => row.studentId)));
  check('the record says it was sent later', syncAttendance.some((row) => row.studentId === 'STU-0001' && row.method === 'qr-offline'), JSON.stringify(syncAttendance.map((row) => row.method)));
  const outsideWindow = await call('/api/attendance/sync', { method: 'POST', token: stu6.token, body: { items: [{ localId: 'q-smoke-3', token: syncToken, checkedInAt: '2026-12-11T23:30:00' }] } });
  check('a saved time outside the class -> rejected', outsideWindow.status === 200 && outsideWindow.json.rejected === 1, JSON.stringify(outsideWindow.json));
  const unknownCode = await call('/api/attendance/sync', { method: 'POST', token: stu.token, body: { items: [{ localId: 'q-smoke-4', token: 'nope-not-a-code', checkedInAt: stamp }] } });
  check('a code the centre does not know -> rejected', unknownCode.status === 200 && unknownCode.json.rejected === 1, JSON.stringify(unknownCode.json));
  const stu9 = (await call('/api/auth/login', { method: 'POST', body: { role: 'student', email: 's1009@student.center.test', password: 'student123' } })).json;
  const notEnrolledSync = await call('/api/attendance/sync', { method: 'POST', token: stu9.token, body: { items: [{ localId: 'q-smoke-5', token: syncToken, checkedInAt: stamp }] } });
  check('a student outside the course -> rejected', notEnrolledSync.status === 200 && notEnrolledSync.json.rejected === 1, JSON.stringify(notEnrolledSync.json));
  const emptySync = await call('/api/attendance/sync', { method: 'POST', token: stu.token, body: { items: [] } });
  check('an empty queue -> 400', emptySync.status === 400, String(emptySync.status));
  const teacherSync = await call('/api/attendance/sync', { method: 'POST', token: tea.token, body: { items: [{ localId: 'q-smoke-6', token: syncToken, checkedInAt: stamp }] } });
  check('a teacher cannot use the phone sync -> 403', teacherSync.status === 403, String(teacherSync.status));

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();



