'use strict';
/*
 * Seed data. Written once, the first time the server starts, so that the demo
 * opens on a centre that already has students, sessions and payments instead of
 * an empty screen.
 */

const { hashPassword } = require('./auth');

function pad(n) {
  return String(n).padStart(2, '0');
}

function isoDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function addDays(date, days) {
  const copy = new Date(date.getTime());
  copy.setDate(copy.getDate() + days);
  return copy;
}

function at(date, hours, minutes) {
  const copy = new Date(date.getTime());
  copy.setHours(hours, minutes, 0, 0);
  return copy.toISOString();
}

function randomToken() {
  return require('crypto').randomBytes(12).toString('hex');
}

function build() {
  const today = new Date();
  const todayStr = isoDate(today);
  const yesterdayStr = isoDate(addDays(today, -1));
  const month = todayStr.slice(0, 7);

  const users = [
    { id: 'USR-0001', name: 'Nadia Fahmy', email: 'manager@center.test', role: 'manager', passwordHash: hashPassword('manager123'), active: true, createdAt: at(addDays(today, -120), 9, 0) },
    { id: 'USR-0002', name: 'Mona Adel', email: 'secretary@center.test', role: 'secretary', passwordHash: hashPassword('secretary123'), active: true, createdAt: at(addDays(today, -120), 9, 5) },
    { id: 'USR-0003', name: 'Tarek Salem', email: 'teacher@center.test', role: 'teacher', passwordHash: hashPassword('teacher123'), active: true, createdAt: at(addDays(today, -120), 9, 10) },
    { id: 'USR-0004', name: 'Hany Ibrahim', email: 'hany@center.test', role: 'teacher', passwordHash: hashPassword('teacher123'), active: true, createdAt: at(addDays(today, -90), 11, 0) },
  ];

  // centerSharePercent is the part of every lesson the centre keeps; the
  // teacher keeps the rest. It is what the manager's expenses section is built
  // on: the teacher pays that share to the centre every month. capacity is how
  // many students the room takes: it is the number the secretary checks before
  // she accepts a student into a course.
  const courses = [
    { id: 'CRS-0001', name: 'Mathematics - Section 3', subject: 'Mathematics', level: 'Grade 12', feeEGP: 600, teacherId: 'USR-0003', room: 'Hall A', schedule: 'Sat & Tue, 10:00', centerSharePercent: 30, capacity: 18, active: true },
    { id: 'CRS-0002', name: 'Physics - Section 1', subject: 'Physics', level: 'Grade 12', feeEGP: 700, teacherId: 'USR-0004', room: 'Hall B', schedule: 'Sun & Wed, 14:00', centerSharePercent: 30, capacity: 16, active: true },
    { id: 'CRS-0003', name: 'English - Section 2', subject: 'English', level: 'Grade 11', feeEGP: 450, teacherId: 'USR-0003', room: 'Room 12', schedule: 'Mon & Thu, 16:00', centerSharePercent: 25, capacity: 3, active: true },
  ];

  const studentSeeds = [
    ['Youssef Adel', 'Grade 12', '0100 111 2201', 'CRS-0001', 'Adel Mostafa', '0100 111 9901'],
    ['Mariam Hassan', 'Grade 12', '0100 111 2202', 'CRS-0001', 'Hassan Fouad', '0100 111 9902'],
    ['Omar Khaled', 'Grade 12', '0100 111 2203', 'CRS-0001', 'Khaled Sami', '0100 111 9903'],
    ['Salma Fathy', 'Grade 12', '0100 111 2204', 'CRS-0001', 'Fathy Ramzy', '0100 111 9904'],
    ['Ahmed Nabil', 'Grade 12', '0100 111 2205', 'CRS-0001', 'Nabil Rashad', '0100 111 9905'],
    ['Nour Ibrahim', 'Grade 12', '0100 111 2206', 'CRS-0001', 'Ibrahim Zaki', '0100 111 9906'],
    ['Karim Mostafa', 'Grade 12', '0100 111 2207', 'CRS-0001', 'Mostafa Amin', '0100 111 9907'],
    ['Hana Samir', 'Grade 12', '0100 111 2208', 'CRS-0001', 'Samir Naguib', '0100 111 9908'],
    ['Ziad Ehab', 'Grade 12', '0100 111 2209', 'CRS-0002', 'Ehab Lotfy', '0100 111 9909'],
    ['Aya Mahmoud', 'Grade 12', '0100 111 2210', 'CRS-0002', 'Mahmoud Sobhy', '0100 111 9910'],
    ['Mohamed Sherif', 'Grade 12', '0100 111 2211', 'CRS-0002', 'Sherif Kamal', '0100 111 9911'],
    ['Farida Osman', 'Grade 11', '0100 111 2212', 'CRS-0003', 'Osman Talaat', '0100 111 9912'],
    ['Ali Gamal', 'Grade 11', '0100 111 2213', 'CRS-0003', 'Gamal Heshmat', '0100 111 9913'],
    ['Rana Tamer', 'Grade 11', '0100 111 2214', 'CRS-0003', 'Tamer Wagih', '0100 111 9914'],
  ];

  const students = studentSeeds.map((row, index) => {
    const [name, grade, phone, courseId, parentName, parentPhone] = row;
    const local = name.toLowerCase().replace(/[^a-z]+/g, '.');
    return {
      id: `STU-${String(index + 1).padStart(4, '0')}`,
      code: `S-${1001 + index}`,
      name,
      grade,
      phone,
      email: `${local}@student.center.test`,
      parentName,
      parentPhone,
      parentEmail: `${local}.parent@center.test`,
      courseId,
      enrolledAt: at(addDays(today, -60 + index), 10, 0),
      active: true,
    };
  });

  // One login per student, so the student role is a real account and not a
  // mock-up: the address is built from the student code (S-1001 -> s1001) and
  // every demo student shares one password.
  students.forEach((student, index) => {
    users.push({
      id: `USR-${String(users.length + 1).padStart(4, '0')}`,
      name: student.name,
      email: `${student.code.replace('-', '').toLowerCase()}@student.center.test`,
      role: 'student',
      studentId: student.id,
      passwordHash: hashPassword('student123'),
      active: true,
      createdAt: at(addDays(today, -60 + index), 10, 5),
    });
  });

  // Enrolments: one row per student per course. A student can be in more than
  // one course, and a course they asked to join stays 'pending' until the
  // secretary accepts them into it. Room 12 is seeded full (3 of 3 seats) so the
  // seat check is visible on the demo data.
  const enrollments = students.map((student, index) => ({
    id: `ENR-${String(index + 1).padStart(4, '0')}`,
    studentId: student.id,
    courseId: student.courseId,
    status: 'active',
    requestedAt: student.enrolledAt,
    activatedAt: student.enrolledAt,
    activatedBy: 'USR-0002',
  }));

  // The three students who have not paid this month: their attendance rows are
  // flagged, which is the rule the requirements document asks to settle.
  const unpaidStudentIds = new Set([students[3].id, students[7].id, students[12].id]);

  // Payments for the current month: most students paid, three did not,
  // two are waiting for the manager's approval.
  const payments = [];
  let paymentSeq = 1;
  const paymentFor = (student, status, amount, day, recordedBy, purpose = 'subscription') => {
    const course = courses.find((c) => c.id === student.courseId);
    const paidAt = at(new Date(today.getFullYear(), today.getMonth(), day, 11, 0, 0), 11, 0);
    const row = {
      id: `PAY-${String(paymentSeq++).padStart(4, '0')}`,
      studentId: student.id,
      courseId: student.courseId,
      amountEGP: amount,
      purpose,
      method: 'cash',
      status,
      month,
      paidAt,
      recordedBy,
      note: '',
      createdAt: paidAt,
    };
    if (status === 'approved') {
      row.approvedBy = 'USR-0001';
      row.approvedAt = paidAt;
    }
    payments.push(row);
  };

  students.forEach((student, index) => {
    const course = courses.find((c) => c.id === student.courseId);
    if (index === 3) return; // unpaid
    if (index === 7) return; // unpaid
    if (index === 12) return; // unpaid
    if (index === 4) { paymentFor(student, 'approved', Math.round(course.feeEGP / 2), 3, 'USR-0002'); return; } // partial
    if (index === 9) { paymentFor(student, 'pending', course.feeEGP, 5, 'USR-0002'); return; }
    if (index === 10) { paymentFor(student, 'pending', course.feeEGP, 6, 'USR-0002'); return; }
    paymentFor(student, 'approved', course.feeEGP, 2 + (index % 4), 'USR-0002');
  });

  // Last month, fully collected, so the dashboard has a comparison point.
  const lastMonthDate = new Date(today.getFullYear(), today.getMonth() - 1, 15);
  const lastMonth = isoDate(lastMonthDate).slice(0, 7);
  students.forEach((student, index) => {
    const course = courses.find((c) => c.id === student.courseId);
    payments.push({
      id: `PAY-${String(paymentSeq++).padStart(4, '0')}`,
      studentId: student.id,
      courseId: student.courseId,
      amountEGP: course.feeEGP,
      purpose: 'subscription',
      method: index % 3 === 0 ? 'card' : 'cash',
      status: 'approved',
      month: lastMonth,
      paidAt: at(lastMonthDate, 12, 0),
      recordedBy: 'USR-0002',
      approvedBy: 'USR-0001',
      approvedAt: at(lastMonthDate, 12, 0),
      note: '',
      createdAt: at(lastMonthDate, 12, 0),
    });
  });

  // Money the teachers paid the centre: the manager's expenses section.
  const centerPayments = [
    {
      id: 'CPY-0001',
      teacherId: 'USR-0003',
      courseId: 'CRS-0001',
      month: lastMonth,
      amountEGP: 1080,
      method: 'cash',
      paidAt: at(lastMonthDate, 13, 0),
      recordedBy: 'USR-0001',
      note: 'Centre share for last month',
    },
    {
      id: 'CPY-0002',
      teacherId: 'USR-0004',
      courseId: 'CRS-0002',
      month: lastMonth,
      amountEGP: 630,
      method: 'transfer',
      paidAt: at(lastMonthDate, 14, 0),
      recordedBy: 'USR-0001',
      note: 'Centre share for last month',
    },
    {
      id: 'CPY-0003',
      teacherId: 'USR-0003',
      courseId: 'CRS-0001',
      month,
      amountEGP: 500,
      method: 'cash',
      paidAt: at(today, 12, 30),
      recordedBy: 'USR-0001',
      note: 'Part of this month\'s centre share',
    },
  ];

  const sessions = [
    {
      id: 'SES-0001',
      courseId: 'CRS-0001',
      date: todayStr,
      startTime: '10:00',
      durationMinutes: 120,
      room: 'Hall A',
      topic: 'Integration by substitution',
      status: 'open',
      createdBy: 'USR-0003',
      createdAt: at(today, 9, 40),
      qrToken: randomToken(),
      qrIssuedAt: at(today, 9, 55),
      qrExpiresAt: at(today, 12, 0),
    },
    {
      id: 'SES-0002',
      courseId: 'CRS-0002',
      date: todayStr,
      startTime: '14:00',
      durationMinutes: 120,
      room: 'Hall B',
      topic: 'Electric fields',
      status: 'open',
      createdBy: 'USR-0004',
      createdAt: at(today, 13, 30),
      qrToken: randomToken(),
      qrIssuedAt: at(today, 13, 50),
      qrExpiresAt: at(today, 16, 0),
    },
    {
      id: 'SES-0003',
      courseId: 'CRS-0001',
      date: yesterdayStr,
      startTime: '10:00',
      durationMinutes: 120,
      room: 'Hall A',
      topic: 'The chain rule',
      status: 'closed',
      createdBy: 'USR-0003',
      createdAt: at(addDays(today, -1), 9, 40),
      qrToken: randomToken(),
      qrIssuedAt: at(addDays(today, -1), 9, 55),
      qrExpiresAt: at(addDays(today, -1), 12, 0),
      closedAt: at(addDays(today, -1), 12, 0),
    },
  ];

  // History: the previous six days, so the dashboard chart has real movement
  // and the centre does not look brand new.
  let sessionSeq = 4;
  for (let back = 2; back <= 6; back++) {
    const day = addDays(today, -back);
    const dayStr = isoDate(day);
    // Each course meets twice a week, so two of the three run on any given day.
    const todaysCourses = [courses[back % 3], courses[(back + 1) % 3]];
    todaysCourses.forEach((course) => {
      const id = `SES-${String(sessionSeq++).padStart(4, '0')}`;
      sessions.push({
        id,
        courseId: course.id,
        date: dayStr,
        startTime: '10:00',
        durationMinutes: 120,
        room: course.room,
        topic: '',
        status: 'closed',
        createdBy: course.teacherId,
        createdAt: at(day, 9, 40),
        qrToken: randomToken(),
        qrIssuedAt: at(day, 9, 55),
        qrExpiresAt: at(day, 12, 0),
        closedAt: at(day, 12, 0),
      });
    });
  }

  const attendance = [];
  let attendanceSeq = 1;
  const checkIn = (sessionId, studentId, when, method = 'qr') => {
    attendance.push({
      id: `ATT-${String(attendanceSeq++).padStart(4, '0')}`,
      sessionId,
      studentId,
      checkedInAt: when,
      method,
      recordedBy: 'USR-0002',
      feeWarning: unpaidStudentIds.has(studentId),
    });
  };

  const mathStudents = students.filter((s) => s.courseId === 'CRS-0001');
  const physicsStudents = students.filter((s) => s.courseId === 'CRS-0002');

  mathStudents.slice(0, 6).forEach((student, index) => {
    checkIn('SES-0001', student.id, at(today, 9, 56 + index));
  });
  physicsStudents.slice(0, 1).forEach((student) => {
    checkIn('SES-0002', student.id, at(today, 13, 58));
  });
  mathStudents.slice(0, 7).forEach((student, index) => {
    checkIn('SES-0003', student.id, at(addDays(today, -1), 9, 55 + index));
  });

  // Fill the historical sessions: most students attended, a few were absent.
  const historical = sessions.filter((s) => s.status === 'closed' && s.id !== 'SES-0003');
  for (const session of historical) {
    const day = new Date(`${session.date}T00:00:00`);
    const enrolled = students.filter((s) => s.courseId === session.courseId);
    const absentToday = (day.getDate() + enrolled.length) % 3;
    enrolled.forEach((student, index) => {
      if (index === 4) return; // one habitual absence
      if (index === absentToday) return;
      checkIn(session.id, student.id, at(day, 10, 3 + index));
    });
  }

  // The centre's running costs, the categories section 6.5 names. Last month is
  // complete; this month has the rent and the salaries paid so far.
  const expense = (id, category, amountEGP, month, day, note) => ({
    id,
    category,
    amountEGP,
    month,
    spentAt: at(new Date(`${month}-${String(day).padStart(2, '0')}T00:00:00`), 12, 0),
    note,
    recordedBy: 'USR-0001',
    createdAt: at(new Date(`${month}-${String(day).padStart(2, '0')}T00:00:00`), 12, 0),
  });
  // Sized against the demo's own fee scale (three courses of 450-700 EGP a
  // month), so the profit line tells a coherent story instead of a centre that
  // loses money every month.
  const expenses = [
    expense('EXP-0001', 'rent', 1800, lastMonth, 1, 'Hall rent'),
    expense('EXP-0002', 'electricity', 520, lastMonth, 6, 'Electricity bill'),
    expense('EXP-0003', 'water', 130, lastMonth, 6, 'Water bill'),
    expense('EXP-0004', 'maintenance', 300, lastMonth, 12, 'Air conditioning'),
    expense('EXP-0005', 'salaries', 1400, lastMonth, 28, 'Secretary and assistants'),
    expense('EXP-0006', 'rent', 1800, month, 1, 'Hall rent'),
    expense('EXP-0007', 'salaries', 1400, month, 5, 'Secretary and assistants'),
  ];

  const audit = [
    { id: 'LOG-0001', action: 'session.qr', entity: 'sessions', entityId: 'SES-0001', actorId: 'USR-0003', at: at(today, 9, 55), detail: 'QR code generated for Mathematics - Section 3' },
    { id: 'LOG-0002', action: 'session.qr', entity: 'sessions', entityId: 'SES-0002', actorId: 'USR-0004', at: at(today, 13, 50), detail: 'QR code generated for Physics - Section 1' },
    { id: 'LOG-0003', action: 'payment.recorded', entity: 'payments', entityId: 'PAY-0001', actorId: 'USR-0002', at: at(today, 11, 0), detail: 'Cash subscription recorded for Youssef Adel' },
    { id: 'LOG-0004', action: 'attendance.checkin', entity: 'attendance', entityId: 'ATT-0001', actorId: 'USR-0002', at: at(today, 9, 56), detail: 'Youssef Adel checked in by QR' },
    { id: 'LOG-0005', action: 'payment.approved', entity: 'payments', entityId: 'PAY-0001', actorId: 'USR-0001', at: at(today, 11, 0), detail: 'Payment approved by the manager' },
  ];

  return {
    meta: {
      name: 'Educational Center System',
      version: 2,
      createdAt: new Date().toISOString(),
      seededFor: todayStr,
    },
    users,
    courses,
    students,
    enrollments,
    sessions,
    attendance,
    payments,
    centerPayments,
    expenses,
    notifications: [],
    userSessions: [],
    audit,
  };
}

module.exports = { build };



