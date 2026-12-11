'use strict';
/* Educational Center System - frontend.
 *
 * One page, hash routing, no framework and no build step: the browser loads
 * this file and talks to the API with fetch(). Every screen here maps to an
 * endpoint listed on the Traceability page.
 */

const state = {
  token: null,
  user: null,
  role: 'manager',
  courses: [],
  pollTimer: null,
  selectedSessionId: null,
};

const DEMO = {
  manager: { email: 'manager@center.test', password: 'manager123' },
  secretary: { email: 'secretary@center.test', password: 'secretary123' },
  teacher: { email: 'teacher@center.test', password: 'teacher123' },
  student: { email: 's1001@student.center.test', password: 'student123' },
};

const NAV_BY_ROLE = {
  manager: ['#/dashboard', '#/students', '#/attendance', '#/schedule', '#/courses', '#/payments', '#/finance', '#/reports', '#/notifications', '#/staff', '#/traceability'],
  secretary: ['#/dashboard', '#/students', '#/attendance', '#/schedule', '#/courses', '#/payments', '#/reports', '#/notifications', '#/traceability'],
  teacher: ['#/dashboard', '#/students', '#/attendance', '#/schedule', '#/courses', '#/payments', '#/reports', '#/traceability'],
  student: ['#/student', '#/courses'],
};

const HOME_BY_ROLE = {
  manager: '#/dashboard',
  secretary: '#/dashboard',
  teacher: '#/dashboard',
  student: '#/student',
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

function esc(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

function fmtDay(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  return d.toLocaleDateString('en-GB', { weekday: 'short' });
}

function fmtDayFull(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function fmtEGP(value) {
  return `${Number(value || 0).toLocaleString('en-US')} EGP`;
}

function feeBadge(status) {
  if (status === 'paid') return '<span class="badge green">Paid</span>';
  if (status === 'partial') return '<span class="badge amber">Partial</span>';
  return '<span class="badge red">Unpaid</span>';
}

function toast(message, kind = '') {
  const node = document.createElement('div');
  node.className = `toast ${kind}`;
  node.textContent = message;
  $('#toast-root').appendChild(node);
  setTimeout(() => node.remove(), 4200);
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------
async function api(path, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const response = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error((payload && payload.error) || `Request failed with status ${response.status}`);
    error.status = response.status;
    error.payload = payload;
    if (response.status === 401 && state.token) {
      signOut(true);
    }
    throw error;
  }
  return payload;
}

// ---------------------------------------------------------------------------
// Authentication
// ---------------------------------------------------------------------------
function showApp() {
  $('#login-screen').classList.add('hidden');
  $('#app-shell').classList.remove('hidden');
  $('#user-name').textContent = state.user.name;
  $('#user-role').textContent = state.user.role;
  $('#user-avatar').textContent = state.user.name.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  $('#role-badge').textContent = state.user.role;
  const allowed = NAV_BY_ROLE[state.user.role] || [];
  $$('.nav-item').forEach((item) => {
    item.classList.toggle('hidden', !allowed.includes(item.dataset.route));
  });
  // A group heading with nothing under it is noise, so each one follows the
  // items it introduces.
  $$('.nav-label').forEach((label) => {
    let node = label.nextElementSibling;
    let hasVisibleItem = false;
    while (node && !node.classList.contains('nav-label')) {
      if (node.classList.contains('nav-item') && !node.classList.contains('hidden')) hasVisibleItem = true;
      node = node.nextElementSibling;
    }
    label.classList.toggle('hidden', !hasVisibleItem);
  });
}

function showLogin() {
  $('#app-shell').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
}

function signOut(silent = false) {
  if (state.token && !silent) {
    api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  }
  state.token = null;
  state.user = null;
  localStorage.removeItem('ecs.token');
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
  showLogin();
  if (!silent) toast('Signed out.');
}

async function doLogin(event) {
  event.preventDefault();
  const errorBox = $('#login-error');
  const button = $('#login-submit');
  errorBox.classList.remove('show');
  button.disabled = true;
  try {
    const payload = await api('/api/auth/login', {
      method: 'POST',
      body: {
        role: state.role,
        email: $('#login-email').value.trim(),
        password: $('#login-password').value,
      },
    });
    state.token = payload.token;
    state.user = payload.user;
    localStorage.setItem('ecs.token', payload.token);
    showApp();
    const allowed = NAV_BY_ROLE[state.user.role] || [];
    if (!location.hash || location.hash === '#/' || !allowed.includes(location.hash)) {
      location.hash = HOME_BY_ROLE[state.user.role] || '#/dashboard';
    }
    await renderRoute();
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.classList.add('show');
  } finally {
    button.disabled = false;
  }
}

async function restoreSession() {
  const token = localStorage.getItem('ecs.token');
  if (!token) return false;
  state.token = token;
  try {
    const payload = await api('/api/auth/me');
    state.user = payload.user;
    showApp();
    return true;
  } catch {
    state.token = null;
    localStorage.removeItem('ecs.token');
    return false;
  }
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------
function openModal({ title, subtitle, body, submitLabel = 'Save', onSubmit, wide = false }) {
  const root = $('#modal-root');
  root.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true">
        <div class="modal-head">
          <h2>${esc(title)}</h2>
          ${subtitle ? `<p>${esc(subtitle)}</p>` : ''}
        </div>
        <form id="modal-form">
          <div class="modal-body">${body}</div>
          <div class="modal-foot">
            <button type="button" class="btn ghost" id="modal-cancel">Cancel</button>
            <button type="submit" class="btn" id="modal-submit">${esc(submitLabel)}</button>
          </div>
        </form>
      </div>
    </div>`;

  const close = () => { root.innerHTML = ''; };
  $('#modal-cancel').addEventListener('click', close);
  $('.modal-backdrop').addEventListener('click', (event) => {
    if (event.target.classList.contains('modal-backdrop')) close();
  });
  $('#modal-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = $('#modal-submit');
    submit.disabled = true;
    try {
      await onSubmit(new FormData(event.target));
      close();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      submit.disabled = false;
    }
  });
  const first = $('input, select, textarea', root);
  if (first) first.focus();
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
const PAGES = {
  '#/dashboard': { title: 'Dashboard', subtitle: 'Today at the centre, and the money side of it.', render: renderDashboard },
  '#/students': { title: 'Students', subtitle: 'Everyone registered, with their parent contacts and fee position.', render: renderStudents },
  '#/attendance': { title: 'Attendance & QR', subtitle: 'Open a session, show its QR code, watch the class check in.', render: renderAttendance },
  '#/payments': { title: 'Payments', subtitle: 'Who paid, who did not, and the manager\'s approval.', render: renderPayments },
  '#/notifications': { title: 'Notifications', subtitle: 'What the centre sends to parents: absence notices and the monthly report, previewed before they go.', render: renderNotifications },
  '#/reports': { title: 'Reports', subtitle: 'Attendance and money between two dates, and the monthly sheet a parent gets.', render: renderReports },
  '#/finance': { title: 'Expenses & profit', subtitle: 'What the centre earned, what it cost to run, and what is left.', render: renderFinance },
  '#/staff': { title: 'Staff & accounts', subtitle: 'Every login at the centre: who they are, what they may do, and whether they can still sign in.', render: renderStaff },
  '#/traceability': { title: 'Traceability', subtitle: 'Every requirement, the endpoint behind it, and the screen it appears on.', render: renderTraceability },
  '#/student': { title: 'My dashboard', subtitle: 'Your courses, your absences, your fees and your next class.', render: renderStudentDashboard },
  '#/courses': { title: 'Courses', subtitle: 'Every course at the centre, with its teacher, room, fee and seats.', render: renderCourses },
  '#/schedule': { title: 'Weekly schedule', subtitle: 'The week as a grid: the course slots that repeat, and the sessions on top of them.', render: renderSchedule },
};

async function renderRoute() {
  if (!state.user) return;
  const allowed = NAV_BY_ROLE[state.user.role] || [];
  let route = PAGES[location.hash] ? location.hash : (HOME_BY_ROLE[state.user.role] || '#/dashboard');
  if (allowed.length && !allowed.includes(route)) route = allowed[0];
  // A page this role cannot open falls back to its home page, and the address
  // bar is corrected so a copied link does not point at a screen it cannot use.
  if (location.hash !== route) { location.hash = route; return; }
  if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  const page = PAGES[route];
  $('#page-title').textContent = page.title;
  $('#page-subtitle').textContent = page.subtitle;
  $$('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.route === route));
  $('#view').innerHTML = '<div class="empty">Loading…</div>';
  try {
    await page.render();
  } catch (error) {
    $('#view').innerHTML = `<div class="card"><div class="empty">${esc(error.message)}</div></div>`;
  }
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
async function renderDashboard() {
  const data = await api('/api/dashboard');
  const cards = data.cards;
  const maxTrend = Math.max(1, ...data.trend.map((d) => d.present));
  // The students' debt and the approvals waiting at the desk are not a
  // teacher's business: their dashboard is their classes and their own account.
  const isTeacher = state.user.role === 'teacher';
  const paid = isTeacher ? 0 : cards.students - cards.unpaidStudents;

  const view = $('#view');
  view.innerHTML = `
    <div class="grid cols-4">
      <div class="stat">
        <div class="accent"></div>
        <div class="label">Students</div>
        <div class="value">${cards.students}</div>
        <div class="foot">${data.byCourse.map((c) => `${esc(c.name.split(' - ')[0])}: ${c.students}`).join(' &middot; ')}</div>
      </div>
      <div class="stat green">
        <div class="accent"></div>
        <div class="label">Present today</div>
        <div class="value">${cards.presentToday}<small>/ ${cards.expectedToday}</small></div>
        <div class="foot">${cards.sessionsToday} session${cards.sessionsToday === 1 ? '' : 's'} today &middot; ${cards.attendanceRateToday}% attendance</div>
      </div>
      <div class="stat">
        <div class="accent"></div>
        <div class="label">Collected this month</div>
        <div class="value">${Number(cards.collectedEGP).toLocaleString('en-US')}<small>EGP</small></div>
        <div class="foot">Approved payments only${state.user.role === 'teacher' ? ' on my courses' : ''} &middot; the centre keeps ${money(cards.centerShareEGP)} EGP of it</div>
      </div>
      ${isTeacher ? `
      <div class="stat amber">
        <div class="accent"></div>
        <div class="label">My share</div>
        <div class="value">${Number(cards.teacherShareEGP).toLocaleString('en-US')}<small>EGP</small></div>
        <div class="foot">${fmtEGP(cards.teacherPaidEGP)} of it handed to the centre this month</div>
      </div>` : `
      <div class="stat red">
        <div class="accent"></div>
        <div class="label">Outstanding</div>
        <div class="value">${Number(cards.outstandingEGP).toLocaleString('en-US')}<small>EGP</small></div>
        <div class="foot">${cards.unpaidStudents} student${cards.unpaidStudents === 1 ? '' : 's'} still owe money</div>
      </div>`}
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div>
          <h2>How the money splits, ${esc(data.month)}</h2>
          <p>The centre keeps a percentage of every lesson, the teacher keeps the rest, and the teacher pays that share to the centre.</p>
        </div>
        ${cards.pendingEnrolments ? `<span class="badge amber">${cards.pendingEnrolments} course request${cards.pendingEnrolments === 1 ? '' : 's'}</span>` : ''}
      </div>
      <div class="card-body">
        <div class="fee-strip">
          <div class="cell"><div class="k">Collected from students</div><div class="v">${fmtEGP(cards.collectedEGP)}</div></div>
          <div class="cell"><div class="k">Teachers' share</div><div class="v">${fmtEGP(cards.teacherShareEGP)}</div></div>
          <div class="cell"><div class="k">Centre share</div><div class="v">${fmtEGP(cards.centerShareEGP)}</div></div>
          <div class="cell"><div class="k">${state.user.role === 'manager' ? 'Received from teachers' : 'Paid to the centre'}</div><div class="v">${fmtEGP(cards.teacherPaidEGP)}</div></div>
          ${state.user.role === 'manager' ? `
          <div class="cell"><div class="k">Centre expenses</div><div class="v">${fmtEGP(cards.expensesEGP)}</div></div>
          <div class="cell"><div class="k">Profit</div><div class="v"><strong>${fmtEGP(cards.profitEGP)}</strong></div></div>` : ''}
        </div>
        ${state.user.role === 'manager' ? '<div class="note-line">Revenue is what the students paid; the teachers\' payments are income, and the centre\'s own costs (rent, electricity, water, maintenance, salaries) are on the Expenses &amp; profit screen.</div>' : ''}
      </div>
    </div>

    <div class="grid cols-2" style="margin-top:16px">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>Attendance, last 7 days</h2>
            <p>Check-ins recorded per day across all sessions.</p>
          </div>
          <span class="badge grey">${data.trend.reduce((sum, d) => sum + d.present, 0)} total</span>
        </div>
        <div class="card-body">
          <div class="chart">
            ${data.trend.map((day) => `
              <div class="bar-wrap">
                <div class="bar-value">${day.present}</div>
                <div class="bar ${day.present ? '' : 'zero'}" style="height:${Math.round((day.present / maxTrend) * 118) + 6}px"></div>
                <div class="bar-label">${fmtDay(day.date)}</div>
              </div>`).join('')}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2>${isTeacher ? 'My courses' : `Fee position, ${esc(data.month)}`}</h2>
            <p>${isTeacher ? 'The classes I teach, the room, and the seats taken.' : 'Course fee against approved payments.'}</p>
          </div>
        </div>
        <div class="card-body">
          ${isTeacher ? '' : `
          <div class="split-bar">
            <div class="seg green" style="width:${(paid / Math.max(1, cards.students)) * 100}%"></div>
            <div class="seg red" style="width:${(cards.unpaidStudents / Math.max(1, cards.students)) * 100}%"></div>
          </div>
          <div class="legend">
            <span class="item"><span class="swatch green"></span>${paid} paid in full</span>
            <span class="item"><span class="swatch red"></span>${cards.unpaidStudents} partial or unpaid</span>
          </div>`}
          <table style="margin-top:${isTeacher ? 0 : 18}px">
            <thead><tr><th>Course</th><th>Students</th><th>${isTeacher ? 'Seats' : 'Monthly fee'}</th></tr></thead>
            <tbody>
              ${data.byCourse.map((course) => `
                <tr>
                  <td><strong>${esc(course.name)}</strong>${isTeacher ? `<span class="sub">${esc(course.room)}</span>` : ''}</td>
                  <td>${course.students}</td>
                  <td>${isTeacher ? `${course.students} / ${course.capacity}` : fmtEGP(course.feeEGP)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div>
          <h2>Recent activity</h2>
          <p>Every payment and every attendance change is stored with the user and the time.</p>
        </div>
        <span class="badge indigo">${data.recent.length} entries</span>
      </div>
      <div class="card-body tight">
        <table>
          <thead><tr><th>Time</th><th>Action</th><th>Detail</th><th>User</th></tr></thead>
          <tbody>
            ${data.recent.map((entry) => `
              <tr>
                <td class="muted">${fmtDateTime(entry.at)}</td>
                <td><span class="badge grey">${esc(entry.action)}</span></td>
                <td>${esc(entry.detail)}</td>
                <td>${esc(entry.actor)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------
async function renderStudents() {
  const [{ students }, { courses }] = await Promise.all([api('/api/students'), api('/api/courses')]);
  state.courses = courses;
  const canEdit = state.user.role !== 'teacher';
  // A teacher's list is the class list: names, courses and phone numbers of the
  // students they teach. The fees and the parents' numbers stay with the desk.
  const isTeacher = state.user.role === 'teacher';
  const subtitle = $('#page-subtitle');
  if (subtitle) {
    subtitle.textContent = isTeacher
      ? 'The students in my classes, with the phone number I can reach them on.'
      : 'Everyone registered, with their parent contacts and fee position.';
  }

  const view = $('#view');
  view.innerHTML = `
    <div class="toolbar">
      <div class="search">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
        <input class="input" id="student-search" placeholder="Search by name, code or phone">
      </div>
      <span class="badge grey" id="student-count">${students.length} students</span>
      ${isTeacher ? '<span class="badge indigo">My classes only</span>' : ''}
      <div class="spacer"></div>
      ${canEdit ? '<button class="btn" id="add-student">+ Add student</button>' : ''}
    </div>

    <div class="card">
      <div class="card-body tight">
        <table>
          <thead>
            <tr>
              <th>Student</th><th>Course</th><th>Grade</th><th>Phone</th>
              ${isTeacher ? '' : '<th>Parent</th><th>This month</th>'}<th></th>
            </tr>
          </thead>
          <tbody id="students-body">
            ${students.map((student) => studentRow(student, canEdit, isTeacher)).join('')}
          </tbody>
        </table>
      </div>
    </div>`;

  const search = $('#student-search');
  search.addEventListener('input', () => {
    const term = search.value.trim().toLowerCase();
    const filtered = students.filter((s) =>
      `${s.name} ${s.code} ${s.phone} ${s.parentPhone}`.toLowerCase().includes(term));
    $('#students-body').innerHTML = filtered.length
      ? filtered.map((student) => studentRow(student, canEdit, isTeacher)).join('')
      : `<tr><td colspan="${isTeacher ? 6 : 8}" class="empty">No student matches that search.</td></tr>`;
    $('#student-count').textContent = `${filtered.length} of ${students.length} students`;
    bindStudentActions();
  });

  bindStudentActions();

  if (canEdit) {
    $('#add-student').addEventListener('click', () => openModal({
      title: 'Register a new student',
      subtitle: 'The parent phone and email are what the centre uses to reach a parent.',
      submitLabel: 'Register student',
      body: `
        <div class="form-grid">
          <div class="field full"><label>Full name</label><input class="input" name="name" required></div>
          <div class="field"><label>Grade</label><input class="input" name="grade" placeholder="Grade 12" required></div>
          <div class="field"><label>Course</label>
            <select class="input" name="courseId" required>
              ${courses.map((c) => `<option value="${c.id}">${esc(c.name)} — ${fmtEGP(c.feeEGP)}/month</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Student phone</label><input class="input" name="phone" placeholder="0100 000 0000" required></div>
          <div class="field"><label>Student email</label><input class="input" name="email" type="email" placeholder="name@student.center.test" required></div>
          <div class="field"><label>Parent name</label><input class="input" name="parentName" required></div>
          <div class="field"><label>Parent phone</label><input class="input" name="parentPhone" placeholder="0100 000 0000" required></div>
          <div class="field full"><label>Parent email (optional)</label><input class="input" name="parentEmail" type="email"></div>
        </div>`,
      onSubmit: async (form) => {
        const body = Object.fromEntries(form.entries());
        await api('/api/students', { method: 'POST', body });
        toast('Student registered.', 'success');
        await renderStudents();
      },
    }));
  }

  function bindStudentActions() {
    $$('[data-performance]').forEach((button) => {
      button.addEventListener('click', () => openPerformance(students.find((s) => s.id === button.dataset.performance)));
    });
    $$('[data-remove-student]').forEach((button) => {
      button.addEventListener('click', async () => {
        const id = button.dataset.removeStudent;
        const student = students.find((s) => s.id === id);
        if (!confirm(`Remove ${student.name}? Their attendance and payment records are removed with them.`)) return;
        try {
          await api(`/api/students/${id}`, { method: 'DELETE' });
          toast('Student removed.');
          await renderStudents();
        } catch (error) {
          toast(error.message, 'error');
        }
      });
    });
  }
}

function studentRow(student, canEdit, isTeacher = false) {
  return `
    <tr>
      <td>
        <strong>${esc(student.name)}</strong>
        <span class="sub">${esc(student.code)} &middot; ${esc(student.email)}</span>
      </td>
      <td>${esc(student.courseName)}${student.requestedCourses && student.requestedCourses.length
        ? `<span class="sub">asked for ${student.requestedCourses.map((course) => esc(course.name)).join(', ')}</span>` : ''}</td>
      <td>${esc(student.grade)}</td>
      <td>${esc(student.phone)}</td>
      ${isTeacher ? '' : `<td>
        ${esc(student.parentName)}
        <span class="sub">${esc(student.parentPhone)}</span>
      </td>
      <td>
        ${feeBadge(student.status)}
        ${student.outstandingEGP > 0 ? `<span class="sub">${fmtEGP(student.outstandingEGP)} due</span>` : `<span class="sub">${fmtEGP(student.paidEGP)} paid</span>`}
      </td>`}
      <td>
        <button class="btn ghost small" data-performance="${student.id}">Performance</button>
        ${state.user.role === 'manager'
          ? `<button class="btn danger small" data-remove-student="${student.id}">Remove</button>` : ''}
      </td>
    </tr>`;
}

// ---------------------------------------------------------------------------
// Attendance and QR
// ---------------------------------------------------------------------------
async function renderAttendance() {
  const [{ sessions, today }, { courses }] = await Promise.all([api('/api/sessions'), api('/api/courses')]);
  state.courses = courses;
  const view = $('#view');

  const todaySessions = sessions.filter((s) => s.date === today);
  const otherSessions = sessions.filter((s) => s.date !== today).slice(0, 6);
  const selected = sessions.find((s) => s.id === state.selectedSessionId) || todaySessions[0] || sessions[0] || null;
  state.selectedSessionId = selected ? selected.id : null;

  view.innerHTML = `
    <div class="grid sidebar-right">
      <div class="card">
        <div class="card-head">
          <div><h2>Class sessions</h2><p>Today first, then the last sessions.</p></div>
          <button class="btn small" id="new-session">+ New</button>
        </div>
        <div class="card-body">
          ${sessions.length ? `
            <div class="session-list" id="session-list">
              ${todaySessions.map((s) => sessionItem(s, selected)).join('')}
              ${otherSessions.map((s) => sessionItem(s, selected)).join('')}
            </div>` : '<div class="empty">No sessions yet. Create one with “+ New”.</div>'}
        </div>
      </div>

      <div id="session-panel">
        ${selected ? '<div class="empty">Loading session…</div>' : '<div class="card"><div class="empty">Create a session to take attendance.</div></div>'}
      </div>
    </div>`;

  $$('#session-list .session-item').forEach((item) => {
    item.addEventListener('click', () => {
      state.selectedSessionId = item.dataset.sessionId;
      $$('#session-list .session-item').forEach((i) => i.classList.toggle('active', i === item));
      loadSessionPanel(item.dataset.sessionId);
    });
  });

  $('#new-session').addEventListener('click', () => {
    const todayValue = new Date().toISOString().slice(0, 10);
    const mine = state.user.role === 'teacher'
      ? courses.filter((c) => c.teacherName === state.user.name)
      : courses;
    openModal({
      title: 'Open a class session',
      subtitle: 'The session is what the QR code belongs to.',
      submitLabel: 'Open session',
      body: `
        <div class="form-grid">
          <div class="field full"><label>Course</label>
            <select class="input" name="courseId">
              ${(mine.length ? mine : courses).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Date</label><input class="input" name="date" type="date" value="${todayValue}" required></div>
          <div class="field"><label>Start time</label><input class="input" name="startTime" type="time" value="10:00" required></div>
          <div class="field"><label>Duration (minutes)</label><input class="input" name="durationMinutes" type="number" value="120" min="15"></div>
          <div class="field"><label>Room</label><input class="input" name="room" value="Hall A"></div>
          <div class="field full"><label>Topic</label><input class="input" name="topic" placeholder="What the class covers"></div>
        </div>`,
      onSubmit: async (form) => {
        const body = Object.fromEntries(form.entries());
        body.durationMinutes = Number(body.durationMinutes);
        const payload = await api('/api/sessions', { method: 'POST', body });
        state.selectedSessionId = payload.session.id;
        toast('Session opened.', 'success');
        await renderAttendance();
      },
    });
  });

  if (selected) {
    await loadSessionPanel(selected.id);
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (location.hash !== '#/attendance' || !state.selectedSessionId) return;
      refreshAttendanceOnly(state.selectedSessionId);
    }, 3000);
  }
}

function sessionItem(session, selected) {
  const stateBadge = session.status === 'open'
    ? '<span class="badge green">Open</span>'
    : '<span class="badge grey">Closed</span>';
  return `
    <div class="session-item ${selected && selected.id === session.id ? 'active' : ''}" data-session-id="${session.id}">
      <div class="row">
        <span class="course">${esc(session.courseName)}</span>
        ${stateBadge}
      </div>
      <div class="when">${esc(fmtDayFull(session.date))} &middot; ${esc(session.startTime)} &middot; ${esc(session.room)} &middot; ${session.present}/${session.enrolled} present</div>
    </div>`;
}

async function loadSessionPanel(sessionId) {
  const panel = $('#session-panel');
  if (!panel) return;
  const data = await api(`/api/sessions/${sessionId}/attendance`);
  const session = data.session;
  // The secretary is the only role that issues a QR code (requirement R31).
  const canIssueQr = state.user.role === 'secretary';
  let qrData = null;
  if (session.status === 'open' && session.qrState === 'active') {
    try { qrData = await api(`/api/sessions/${sessionId}/qr`); } catch { qrData = null; }
  }

  panel.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div>
          <h2>${esc(session.courseName)}</h2>
          <p>${esc(fmtDayFull(session.date))} &middot; ${esc(session.startTime)} &middot; ${esc(session.room)} &middot; ${esc(session.teacherName)}${session.topic ? ` &middot; ${esc(session.topic)}` : ''}</p>
        </div>
        ${session.status === 'open' ? '<span class="badge green">Open</span>' : '<span class="badge grey">Closed</span>'}
      </div>
      <div class="card-body qr-panel">
        ${qrData ? `
          <div class="qr-frame">${qrData.qrSvg}</div>
          <div class="qr-meta">
            Project this in the room. Valid until ${fmtTime(qrData.expiresAt)}${session.status === 'open' ? '' : ' (session closed)'}.
            <br><span class="qr-token">${esc(qrData.token)}</span>
          </div>
          <div class="qr-actions">
            <a class="btn ghost" href="${esc(qrData.checkInUrl)}" target="_blank" rel="noopener">Open check-in page</a>
            ${canIssueQr ? '<button class="btn" id="regen-qr">Generate new code</button>' : ''}
            <button class="btn ghost" id="edit-session">Change session</button>
            <button class="btn danger" id="close-session">Close session</button>
          </div>
          ${canIssueQr ? '' : '<div class="note-line">Only the secretary issues the QR code. This one was issued at the front desk.</div>'}
        ` : session.status === 'open' ? `
          <div class="placeholder-qr">${canIssueQr
            ? 'No active QR code for this session.<br>Generate one and project it for the class.'
            : 'The secretary has not issued a QR code for this session yet.<br>Only the secretary can generate one.'}</div>
          <div class="qr-actions">
            ${canIssueQr ? '<button class="btn" id="regen-qr">Generate QR code</button>' : ''}
            <button class="btn ghost" id="edit-session">Change session</button>
            <button class="btn danger" id="close-session">Close session</button>
          </div>
        ` : `
          <div class="placeholder-qr">This session is closed.<br>Its QR code no longer works.</div>
          <div class="qr-actions">
            <button class="btn ghost" id="edit-session">Change session</button>
          </div>
        `}
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div><h2>Checked in</h2><p>Updates every 3 seconds while the session is open.</p></div>
        <span class="badge indigo" id="present-count">${data.attendance.length} / ${session.enrolled}</span>
      </div>
      <div class="card-body tight">
        <table>
          <thead><tr><th>Student</th><th>Code</th><th>Checked in at</th><th>Method</th><th>Fees</th>${state.user.role === 'teacher' ? '' : '<th></th>'}</tr></thead>
          <tbody id="attendance-body">
            ${attendanceRowHtml(data.attendance)}
          </tbody>
        </table>
      </div>
    </div>`;

  bindAttendanceCorrections(sessionId);

  const regen = $('#regen-qr');
  if (regen) {
    regen.addEventListener('click', async () => {
      regen.disabled = true;
      try {
        await api(`/api/sessions/${sessionId}/qr`, { method: 'POST' });
        toast('New QR code generated. The old one stopped working.', 'success');
        await loadSessionPanel(sessionId);
      } catch (error) {
        toast(error.message, 'error');
        regen.disabled = false;
      }
    });
  }
  const editSession = $('#edit-session');
  if (editSession) {
    editSession.addEventListener('click', () => openModal({
      title: 'Change this session',
      subtitle: 'The date, the time, the room and the topic. Closing it kills the QR code.',
      submitLabel: 'Save session',
      body: `
        <div class="form-grid">
          <div class="field"><label>Date</label><input class="input" name="date" type="date" value="${esc(session.date)}" required></div>
          <div class="field"><label>Start time</label><input class="input" name="startTime" type="time" value="${esc(session.startTime)}" required></div>
          <div class="field"><label>Duration (minutes)</label><input class="input" name="durationMinutes" type="number" min="15" value="${session.durationMinutes || 120}"></div>
          <div class="field"><label>Room</label><input class="input" name="room" value="${esc(session.room || '')}"></div>
          <div class="field full"><label>Topic</label><input class="input" name="topic" value="${esc(session.topic || '')}"></div>
          <div class="field"><label>State</label>
            <select class="input" name="status">
              <option value="open" ${session.status === 'open' ? 'selected' : ''}>Open, taking check-ins</option>
              <option value="closed" ${session.status === 'closed' ? 'selected' : ''}>Closed</option>
            </select>
          </div>
        </div>
        ${session.status === 'closed' ? '<p class="hint">Reopening a closed session starts a fresh QR code; the old one stays dead.</p>' : ''}`,
      onSubmit: async (form) => {
        const data = Object.fromEntries(form.entries());
        await api(`/api/sessions/${sessionId}`, {
          method: 'PUT',
          body: {
            date: data.date,
            startTime: data.startTime,
            durationMinutes: Number(data.durationMinutes),
            room: data.room,
            topic: data.topic,
            status: data.status,
          },
        });
        toast('Session saved.', 'success');
        await renderAttendance();
        await loadSessionPanel(sessionId);
      },
    }));
  }

  const close = $('#close-session');
  if (close) {
    close.addEventListener('click', async () => {
      if (!confirm('Close this session? Its QR code stops working immediately.')) return;
      try {
        await api(`/api/sessions/${sessionId}/close`, { method: 'POST' });
        toast('Session closed, QR code invalidated.');
        await renderAttendance();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }
}

// Correcting a check-in: the wrong student, the wrong time, or a record that
// should not exist at all. Both write to the audit table on the server.
function bindAttendanceCorrections(sessionId) {
  $$('[data-fix-attendance]').forEach((button) => {
    button.addEventListener('click', () => {
      const when = new Date(button.dataset.when);
      const local = new Date(when.getTime() - when.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      openModal({
        title: 'Correct this check-in',
        subtitle: 'Change the time, the method, or move it to the student it belongs to.',
        submitLabel: 'Save correction',
        body: `
          <div class="form-grid">
            <div class="field"><label>Checked in at</label><input class="input" type="datetime-local" name="checkedInAt" value="${local}"></div>
            <div class="field"><label>Method</label>
              <select class="input" name="method">
                <option value="qr" ${button.dataset.method === 'qr' ? 'selected' : ''}>QR scan</option>
                <option value="qr-offline" ${button.dataset.method === 'qr-offline' ? 'selected' : ''}>QR, sent later</option>
                <option value="manual" ${button.dataset.method === 'manual' ? 'selected' : ''}>Entered by hand</option>
              </select>
            </div>
          </div>
          <div class="note-line">The change is stored with your name and the time, like every other change.</div>`,
        onSubmit: async (form) => {
          const data = Object.fromEntries(form.entries());
          await api(`/api/attendance/${button.dataset.fixAttendance}`, {
            method: 'PUT',
            body: { checkedInAt: new Date(data.checkedInAt).toISOString(), method: data.method },
          });
          toast('Check-in corrected.', 'success');
          await loadSessionPanel(sessionId);
        },
      });
    });
  });

  $$('[data-drop-attendance]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!confirm(`Delete the check-in of ${button.dataset.name}? The attendance is removed from the record.`)) return;
      try {
        await api(`/api/attendance/${button.dataset.dropAttendance}`, { method: 'DELETE' });
        toast('Check-in deleted.');
        await loadSessionPanel(sessionId);
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
}

function attendanceRowHtml(rows) {
  if (!rows.length) return `<tr><td colspan="${state.user.role === 'teacher' ? 5 : 6}" class="empty">Nobody has checked in yet.</td></tr>`;
  return rows.map((row) => `
    <tr>
      <td><strong>${esc(row.studentName)}</strong></td>
      <td class="mono">${esc(row.studentCode)}</td>
      <td>${fmtTime(row.checkedInAt)}</td>
      <td><span class="badge grey">${esc(row.methodLabel || row.method)}</span></td>
      <td>${row.feeWarning ? '<span class="badge amber">Fees due</span>' : '<span class="badge green">Clear</span>'}</td>
      ${state.user.role === 'teacher' ? '' : `<td>
        <button class="btn ghost small" data-fix-attendance="${row.id}" data-student="${row.studentId}" data-when="${esc(row.checkedInAt)}" data-method="${esc(row.method)}">Edit</button>
        <button class="btn danger small" data-drop-attendance="${row.id}" data-name="${esc(row.studentName)}">Delete</button>
      </td>`}
    </tr>`).join('');
}

async function refreshAttendanceOnly(sessionId) {
  try {
    const data = await api(`/api/sessions/${sessionId}/attendance`);
    const body = $('#attendance-body');
    if (body && body.innerHTML !== attendanceRowHtml(data.attendance)) {
      body.innerHTML = attendanceRowHtml(data.attendance);
      const counter = $('#present-count');
      if (counter) counter.textContent = `${data.attendance.length} / ${data.session.enrolled}`;
    }
  } catch {
    /* a poll failure is not worth interrupting the screen for */
  }
}

// ---------------------------------------------------------------------------
// Payments
// One screen, three money views. The teacher sees the fees of their own
// lessons and their share of them; the secretary sees the lesson money plus the
// centre's share; the manager sees what the teachers pay the centre, which is
// the expenses section, and approves the rest.
// ---------------------------------------------------------------------------
async function renderPayments() {
  // The subtitle is the same screen for three different money views.
  const subtitles = {
    manager: 'What the centre collected, what the teachers pay the centre, and the approvals.',
    secretary: 'The lesson money, the centre\'s share, and who still has to pay.',
    teacher: 'My share of my lessons, and what I still owe the centre.',
  };
  const subtitle = $('#page-subtitle');
  if (subtitle) subtitle.textContent = subtitles[state.user.role] || '';
  if (state.user.role === 'teacher') return renderTeacherPayments();
  if (state.user.role === 'manager') return renderManagerPayments();
  return renderSecretaryPayments();
}

function statCard({ label, value, unit, foot, tone = '' }) {
  return `
      <div class="stat ${tone}">
        <div class="accent"></div>
        <div class="label">${esc(label)}</div>
        <div class="value">${value}${unit ? `<small>${esc(unit)}</small>` : ''}</div>
        <div class="foot">${foot}</div>
      </div>`;
}

function money(value) {
  return Number(value || 0).toLocaleString('en-US');
}

function paymentStatusBadge(payment) {
  if (payment.status === 'approved') return '<span class="badge green">Approved</span>';
  if (payment.status === 'paid') return '<span class="badge indigo">Received at the desk</span>';
  return '<span class="badge amber">Waiting for the desk</span>';
}

function paymentsRecordsTable(payments, canApprove) {
  const role = state.user.role;
  return `
    <table>
      <thead><tr><th>Student</th><th>Course</th><th>Amount</th><th>Purpose</th><th>Method</th><th>Recorded by</th><th>Status</th><th></th></tr></thead>
      <tbody>
        ${payments.length ? payments.map((payment) => `
          <tr>
            <td><strong>${esc(payment.studentName)}</strong><span class="sub">${esc(payment.studentCode)} &middot; ${fmtDateTime(payment.paidAt)}</span></td>
            <td>${esc(payment.courseName)}</td>
            <td><strong>${fmtEGP(payment.amountEGP)}</strong></td>
            <td><span class="badge grey">${esc(payment.purpose)}</span></td>
            <td>${esc(payment.method)}${payment.source === 'student' ? '<span class="sub">asked for by the student</span>' : ''}</td>
            <td>${esc(payment.recordedBy)}</td>
            <td>
              ${paymentStatusBadge(payment)}
              ${payment.approvedBy ? `<span class="sub">approved by ${esc(payment.approvedBy)}</span>` : ''}
              ${payment.collectedBy ? `<span class="sub">received by ${esc(payment.collectedBy)}</span>` : ''}
            </td>
            <td>
              ${canApprove && payment.status !== 'approved'
                ? `<button class="btn small" data-approve="${payment.id}">Approve</button>` : ''}
              ${role === 'secretary' && payment.status === 'pending'
                ? `<button class="btn ghost small" data-mark-paid="${payment.id}">Money received</button>` : ''}
              ${(role === 'manager' || (role === 'secretary' && payment.status !== 'approved'))
                ? `<button class="btn ghost small" data-edit-payment="${payment.id}">Edit</button>` : ''}
            </td>
          </tr>`).join('') : '<tr><td colspan="8" class="empty">No payment recorded this month.</td></tr>'}
      </tbody>
    </table>`;
}

// Correcting a payment: the amount, the purpose, the method, the note or the
// date. The secretary may do it while the payment is not yet approved; the
// manager may do it at any time.
function openEditPayment(payment) {
  const localPaidAt = new Date(new Date(payment.paidAt).getTime() - new Date(payment.paidAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  openModal({
    title: `Correct the payment of ${payment.studentName}`,
    subtitle: 'The correction is stored with your name and the time.',
    submitLabel: 'Save correction',
    body: `
      <div class="form-grid">
        <div class="field"><label>Amount (EGP)</label><input class="input" name="amountEGP" type="number" min="1" value="${payment.amountEGP}" required></div>
        <div class="field"><label>Purpose</label>
          <select class="input" name="purpose">
            ${['subscription', 'lesson', 'test'].map((p) => `<option value="${p}" ${payment.purpose === p ? 'selected' : ''}>${p}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Method</label>
          <select class="input" name="method">
            ${['cash', 'card', 'transfer'].map((m) => `<option value="${m}" ${payment.method === m ? 'selected' : ''}>${m}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Paid on</label>
          <input class="input" type="datetime-local" name="paidAt" value="${localPaidAt}">
        </div>
        <div class="field full"><label>Note</label><input class="input" name="note" value="${esc(payment.note || '')}"></div>
      </div>`,
    onSubmit: async (form) => {
      const data = Object.fromEntries(form.entries());
      await api(`/api/payments/${payment.id}`, {
        method: 'PUT',
        body: {
          amountEGP: Number(data.amountEGP),
          purpose: data.purpose,
          method: data.method,
          note: data.note,
          paidAt: data.paidAt ? new Date(data.paidAt).toISOString() : undefined,
        },
      });
      toast('Payment corrected.', 'success');
      await renderPayments();
    },
  });
}

function unpaidStudentsTable(students, canRecord) {
  const owing = students.filter((s) => s.outstandingEGP > 0);
  return `
    <table>
      <thead><tr><th>Student</th><th>Course</th><th>Fee</th><th>Paid</th><th>Still due</th><th>Status</th><th></th></tr></thead>
      <tbody>
        ${owing.length ? owing.map((student) => `
          <tr>
            <td><strong>${esc(student.name)}</strong><span class="sub">${esc(student.code)} &middot; parent ${esc(student.parentPhone)}</span></td>
            <td>${esc(student.courseName)}</td>
            <td>${fmtEGP(student.feeEGP)}</td>
            <td>${fmtEGP(student.paidEGP)}</td>
            <td><strong>${fmtEGP(student.outstandingEGP)}</strong></td>
            <td>${feeBadge(student.status)}</td>
            <td>${canRecord ? `<button class="btn ghost small" data-pay="${student.id}" data-amount="${student.outstandingEGP}">Record</button>` : ''}</td>
          </tr>`).join('') : '<tr><td colspan="7" class="empty">Everyone has paid this month.</td></tr>'}
      </tbody>
    </table>`;
}

function centrePaymentsTable(rows, showTeacher) {
  return `
    <table>
      <thead><tr>${showTeacher ? '<th>Teacher</th>' : ''}<th>Paid</th><th>Course</th><th>Amount</th><th>Method</th><th>Recorded by</th><th>Note</th></tr></thead>
      <tbody>
        ${rows.length ? rows.map((row) => `
          <tr>
            ${showTeacher ? `<td><strong>${esc(row.teacherName)}</strong></td>` : ''}
            <td>${fmtDateTime(row.paidAt)}<span class="sub">${esc(row.month)}</span></td>
            <td>${esc(row.courseName)}</td>
            <td><strong>${fmtEGP(row.amountEGP)}</strong></td>
            <td>${esc(row.method)}</td>
            <td>${esc(row.recordedBy)}</td>
            <td class="muted small">${esc(row.note)}</td>
          </tr>`).join('') : `<tr><td colspan="${showTeacher ? 7 : 6}" class="empty">Nothing recorded for this month.</td></tr>`}
      </tbody>
    </table>`;
}

function courseRequestsCard(enrollments, { canRecord, canReject, canAccept }) {
  return `
    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div>
          <h2>Course requests</h2>
          <p>A student asked for a course. The secretary checks the seats in the room and accepts or refuses; the manager does not decide this.</p>
        </div>
        <span class="badge indigo">${enrollments.length} waiting</span>
      </div>
      <div class="card-body tight">
        <table>
          <thead><tr><th>Student</th><th>Course</th><th>Seats</th><th>Fee</th><th>Asked</th><th></th></tr></thead>
          <tbody>
            ${enrollments.length ? enrollments.map((row) => `
              <tr>
                <td><strong>${esc(row.studentName)}</strong><span class="sub">${esc(row.studentCode)}</span></td>
                <td>${esc(row.courseName)}<span class="sub">${esc(row.room || '')}</span></td>
                <td>${row.capacity
                  ? `${row.enrolled} / ${row.capacity}${row.full ? ' <span class="badge amber">full</span>' : ''}`
                  : '&mdash;'}</td>
                <td>${fmtEGP(row.feeEGP)}<span class="sub">${row.feeRecorded ? `fee ${esc(row.feeRecorded)}` : 'fee not taken yet'}</span></td>
                <td class="muted">${fmtDateTime(row.requestedAt)}</td>
                <td>
                  ${canAccept ? `<button class="btn small" data-accept-request="${row.id}" data-name="${esc(row.studentName)}" data-course="${esc(row.courseName)}" data-full="${row.full ? '1' : ''}">Accept</button>` : ''}
                  ${canRecord ? `<button class="btn ghost small" data-request-pay="${row.id}" data-student="${row.studentId}" data-course="${row.courseId}" data-amount="${row.feeEGP}" data-label="${esc(`${row.studentName} — ${row.courseName}`)}">Record fee</button>` : ''}
                  ${canReject ? `<button class="btn danger small" data-reject-request="${row.id}">Refuse</button>` : ''}
                </td>
              </tr>`).join('') : '<tr><td colspan="6" class="empty">No course request is waiting.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;
}

function openRecordPayment(students, preset = {}) {
  const rows = [];
  for (const student of students) {
    const courses = student.courses && student.courses.length
      ? student.courses
      : [{ id: student.courseId, name: student.courseName }];
    for (const course of courses) {
      rows.push({
        studentId: student.id,
        courseId: course.id,
        label: `${student.name} — ${course.name}`,
        due: student.outstandingEGP,
      });
    }
  }
  if (preset.courseId && !rows.some((row) => row.studentId === preset.studentId && row.courseId === preset.courseId)) {
    rows.push({ studentId: preset.studentId, courseId: preset.courseId, label: preset.label || 'Requested course', due: preset.amount || 0 });
  }
  const selectedKey = preset.courseId ? `${preset.studentId}|${preset.courseId}` : '';
  openModal({
    title: 'Record a payment',
    subtitle: 'It waits for the manager\'s approval before it counts.',
    submitLabel: 'Record payment',
    body: `
      <div class="form-grid">
        <div class="field full"><label>Student and course</label>
          <select class="input" name="target">
            ${rows.map((row) => {
              const key = `${row.studentId}|${row.courseId}`;
              return `<option value="${key}" ${key === selectedKey ? 'selected' : ''}>${esc(row.label)}${row.due ? ` (${fmtEGP(row.due)} due)` : ''}</option>`;
            }).join('')}
          </select>
        </div>
        <div class="field"><label>Amount (EGP)</label><input class="input" name="amountEGP" type="number" min="1" value="${preset.amount || 600}" required></div>
        <div class="field"><label>Purpose</label>
          <select class="input" name="purpose">
            <option value="subscription">Subscription</option>
            <option value="lesson">Lesson</option>
            <option value="test">Test</option>
          </select>
        </div>
        <div class="field"><label>Method</label>
          <select class="input" name="method">
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="transfer">Transfer</option>
          </select>
        </div>
        <div class="field"><label>Note (optional)</label><input class="input" name="note"></div>
      </div>`,
    onSubmit: async (form) => {
      const data = Object.fromEntries(form.entries());
      const [studentId, courseId] = String(data.target).split('|');
      await api('/api/payments', {
        method: 'POST',
        body: {
          studentId,
          courseId,
          amountEGP: Number(data.amountEGP),
          purpose: data.purpose,
          method: data.method,
          note: data.note,
        },
      });
      toast('Payment recorded. Waiting for the manager\'s approval.', 'success');
      await renderPayments();
    },
  });
}

function openCentrePaymentModal(courses) {
  const teachers = [];
  for (const course of courses) {
    if (!teachers.some((t) => t.id === course.teacherId)) teachers.push({ id: course.teacherId, name: course.teacherName });
  }
  const courseOptions = (teacherId) => courses
    .filter((c) => c.teacherId === teacherId)
    .map((c) => `<option value="${c.id}">${esc(c.name)}</option>`)
    .join('');
  openModal({
    title: 'Record a payment from a teacher',
    subtitle: 'The share of the lessons the teacher pays to the centre.',
    submitLabel: 'Record payment',
    body: `
      <div class="form-grid">
        <div class="field full"><label>Teacher</label>
          <select class="input" name="teacherId">
            ${teachers.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field full"><label>Course</label>
          <select class="input" name="courseId">${courseOptions(teachers[0] ? teachers[0].id : '')}</select>
        </div>
        <div class="field"><label>Amount (EGP)</label><input class="input" name="amountEGP" type="number" min="1" required></div>
        <div class="field"><label>Method</label>
          <select class="input" name="method">
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="transfer">Transfer</option>
          </select>
        </div>
        <div class="field full"><label>Note (optional)</label><input class="input" name="note" placeholder="Centre share for December"></div>
      </div>`,
    onSubmit: async (form) => {
      const data = Object.fromEntries(form.entries());
      await api('/api/center-payments', {
        method: 'POST',
        body: {
          teacherId: data.teacherId,
          courseId: data.courseId,
          amountEGP: Number(data.amountEGP),
          method: data.method,
          note: data.note,
        },
      });
      toast('Teacher payment recorded.', 'success');
      await renderPayments();
    },
  });
  const teacherSelect = $('select[name="teacherId"]');
  const courseSelect = $('select[name="courseId"]');
  if (teacherSelect && courseSelect) {
    teacherSelect.addEventListener('change', () => {
      courseSelect.innerHTML = courseOptions(teacherSelect.value);
    });
  }
}

function bindPaymentButtons(students, { canApprove, canReject, canAccept }) {
  $$('[data-mark-paid]').forEach((button) => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await api(`/api/payments/${button.dataset.markPaid}/paid`, { method: 'POST' });
        toast('Marked as received. The manager still approves it.', 'success');
        await renderPayments();
      } catch (error) {
        toast(error.message, 'error');
        button.disabled = false;
      }
    });
  });

  $$('[data-edit-payment]').forEach((button) => {
    button.addEventListener('click', async () => {
      const { payments } = await api('/api/payments');
      const payment = payments.find((row) => row.id === button.dataset.editPayment);
      if (payment) openEditPayment(payment);
    });
  });

  $$('[data-approve]').forEach((button) => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await api(`/api/payments/${button.dataset.approve}/approve`, { method: 'POST' });
        toast('Payment approved.', 'success');
        await renderPayments();
      } catch (error) {
        toast(error.message, 'error');
        button.disabled = false;
      }
    });
  });

  const record = $('#record-payment');
  if (record) record.addEventListener('click', () => openRecordPayment(students));

  $$('[data-pay]').forEach((button) => {
    button.addEventListener('click', () => openRecordPayment(students, {
      studentId: button.dataset.pay,
      amount: Number(button.dataset.amount),
    }));
  });

  $$('[data-request-pay]').forEach((button) => {
    button.addEventListener('click', () => openRecordPayment(students, {
      studentId: button.dataset.student,
      courseId: button.dataset.course,
      amount: Number(button.dataset.amount),
      label: button.dataset.label,
    }));
  });

  if (canAccept) {
    $$('[data-accept-request]').forEach((button) => {
      button.addEventListener('click', async () => {
        const id = button.dataset.acceptRequest;
        const name = button.dataset.name;
        const course = button.dataset.course;
        const full = button.dataset.full === '1';
        if (full && !confirm(`${course} is full. Accept ${name} anyway, if the room can take one more?`)) return;
        try {
          await api(`/api/enrollments/${id}/approve`, { method: 'POST', body: full ? { force: true } : {} });
          toast(`${name} is in ${course}.`, 'success');
          await renderPayments();
        } catch (error) {
          // The server says the room is full: she is the one who knows, so offer
          // to accept anyway instead of dead-ending her.
          if (/full/i.test(error.message)) {
            if (!confirm(`${error.message}\n\nAccept anyway?`)) return;
            try {
              await api(`/api/enrollments/${id}/approve`, { method: 'POST', body: { force: true } });
              toast(`${name} accepted over the seat count.`, 'success');
              await renderPayments();
            } catch (again) {
              toast(again.message, 'error');
            }
          } else {
            toast(error.message, 'error');
          }
        }
      });
    });
  }

  if (canReject) {
    $$('[data-reject-request]').forEach((button) => {
      button.addEventListener('click', async () => {
        if (!confirm('Refuse this course request?')) return;
        try {
          await api(`/api/enrollments/${button.dataset.rejectRequest}/reject`, { method: 'POST' });
          toast('Course request refused.');
          await renderPayments();
        } catch (error) {
          toast(error.message, 'error');
        }
      });
    });
  }
}

async function renderTeacherPayments() {
  // A teacher's money is their own account with the centre: what their lessons
  // brought in, their share, and what they owe. The students' payments one by
  // one are not on this screen.
  const [summary, centre] = await Promise.all([
    api('/api/payments/summary'),
    api('/api/center-payments').catch(() => ({ payments: [] })),
  ]);

  $('#view').innerHTML = `
    <div class="grid cols-4">
      ${statCard({
        label: `My lessons, ${summary.month}`,
        value: money(summary.collectedEGP),
        unit: 'EGP',
        foot: `${summary.approvedCount} approved payment${summary.approvedCount === 1 ? '' : 's'} on my courses`,
        tone: 'green',
      })}
      ${statCard({
        label: 'My share',
        value: money(summary.teacherShareEGP),
        unit: 'EGP',
        foot: 'After the centre\'s percentage',
      })}
      ${statCard({
        label: 'Centre share',
        value: money(summary.centerShareEGP),
        unit: 'EGP',
        foot: `${fmtEGP(summary.paidToCenterEGP)} already paid to the centre`,
        tone: 'amber',
      })}
      ${statCard({
        label: 'Still owed to the centre',
        value: money(summary.centerDueEGP),
        unit: 'EGP',
        foot: summary.centerDueEGP > 0 ? 'Settle it at the front desk' : 'Settled for this month',
        tone: summary.centerDueEGP > 0 ? 'red' : 'green',
      })}
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div>
          <h2>My courses this month</h2>
          <p>What my lessons collected, the centre's percentage, and what stays with me.</p>
        </div>
        <span class="badge grey">${summary.byCourse.length} course${summary.byCourse.length === 1 ? '' : 's'}</span>
      </div>
      <div class="card-body tight">
        <table>
          <thead><tr><th>Course</th><th>Collected</th><th>Centre keeps</th><th>My share</th></tr></thead>
          <tbody>
            ${summary.byCourse.map((course) => `
              <tr>
                <td><strong>${esc(course.name)}</strong><span class="sub">${course.centerSharePercent}% to the centre</span></td>
                <td>${fmtEGP(course.collectedEGP)}</td>
                <td>${fmtEGP(course.centerShareEGP)}</td>
                <td><strong>${fmtEGP(course.teacherShareEGP)}</strong></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div>
          <h2>Paid to the centre</h2>
          <p>My share of the lessons, handed to the centre.</p>
        </div>
        <span class="badge indigo">${fmtEGP(summary.paidToCenterEGP)}</span>
      </div>
      <div class="card-body tight">${centrePaymentsTable(centre.payments, false)}</div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-body">
        <strong>Your account, not the students'.</strong>
        The fees are taken at the front desk and approved by the manager, so the student payments are not
        on this screen. What you see here is your own money: what your lessons collected, your share of
        them, and what you still owe the centre.
      </div>
    </div>`;

  bindPaymentButtons([], { canApprove: false, canReject: false, canAccept: false });
}

async function renderSecretaryPayments() {
  const [summary, status, { payments }, requests] = await Promise.all([
    api('/api/payments/summary'),
    api('/api/payments/status'),
    api('/api/payments'),
    api('/api/enrollments').catch(() => ({ enrollments: [] })),
  ]);
  const pending = payments.filter((p) => p.status === 'pending');

  $('#view').innerHTML = `
    <div class="grid cols-4">
      ${statCard({
        label: `Lesson money, ${summary.month}`,
        value: money(summary.collectedEGP),
        unit: 'EGP',
        foot: `${summary.approvedCount} approved payment${summary.approvedCount === 1 ? '' : 's'}`,
        tone: 'green',
      })}
      ${statCard({
        label: 'Centre income',
        value: money(summary.centerShareEGP),
        unit: 'EGP',
        foot: 'The centre\'s percentage of those lessons',
      })}
      ${statCard({
        label: 'Outstanding',
        value: money(summary.outstandingEGP),
        unit: 'EGP',
        foot: `${status.summary.unpaid + status.summary.partial} students to follow up`,
        tone: 'red',
      })}
      ${statCard({
        label: 'Waiting for approval',
        value: pending.length,
        foot: 'Only the manager can approve',
        tone: 'amber',
      })}
    </div>

    ${courseRequestsCard(requests.enrollments, { canRecord: true, canReject: true, canAccept: true })}

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div>
          <h2>Who has not paid this month</h2>
          <p>The list the secretary works from at the front desk.</p>
        </div>
        <button class="btn" id="record-payment">+ Record payment</button>
      </div>
      <div class="card-body tight">${unpaidStudentsTable(status.students, true)}</div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div>
          <h2>Payment records</h2>
          <p>Every payment stores the amount, the purpose, who took it and who approved it.</p>
        </div>
        <span class="badge grey">${payments.length} records</span>
      </div>
      <div class="card-body tight">${paymentsRecordsTable(payments, false)}</div>
    </div>`;

  // Refusing a course request is the secretary's decision, so her screen has to
  // wire up the Refuse button the card renders. Leaving canReject false here
  // drew the button and left it doing nothing.
  bindPaymentButtons(status.students, { canApprove: false, canReject: true, canAccept: true });
}

async function renderManagerPayments() {
  // The manager approves the money. A course request is the secretary's call,
  // so it is not on this screen.
  const [summary, status, { payments }, centre, { courses }] = await Promise.all([
    api('/api/payments/summary'),
    api('/api/payments/status'),
    api('/api/payments'),
    api('/api/center-payments'),
    api('/api/courses'),
  ]);
  const pending = payments.filter((p) => p.status === 'pending');

  $('#view').innerHTML = `
    <div class="grid cols-4">
      ${statCard({
        label: `Collected from students, ${summary.month}`,
        value: money(summary.collectedEGP),
        unit: 'EGP',
        foot: `${summary.approvedCount} approved payment${summary.approvedCount === 1 ? '' : 's'}`,
        tone: 'green',
      })}
      ${statCard({
        label: 'Teachers\' share',
        value: money(summary.teacherShareEGP),
        unit: 'EGP',
        foot: 'What the teachers keep of their lessons',
      })}
      ${statCard({
        label: 'Received from teachers',
        value: money(summary.paidToCenterEGP),
        unit: 'EGP',
        foot: 'Income, not a cost: teachers handing in their share',
        tone: 'amber',
      })}
      ${statCard({
        label: 'Still owed by teachers',
        value: money(summary.centerDueEGP),
        unit: 'EGP',
        foot: 'Their share of this month not handed in yet',
        tone: summary.centerDueEGP > 0 ? 'red' : 'green',
      })}
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div>
          <h2>Money the teachers paid the centre</h2>
          <p>Income for the centre, not a cost: this is the teachers' share of their lessons, handed in.
             The centre's own running costs are on the Expenses &amp; profit screen.</p>
        </div>
        <button class="btn" id="record-centre-payment">+ Record teacher payment</button>
      </div>
      <div class="card-body tight">${centrePaymentsTable(centre.payments, true)}</div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div>
          <h2>Approve the payments students made</h2>
          <p>${pending.length} waiting. Approving marks the money as approved; the seat in the course is the secretary's decision.</p>
        </div>
        <span class="badge amber">${pending.length} pending</span>
      </div>
      <div class="card-body tight">${paymentsRecordsTable(payments, true)}</div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div>
          <h2>Who has not paid this month</h2>
          <p>Follow up with the secretary.</p>
        </div>
        <button class="btn ghost" id="record-payment">+ Record payment</button>
      </div>
      <div class="card-body tight">${unpaidStudentsTable(status.students, true)}</div>
    </div>`;

  bindPaymentButtons(status.students, { canApprove: true, canReject: false, canAccept: false });
  const centreButton = $('#record-centre-payment');
  if (centreButton) centreButton.addEventListener('click', () => openCentrePaymentModal(courses));
}

// ---------------------------------------------------------------------------
// Student dashboard
// Everything the student needs on one screen: the courses they are in, their
// absences and attendance rate, what they owe this month, and the next class.
// A second tab (#/courses) lists every course at the centre.
// ---------------------------------------------------------------------------
async function renderStudentDashboard() {
  const data = await api('/api/student/dashboard');
  const student = data.student;
  const fee = data.fee;
  const stats = data.attendance;
  const next = data.nextSession;
  const feeWord = fee.status === 'paid' ? 'paid in full' : fee.status === 'partial' ? 'part paid' : 'not paid yet';

  $('#view').innerHTML = `
    <div class="grid cols-4">
      <div class="stat">
        <div class="accent"></div>
        <div class="label">My courses</div>
        <div class="value">${data.courses.length}</div>
        <div class="foot">${data.courses.length
          ? data.courses.map((course) => esc(course.subject)).join(' &middot; ')
          : 'Not registered in a course yet'}</div>
      </div>
      <div class="stat">
        <div class="accent"></div>
        <div class="label">Attendance</div>
        <div class="value">${stats.rate}%<small>of ${stats.sessions}</small></div>
        <div class="foot">${stats.present} present &middot; ${stats.absent} absent</div>
      </div>
      <div class="stat ${stats.absent ? 'amber' : 'green'}">
        <div class="accent"></div>
        <div class="label">Absences</div>
        <div class="value">${stats.absent}<small>session${stats.absent === 1 ? '' : 's'}</small></div>
        <div class="foot">${stats.absent ? 'Sessions you missed' : 'You have not missed a session'}</div>
      </div>
      <div class="stat ${fee.status === 'paid' ? 'green' : 'red'}">
        <div class="accent"></div>
        <div class="label">Fees, ${esc(data.month)}</div>
        <div class="value">${money(fee.outstandingEGP > 0 ? fee.outstandingEGP : fee.paidEGP)}<small>EGP ${fee.outstandingEGP > 0 ? 'due' : 'paid'}</small></div>
        <div class="foot">Fee ${fmtEGP(fee.feeEGP)} &middot; ${feeWord}${fee.pendingEGP ? ` &middot; ${fmtEGP(fee.pendingEGP)} waiting for approval` : ''}</div>
      </div>
    </div>

    ${data.requested.length ? `
      <div class="card" style="margin-top:16px">
        <div class="card-body">
          <strong>Waiting for the secretary:</strong>
          ${data.requested.map((course) => `${esc(course.name)} (${fmtEGP(course.feeEGP)} a month)`).join(', ')}.
          She checks the seats in the room and accepts you; pay the fee at the desk and the course appears here.
        </div>
      </div>` : ''}

    <div class="grid cols-2" style="margin-top:16px">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>My courses</h2>
            <p>The courses you are enrolled in, with the teacher and the monthly fee.</p>
          </div>
          <span class="badge indigo">${esc(student.code)}</span>
        </div>
        <div class="card-body tight">
          <table>
            <thead><tr><th>Course</th><th>Teacher</th><th>Room</th><th>Weekly slot</th><th>Monthly fee</th></tr></thead>
            <tbody>
              ${data.courses.length ? data.courses.map((course) => `
                <tr>
                  <td><strong>${esc(course.name)}</strong><span class="sub">${esc(course.subject)} &middot; ${esc(course.level)}</span></td>
                  <td>${esc(course.teacherName)}</td>
                  <td>${esc(course.room)}</td>
                  <td>${esc(course.schedule)}</td>
                  <td>${fmtEGP(course.feeEGP)}</td>
                </tr>`).join('')
                : '<tr><td colspan="5" class="empty">You are not registered in a course.</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="card-body">
          <button class="btn ghost" id="browse-courses">Browse all courses</button>
          <div class="note-line">
            ${esc(student.name)} &middot; ${esc(student.grade)} &middot; ${esc(student.email)}
            &middot; parent ${esc(student.parentName)}, ${esc(student.parentPhone)}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2>Fees and payments</h2>
            <p>This month first, then the latest payments recorded for you.</p>
          </div>
          ${feeBadge(fee.status)}
        </div>
        <div class="card-body">
          <div class="fee-strip">
            <div class="cell"><div class="k">Monthly fee</div><div class="v">${fmtEGP(fee.feeEGP)}</div></div>
            <div class="cell"><div class="k">Approved</div><div class="v">${fmtEGP(fee.paidEGP)}</div></div>
            <div class="cell"><div class="k">Waiting</div><div class="v">${fmtEGP(fee.pendingEGP)}</div></div>
            <div class="cell"><div class="k">Still due</div><div class="v">${fmtEGP(fee.outstandingEGP)}</div></div>
          </div>
          <table style="margin-top:14px">
            <thead><tr><th>Paid</th><th>Amount</th><th>Purpose</th><th>Method</th><th>Status</th></tr></thead>
            <tbody>
              ${data.payments.length ? data.payments.map((payment) => `
                <tr>
                  <td>${fmtDateTime(payment.paidAt)}<span class="sub">${esc(payment.month)} &middot; ${esc(payment.courseName)}</span></td>
                  <td><strong>${fmtEGP(payment.amountEGP)}</strong></td>
                  <td><span class="badge grey">${esc(payment.purpose)}</span></td>
                  <td>${esc(payment.method)}</td>
                  <td>${payment.status === 'approved'
                    ? '<span class="badge green">Approved</span>'
                    : '<span class="badge amber">Waiting for approval</span>'}</td>
                </tr>`).join('')
                : '<tr><td colspan="5" class="empty">No payment has been recorded for you yet.</td></tr>'}
            </tbody>
          </table>
          <div class="qr-actions" style="margin-top:14px">
            ${fee.outstandingEGP > 0
              ? '<button class="btn" id="pay-fee">Pay fees</button>'
              : '<span class="muted small">Nothing to pay this month.</span>'}
          </div>
          <div class="note-line">
            The money is taken at the front desk and counts once the manager approves it. Paying here sends
            the request and the method, so the desk knows what to expect.
          </div>
        </div>
      </div>
    </div>

    <div class="grid cols-2" style="margin-top:16px">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>My attendance</h2>
            <p>Every session of your courses that has already started.</p>
          </div>
          <span class="badge ${stats.rate >= 75 ? 'green' : 'amber'}">${stats.present} of ${stats.sessions}</span>
        </div>
        <div class="card-body tight">
          <table>
            <thead><tr><th>Session</th><th>Checked in</th><th>Status</th></tr></thead>
            <tbody>
              ${stats.recent.length ? stats.recent.map((row) => `
                <tr>
                  <td><strong>${esc(fmtDayFull(row.date))}</strong><span class="sub">${esc(row.startTime)} &middot; ${esc(row.topic || row.room)}</span></td>
                  <td>${row.present ? fmtTime(row.checkedInAt) : '<span class="muted">—</span>'}</td>
                  <td>${row.present ? '<span class="badge green">Present</span>' : '<span class="badge red">Absent</span>'}</td>
                </tr>`).join('')
                : '<tr><td colspan="3" class="empty">No session has run for your courses yet.</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="card-body">
          <div class="note-line" style="margin-top:0">
            Attendance is recorded when you scan the QR code shown in class, on the check-in page.
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2>Upcoming sessions</h2>
            <p>From today onwards, across your courses.</p>
          </div>
          <span class="badge grey">${data.upcoming.length} scheduled</span>
        </div>
        <div class="card-body">
          ${data.upcoming.length ? `
            <div class="session-list">
              ${data.upcoming.map((session) => `
                <div class="session-item static">
                  <div class="row">
                    <span class="course">${esc(fmtDayFull(session.date))} &middot; ${esc(session.startTime)}</span>
                    ${session.status === 'open' ? '<span class="badge green">Open now</span>' : '<span class="badge grey">Scheduled</span>'}
                  </div>
                  <div class="when">${esc(session.courseName)} &middot; ${esc(session.room)} &middot; ${esc(session.teacherName)}${session.topic ? ` &middot; ${esc(session.topic)}` : ''}${session.checkedIn ? ' &middot; you checked in' : ''}</div>
                </div>`).join('')}
            </div>`
            : '<div class="empty">No upcoming session is scheduled yet.</div>'}
        </div>
      </div>
    </div>`;

  const browse = $('#browse-courses');
  if (browse) browse.addEventListener('click', () => { location.hash = '#/courses'; });

  const pay = $('#pay-fee');
  if (pay) {
    pay.addEventListener('click', () => openModal({
      title: 'Pay this month fee',
      subtitle: `${fmtEGP(fee.outstandingEGP)} is still due for ${data.month}.`,
      submitLabel: 'Send the payment request',
      body: `
        <div class="form-grid">
          <div class="field"><label>Course</label>
            <select class="input" name="courseId">
              ${data.courses.map((course) => `<option value="${course.id}">${esc(course.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Amount (EGP)</label><input class="input" name="amountEGP" type="number" min="1" value="${fee.outstandingEGP}" required></div>
          <div class="field full"><label>How will you pay?</label>
            <select class="input" name="method">
              <option value="cash">Cash at the front desk</option>
              <option value="card">Card at the front desk</option>
              <option value="transfer">Bank transfer</option>
            </select>
          </div>
        </div>
        <div class="note-line">The request goes to the desk with the method you pick. The secretary takes the
        money and the manager approves it, so the payment shows as waiting until then.</div>`,
      onSubmit: async (form) => {
        const body = Object.fromEntries(form.entries());
        body.amountEGP = Number(body.amountEGP);
        await api('/api/student/payments', { method: 'POST', body });
        toast('Payment request sent to the front desk.', 'success');
        await renderStudentDashboard();
      },
    }));
  }
}

// ---------------------------------------------------------------------------
// Courses: every course at the centre, for a signed-in student
// ---------------------------------------------------------------------------
async function renderStudentCourses() {
  const data = await api('/api/student/courses');
  const mine = data.courses.filter((course) => course.enrolled).length;

  $('#view').innerHTML = `
    <div class="toolbar">
      <span class="badge grey">${data.courses.length} courses at the centre</span>
      <span class="badge indigo">${mine} on your dashboard</span>
      <div class="spacer"></div>
      <button class="btn ghost" id="back-to-dashboard">Back to my dashboard</button>
    </div>

    <div class="grid cols-3">
      ${data.courses.map((course) => `
        <div class="card">
          <div class="card-head">
            <div>
              <h2>${esc(course.name)}</h2>
              <p>${esc(course.subject)} &middot; ${esc(course.level)} &middot; ${esc(course.teacherName)}</p>
            </div>
            ${course.enrolled ? '<span class="badge green">You are in</span>'
              : course.requested ? '<span class="badge amber">Requested</span>' : ''}
          </div>
          <div class="card-body">
            <div class="course-meta">
              <div><div class="k">Room</div><div class="v">${esc(course.room)}</div></div>
              <div><div class="k">Weekly slot</div><div class="v">${esc(course.schedule)}</div></div>
              <div><div class="k">Monthly fee</div><div class="v">${fmtEGP(course.feeEGP)}</div></div>
              <div><div class="k">Seats</div><div class="v">${course.students} / ${course.capacity || '—'}</div></div>
            </div>
            <div class="qr-actions" style="margin-top:16px">
              ${course.enrolled
                ? '<span class="muted small">Already on your dashboard.</span>'
                : course.requested
                  ? '<span class="muted small">Asked. The secretary checks the seats; it appears on your dashboard once she accepts.</span>'
                  : `<button class="btn" data-ask="${course.id}" data-name="${esc(course.name)}" data-fee="${course.feeEGP}">Ask to join</button>`}
            </div>
          </div>
        </div>`).join('')}
    </div>`;

  const back = $('#back-to-dashboard');
  if (back) back.addEventListener('click', () => { location.hash = '#/student'; });

  $$('[data-ask]').forEach((button) => {
    button.addEventListener('click', () => {
      const name = button.dataset.name;
      const fee = Number(button.dataset.fee);
      openModal({
        title: 'Ask to join this course',
        subtitle: `${name} costs ${fmtEGP(fee)} a month.`,
        submitLabel: 'Send the request',
        body: `
          <p>The request goes to the front desk. The secretary checks whether the room has a seat
          left, accepts you, and takes the fee. The course then appears on your dashboard with its
          sessions and attendance.</p>`,
        onSubmit: async () => {
          await api('/api/student/enrollments', { method: 'POST', body: { courseId: button.dataset.ask } });
          toast('Request sent. Pay the fee at the desk.', 'success');
          await renderStudentCourses();
        },
      });
    });
  });
}

// ---------------------------------------------------------------------------
// Notifications to parents
// A message is never sent from here without being previewed first: the preview
// shows the exact address and the exact words, and Send is a separate action.
// The log is the record of what left, to whom, by which channel and when.
// ---------------------------------------------------------------------------
async function renderNotifications() {
  const [log, { students }, sessionsData] = await Promise.all([
    api('/api/notifications'),
    api('/api/students'),
    api('/api/sessions'),
  ]);
  const sessions = sessionsData.sessions;

  $('#view').innerHTML = `
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Write to a parent</h2>
          <p>Pick the message, look at it, then send it. The parent's phone and email come from the student record.</p>
        </div>
        <span class="badge grey">${log.count} in the log</span>
      </div>
      <div class="card-body">
        <div class="form-grid">
          <div class="field"><label>Message</label>
            <select class="input" id="n-kind">
              <option value="absence">Absence notice</option>
              <option value="monthly">Monthly report</option>
              <option value="custom">A note</option>
            </select>
          </div>
          <div class="field"><label>Student</label>
            <select class="input" id="n-student">
              ${students.map((s) => `<option value="${s.id}">${esc(s.name)} — ${esc(s.code)}</option>`).join('')}
            </select>
          </div>
          <div class="field" id="n-session-field"><label>Session (for an absence)</label>
            <select class="input" id="n-session">
              ${sessions.slice(0, 20).map((s) => `<option value="${s.id}">${esc(fmtDayFull(s.date))} ${esc(s.startTime)} — ${esc(s.courseName)}</option>`).join('')}
            </select>
          </div>
          <div class="field" id="n-month-field" style="display:none"><label>Month (for the monthly report)</label>
            <input class="input" type="month" id="n-month" value="${new Date().toISOString().slice(0, 7)}">
          </div>
          <div class="field" id="n-note-field" style="display:none"><label>The note</label>
            <input class="input" id="n-note" placeholder="Please come to the desk about the fee">
          </div>
          <div class="field"><label>Send by</label>
            <select class="input" id="n-channel">
              <option value="sms">SMS to the parent phone</option>
              <option value="email">Email to the parent address</option>
            </select>
          </div>
        </div>
        <div class="qr-actions" style="margin-top:14px">
          <button class="btn" id="n-preview">Preview the message</button>
          <span class="muted small">Nothing is sent until you press Send in the preview.</span>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div><h2>What was sent to parents</h2><p>Every message, with its channel, its address and its state.</p></div>
      </div>
      <div class="card-body tight">
        <table>
          <thead><tr><th>Student</th><th>Channel</th><th>To</th><th>Message</th><th>State</th><th>When</th><th>By</th></tr></thead>
          <tbody>
            ${log.notifications.length ? log.notifications.map((row) => `
              <tr>
                <td><strong>${esc(row.studentName)}</strong><span class="sub">${esc(row.studentCode)}</span></td>
                <td><span class="badge ${row.channel === 'email' ? 'indigo' : 'grey'}">${esc(row.channel)}</span></td>
                <td class="mono small">${esc(row.to)}</td>
                <td>${esc(row.subject)}<span class="sub">${esc(row.kind)}</span></td>
                <td>${row.status === 'queued' ? '<span class="badge amber">Queued for the outbox</span>' : `<span class="badge grey">${esc(row.status)}</span>`}</td>
                <td class="muted small">${fmtDateTime(row.queuedAt)}</td>
                <td class="muted small">${esc(row.createdBy)}</td>
              </tr>`).join('') : '<tr><td colspan="7" class="empty">Nothing has been sent to a parent yet.</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="card-body">
        <div class="note-line" style="margin-top:0">
          No SMS or email gateway is configured in this demo, so a sent message is recorded as
          <strong>queued for the outbox</strong>: the row holds exactly what a gateway would receive. The system
          never claims a delivery it did not make.
        </div>
      </div>
    </div>`;

  const kind = $('#n-kind');
  const sync = () => {
    $('#n-session-field').style.display = kind.value === 'absence' ? '' : 'none';
    $('#n-month-field').style.display = kind.value === 'monthly' ? '' : 'none';
    $('#n-note-field').style.display = kind.value === 'custom' ? '' : 'none';
  };
  kind.addEventListener('change', sync);
  sync();

  $('#n-preview').addEventListener('click', async () => {
    const body = {
      studentId: $('#n-student').value,
      kind: kind.value,
      channel: $('#n-channel').value,
      sessionId: kind.value === 'absence' ? $('#n-session').value : undefined,
      month: kind.value === 'monthly' ? $('#n-month').value : undefined,
      note: kind.value === 'custom' ? $('#n-note').value : undefined,
    };
    try {
      const preview = await api('/api/notifications/preview', { method: 'POST', body });
      openModal({
        title: 'Preview: what the parent will get',
        subtitle: `${preview.channel === 'email' ? 'Email to' : 'SMS to'} ${preview.to || '(no address on file)'}`,
        submitLabel: 'Send now',
        body: `
          ${preview.missing ? '<p class="form-error show">This student has no parent address for that channel, so it cannot be sent.</p>' : ''}
          <div class="field"><label>To</label><input class="input" value="${esc(preview.to || '')}" readonly></div>
          <div class="field"><label>Subject</label><input class="input" value="${esc(preview.subject)}" readonly></div>
          <pre class="report-text">${esc(preview.body)}</pre>`,
        onSubmit: async () => {
          if (preview.missing) throw new Error('There is no address to send to.');
          await api('/api/notifications', { method: 'POST', body });
          toast('Message queued for the outbox and logged.', 'success');
          await renderNotifications();
        },
      });
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

// ---------------------------------------------------------------------------
// Reports
// A date range decides what counts. The manager and the secretary see the whole
// centre; a teacher sees their own courses, and the server enforces that, not
// the screen. Print and CSV both come from what the screen already has.
// ---------------------------------------------------------------------------
async function renderReports() {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  const { courses } = await api('/api/courses');
  const range = { from: monthStart, to: today, courseId: '' };

  const load = async () => {
    const query = new URLSearchParams({ from: range.from, to: range.to });
    if (range.courseId) query.set('courseId', range.courseId);
    const data = await api(`/api/reports?${query.toString()}`);
    state.report = data;
    const t = data.totals;
    $('#report-body').innerHTML = `
      <div class="grid cols-4">
        ${statCard({ label: 'Sessions', value: t.sessions, foot: `${esc(data.from)} to ${esc(data.to)}` })}
        ${statCard({ label: 'Attendance', value: `${t.rate}%`, foot: `${t.present} check-ins of ${t.expected}`, tone: t.rate >= 75 ? 'green' : 'amber' })}
        ${statCard({ label: 'Collected', value: money(t.collectedEGP), unit: 'EGP', foot: 'Approved payments in the range', tone: 'green' })}
        ${statCard({ label: 'Students', value: t.students, foot: data.scope === 'my-courses' ? 'My courses only' : 'Whole centre' })}
      </div>

      <div class="card" style="margin-top:16px">
        <div class="card-head">
          <div><h2>Per student</h2><p>Attendance in the range, and what was paid.</p></div>
          <span class="badge grey">${data.students.length} rows</span>
        </div>
        <div class="card-body tight">
          <table>
            <thead><tr><th>Student</th><th>Sessions</th><th>Present</th><th>Absent</th><th>Rate</th><th>Collected</th>${state.user.role === 'teacher' ? '' : '<th>Still due</th>'}</tr></thead>
            <tbody>
              ${data.students.length ? data.students.map((row) => `
                <tr>
                  <td><strong>${esc(row.name)}</strong><span class="sub">${esc(row.code)} &middot; ${esc(row.grade)}</span></td>
                  <td>${row.sessions}</td>
                  <td>${row.present}</td>
                  <td>${row.absent}</td>
                  <td><span class="badge ${row.rate >= 75 ? 'green' : row.rate >= 50 ? 'amber' : 'red'}">${row.rate}%</span></td>
                  <td>${fmtEGP(row.collectedEGP)}</td>
                  ${state.user.role === 'teacher' ? '' : `<td>${fmtEGP(row.outstandingEGP)}</td>`}
                </tr>`).join('') : '<tr><td colspan="7" class="empty">Nothing in this range.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card" style="margin-top:16px">
        <div class="card-head"><div><h2>Per course</h2><p>The same range, course by course.</p></div></div>
        <div class="card-body tight">
          <table>
            <thead><tr><th>Course</th><th>Teacher</th><th>Sessions</th><th>Present</th><th>Rate</th><th>Collected</th></tr></thead>
            <tbody>
              ${data.byCourse.map((row) => `
                <tr>
                  <td><strong>${esc(row.name)}</strong></td>
                  <td>${esc(row.teacherName)}</td>
                  <td>${row.sessions}</td>
                  <td>${row.present} / ${row.expected}</td>
                  <td><span class="badge ${row.rate >= 75 ? 'green' : 'amber'}">${row.rate}%</span></td>
                  <td>${fmtEGP(row.collectedEGP)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  };

  $('#view').innerHTML = `
    <div class="toolbar">
      <div class="field" style="margin:0"><label>From</label><input class="input" type="date" id="report-from" value="${monthStart}"></div>
      <div class="field" style="margin:0"><label>To</label><input class="input" type="date" id="report-to" value="${today}"></div>
      <div class="field" style="margin:0"><label>Course</label>
        <select class="input" id="report-course">
          <option value="">All courses</option>
          ${courses.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}
        </select>
      </div>
      <div class="spacer"></div>
      <button class="btn" id="report-run">Run report</button>
      <button class="btn ghost" id="report-print">Print</button>
      <button class="btn ghost" id="report-csv">Export CSV</button>
    </div>
    <div id="report-body"></div>
    ${state.user.role === 'teacher' ? '' : `
    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div><h2>Monthly report for a parent</h2><p>Attendance, absences and the fee position for one student, in a form you can read over the phone or send.</p></div>
      </div>
      <div class="card-body">
        <div class="toolbar" style="margin:0">
          <div class="field" style="margin:0"><label>Student</label><select class="input" id="parent-student"></select></div>
          <div class="field" style="margin:0"><label>Month</label><input class="input" type="month" id="parent-month" value="${today.slice(0, 7)}"></div>
          <div class="spacer"></div>
          <button class="btn" id="parent-open">Open report</button>
        </div>
      </div>
    </div>`}`;

  $('#report-run').addEventListener('click', async () => {
    range.from = $('#report-from').value;
    range.to = $('#report-to').value;
    range.courseId = $('#report-course').value;
    try { await load(); } catch (error) { toast(error.message, 'error'); }
  });
  $('#report-print').addEventListener('click', () => window.print());
  $('#report-csv').addEventListener('click', () => {
    const data = state.report;
    if (!data) return;
    const rows = [['Code', 'Name', 'Grade', 'Sessions', 'Present', 'Absent', 'Rate %', 'Collected EGP', 'Still due EGP']];
    for (const row of data.students) rows.push([row.code, row.name, row.grade, row.sessions, row.present, row.absent, row.rate, row.collectedEGP, row.outstandingEGP]);
    const csv = rows.map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `report-${data.from}-to-${data.to}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast('CSV downloaded.', 'success');
  });

  await load();

  const picker = $('#parent-student');
  if (picker) {
    const { students } = await api('/api/students');
    picker.innerHTML = students.map((s) => `<option value="${s.id}">${esc(s.name)} — ${esc(s.code)}</option>`).join('');
    $('#parent-open').addEventListener('click', async () => {
      try {
        const report = await api(`/api/reports/parent/${picker.value}?month=${$('#parent-month').value}`);
        openModal({
          title: `Monthly report: ${report.student.name}`,
          subtitle: `${report.student.parentName} - ${report.student.parentPhone}`,
          submitLabel: 'Close',
          body: `
            <div class="fee-strip">
              <div class="cell"><div class="k">Sessions</div><div class="v">${report.attendance.sessions}</div></div>
              <div class="cell"><div class="k">Attended</div><div class="v">${report.attendance.present}</div></div>
              <div class="cell"><div class="k">Absent</div><div class="v">${report.attendance.absent}</div></div>
              <div class="cell"><div class="k">Rate</div><div class="v">${report.attendance.rate}%</div></div>
            </div>
            <pre class="report-text">${esc(report.text)}</pre>`,
          onSubmit: async () => {},
        });
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Expenses and profit (manager only)
// Requirement 6.5: profit is revenue minus rent, electricity, water,
// maintenance and salaries. Revenue is the approved payments; the costs are
// recorded here, by category, and the difference is the profit. The payments
// the teachers make to the centre are income, not a cost, and are kept apart.
// ---------------------------------------------------------------------------
async function renderFinance() {
  const [summary, expensesData] = await Promise.all([api('/api/finance/summary'), api('/api/expenses')]);
  const f = summary.finance;
  const maxCategory = Math.max(1, ...Object.values(f.byCategory));

  $('#view').innerHTML = `
    <div class="grid cols-4">
      ${statCard({ label: `Revenue, ${esc(summary.month)}`, value: money(f.revenueEGP), unit: 'EGP', foot: 'Approved student payments', tone: 'green' })}
      ${statCard({ label: 'Centre expenses', value: money(f.expensesEGP), unit: 'EGP', foot: `${f.entries} recorded cost${f.entries === 1 ? '' : 's'}`, tone: 'amber' })}
      ${statCard({ label: 'Profit', value: money(f.profitEGP), unit: 'EGP', foot: `${f.marginPercent}% of revenue kept`, tone: f.profitEGP >= 0 ? 'green' : 'red' })}
      ${statCard({ label: 'Year so far', value: money(summary.year.profitEGP), unit: 'EGP', foot: `${money(summary.year.revenueEGP)} in, ${money(summary.year.expensesEGP)} out` })}
    </div>

    <div class="grid cols-2" style="margin-top:16px">
      <div class="card">
        <div class="card-head">
          <div><h2>Where the money went</h2><p>This month, by the categories in the requirements document.</p></div>
          <span class="badge grey">${fmtEGP(f.expensesEGP)}</span>
        </div>
        <div class="card-body">
          <table>
            <thead><tr><th>Category</th><th>Amount</th><th style="width:45%">Share</th></tr></thead>
            <tbody>
              ${Object.entries(f.byCategory).map(([category, amount]) => `
                <tr>
                  <td><strong>${esc(category)}</strong></td>
                  <td>${fmtEGP(amount)}</td>
                  <td><div class="split-bar" style="height:8px"><div class="seg red" style="width:${Math.round((amount / maxCategory) * 100)}%"></div></div></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><h2>Month by month</h2><p>Revenue, expenses and profit for the months on file.</p></div>
        </div>
        <div class="card-body">
          <table>
            <thead><tr><th>Month</th><th>Revenue</th><th>Expenses</th><th>Profit</th></tr></thead>
            <tbody>
              ${summary.series.length ? summary.series.map((row) => `
                <tr>
                  <td><strong>${esc(row.month)}</strong></td>
                  <td>${fmtEGP(row.revenueEGP)}</td>
                  <td>${fmtEGP(row.expensesEGP)}</td>
                  <td><strong>${fmtEGP(row.profitEGP)}</strong></td>
                </tr>`).join('') : '<tr><td colspan="4" class="empty">No month has any money recorded yet.</td></tr>'}
            </tbody>
          </table>
          <div class="note-line">
            The payments teachers make to the centre are <strong>income</strong> for the centre, not a cost, so they are
            not in this table: they are on the Payments screen, under "money the teachers paid the centre".
          </div>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head">
        <div><h2>Costs recorded, ${esc(expensesData.month)}</h2><p>Rent, electricity, water, maintenance, salaries: the costs the profit line is calculated from.</p></div>
        <button class="btn" id="add-expense">+ Record an expense</button>
      </div>
      <div class="card-body tight">
        <table>
          <thead><tr><th>Category</th><th>Amount</th><th>Spent</th><th>Note</th><th>Recorded by</th><th></th></tr></thead>
          <tbody>
            ${expensesData.expenses.length ? expensesData.expenses.map((row) => `
              <tr>
                <td><span class="badge grey">${esc(row.category)}</span></td>
                <td><strong>${fmtEGP(row.amountEGP)}</strong></td>
                <td>${fmtDateTime(row.spentAt)}</td>
                <td class="muted small">${esc(row.note)}</td>
                <td class="muted small">${esc(row.recordedBy)}</td>
                <td>
                  <button class="btn ghost small" data-edit-expense="${row.id}">Edit</button>
                  <button class="btn danger small" data-delete-expense="${row.id}">Delete</button>
                </td>
              </tr>`).join('') : '<tr><td colspan="6" class="empty">No cost recorded for this month.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;

  const openExpense = (row) => openModal({
    title: row ? 'Correct an expense' : 'Record an expense',
    subtitle: 'This is a cost to the centre, not money coming in.',
    submitLabel: row ? 'Save' : 'Record',
    body: `
      <div class="form-grid">
        <div class="field"><label>Category</label>
          <select class="input" name="category">
            ${expensesData.categories.map((category) => `<option value="${category}" ${row && row.category === category ? 'selected' : ''}>${esc(category)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Amount (EGP)</label><input class="input" name="amountEGP" type="number" min="1" value="${row ? row.amountEGP : ''}" required></div>
        <div class="field full"><label>Note (optional)</label><input class="input" name="note" value="${row ? esc(row.note) : ''}" placeholder="December electricity bill"></div>
      </div>`,
    onSubmit: async (form) => {
      const data = Object.fromEntries(form.entries());
      if (row) await api(`/api/expenses/${row.id}`, { method: 'PUT', body: { category: data.category, amountEGP: Number(data.amountEGP), note: data.note } });
      else await api('/api/expenses', { method: 'POST', body: { category: data.category, amountEGP: Number(data.amountEGP), note: data.note } });
      toast(row ? 'Expense corrected.' : 'Expense recorded.', 'success');
      await renderFinance();
    },
  });

  $('#add-expense').addEventListener('click', () => openExpense(null));
  $$('[data-edit-expense]').forEach((button) => {
    button.addEventListener('click', () => openExpense(expensesData.expenses.find((row) => row.id === button.dataset.editExpense)));
  });
  $$('[data-delete-expense]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!confirm('Delete this expense?')) return;
      try {
        await api(`/api/expenses/${button.dataset.deleteExpense}`, { method: 'DELETE' });
        toast('Expense deleted.');
        await renderFinance();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Staff and accounts (manager only)
// Every role signs in with an account row, so hiring a secretary, changing a
// role, switching an account off or resetting a password all happen here.
// ---------------------------------------------------------------------------
async function renderStaff() {
  const [{ users, counts, roles }, { students }] = await Promise.all([api('/api/users'), api('/api/students')]);
  const roleTone = { manager: 'indigo', secretary: 'green', teacher: 'amber', student: 'grey' };

  $('#view').innerHTML = `
    <div class="grid cols-4">
      ${roles.map((role) => `
        <div class="stat">
          <div class="accent"></div>
          <div class="label">${esc(role[0].toUpperCase() + role.slice(1))}s</div>
          <div class="value">${counts[role] || 0}</div>
          <div class="foot">${role === 'student' ? 'One login per student' : role === 'manager' ? 'Approves the money' : role === 'secretary' ? 'Front desk' : 'Teaching accounts'}</div>
        </div>`).join('')}
    </div>

    <div class="toolbar" style="margin-top:16px">
      <div class="search">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
        <input class="input" id="user-search" placeholder="Search by name or email">
      </div>
      <span class="badge grey" id="user-count">${users.length} accounts</span>
      <div class="spacer"></div>
      <button class="btn" id="add-user">+ New account</button>
    </div>

    <div class="card">
      <div class="card-body tight">
        <table>
          <thead><tr><th>Account</th><th>Role</th><th>State</th><th>Since</th><th></th></tr></thead>
          <tbody id="users-body">${users.map((user) => userRow(user, roleTone)).join('')}</tbody>
        </table>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-body">
        <strong>Why the roles matter.</strong> Only a manager approves a payment and manages accounts; only the
        secretary issues a QR code and decides a course request; a teacher sees their own classes and their own
        money; a student sees only their own record. Every check is on the server, so hiding a button is not the
        control.
      </div>
    </div>`;

  const bind = () => {
    $$('[data-edit-user]').forEach((button) => {
      button.addEventListener('click', () => {
        const user = users.find((u) => u.id === button.dataset.editUser);
        openModal({
          title: `Edit ${user.name}`,
          subtitle: 'Changing the role changes which screens open for this account.',
          submitLabel: 'Save account',
          body: `
            <div class="form-grid">
              <div class="field"><label>Name</label><input class="input" name="name" value="${esc(user.name)}" required></div>
              <div class="field"><label>Email</label><input class="input" name="email" type="email" value="${esc(user.email)}" required></div>
              <div class="field"><label>Role</label>
                <select class="input" name="role">
                  ${roles.map((role) => `<option value="${role}" ${role === user.role ? 'selected' : ''}>${esc(role)}</option>`).join('')}
                </select>
              </div>
              <div class="field"><label>State</label>
                <select class="input" name="active">
                  <option value="true" ${user.active ? 'selected' : ''}>Active</option>
                  <option value="false" ${!user.active ? 'selected' : ''}>Switched off</option>
                </select>
              </div>
            </div>`,
          onSubmit: async (form) => {
            const data = Object.fromEntries(form.entries());
            await api(`/api/users/${user.id}`, {
              method: 'PUT',
              body: { name: data.name, email: data.email, role: data.role, active: data.active === 'true' },
            });
            toast('Account updated.', 'success');
            await renderStaff();
          },
        });
      });
    });

    $$('[data-reset-user]').forEach((button) => {
      button.addEventListener('click', async () => {
        const user = users.find((u) => u.id === button.dataset.resetUser);
        if (!confirm(`Set a new password for ${user.name}? Their open sessions end.`)) return;
        try {
          const result = await api(`/api/users/${user.id}/password`, { method: 'POST', body: {} });
          showSecret(`New password for ${user.name}`, result.user.email, result.password);
          await renderStaff();
        } catch (error) {
          toast(error.message, 'error');
        }
      });
    });

    $$('[data-delete-user]').forEach((button) => {
      button.addEventListener('click', async () => {
        const user = users.find((u) => u.id === button.dataset.deleteUser);
        if (!confirm(`Delete the account of ${user.name}? The record behind it stays.`)) return;
        try {
          await api(`/api/users/${user.id}`, { method: 'DELETE' });
          toast('Account deleted.');
          await renderStaff();
        } catch (error) {
          toast(error.message, 'error');
        }
      });
    });
  };
  bind();

  const search = $('#user-search');
  search.addEventListener('input', () => {
    const term = search.value.trim().toLowerCase();
    const filtered = users.filter((u) => `${u.name} ${u.email} ${u.role} ${u.studentCode || ''}`.toLowerCase().includes(term));
    $('#users-body').innerHTML = filtered.length
      ? filtered.map((user) => userRow(user, roleTone)).join('')
      : '<tr><td colspan="5" class="empty">No account matches that search.</td></tr>';
    $('#user-count').textContent = `${filtered.length} of ${users.length} accounts`;
    bind();
  });

  $('#add-user').addEventListener('click', () => {
    openModal({
      title: 'New account',
      subtitle: 'Leave the password empty and the system makes one you can hand over.',
      submitLabel: 'Create account',
      body: `
        <div class="form-grid">
          <div class="field full"><label>Full name</label><input class="input" name="name" required></div>
          <div class="field"><label>Email</label><input class="input" name="email" type="email" required></div>
          <div class="field"><label>Role</label>
            <select class="input" name="role" id="new-role">
              ${roles.map((role) => `<option value="${role}">${esc(role)}</option>`).join('')}
            </select>
          </div>
          <div class="field full" id="student-pick" style="display:none">
            <label>Student record (for a student account)</label>
            <select class="input" name="studentId">
              ${students.map((s) => `<option value="${s.id}">${esc(s.name)} — ${esc(s.code)}</option>`).join('')}
            </select>
          </div>
          <div class="field full"><label>Password (optional)</label><input class="input" name="password" placeholder="Leave empty to generate one"></div>
        </div>`,
      onSubmit: async (form) => {
        const data = Object.fromEntries(form.entries());
        const result = await api('/api/users', {
          method: 'POST',
          body: { name: data.name, email: data.email, role: data.role, studentId: data.studentId, password: data.password },
        });
        showSecret('Account created', result.user.email, result.password);
        await renderStaff();
      },
    });
    const role = $('#new-role');
    role.addEventListener('change', () => {
      $('#student-pick').style.display = role.value === 'student' ? '' : 'none';
    });
  });
}

function userRow(user, roleTone) {
  return `
    <tr>
      <td>
        <strong>${esc(user.name)}</strong>
        <span class="sub">${esc(user.email)}${user.studentCode ? ` &middot; ${esc(user.studentCode)}` : ''}</span>
      </td>
      <td><span class="badge ${roleTone[user.role] || 'grey'}">${esc(user.role)}</span></td>
      <td>${user.active ? '<span class="badge green">Active</span>' : '<span class="badge red">Switched off</span>'}</td>
      <td class="muted small">${user.createdAt ? fmtDateTime(user.createdAt) : '—'}</td>
      <td>
        <button class="btn ghost small" data-edit-user="${user.id}">Edit</button>
        <button class="btn ghost small" data-reset-user="${user.id}">Reset password</button>
        <button class="btn danger small" data-delete-user="${user.id}">Delete</button>
      </td>
    </tr>`;
}

// A password shown once, for the manager to hand to the person. It is never
// readable again: only its hash is stored.
function showSecret(title, email, password) {
  openModal({
    title,
    subtitle: 'Write this down now: the system stores only a hash, so it cannot show it again.',
    submitLabel: 'Done',
    body: `
      <div class="field"><label>Email</label><input class="input" value="${esc(email)}" readonly></div>
      <div class="field"><label>Password</label><input class="input" value="${esc(password || '(unchanged)')}" readonly></div>
      <p class="muted small">The person signs in with the role that matches this account, then can ask the desk for a new password at any time.</p>`,
    onSubmit: async () => {},
  });
}

// ---------------------------------------------------------------------------
// Courses for the staff
// The manager creates and edits courses, sets the fee and the capacity, assigns
// the teacher and can switch a course off; the desk and the teacher see the
// list. A course with students or sessions is switched off rather than deleted,
// so the records behind it stay readable.
// ---------------------------------------------------------------------------
async function renderStaffCourses() {
  const [{ courses }, { users }] = await Promise.all([
    api('/api/courses'),
    state.user.role === 'manager' ? api('/api/users?role=teacher') : Promise.resolve({ users: [] }),
  ]);
  const teachers = users;
  const isManager = state.user.role === 'manager';

  const openCourse = (course) => {
    openModal({
      title: course ? `Edit ${course.name}` : 'New course',
      subtitle: 'The fee, the capacity and the teacher are the manager\'s decision.',
      submitLabel: course ? 'Save course' : 'Create course',
      body: `
        <div class="form-grid">
          <div class="field full"><label>Name</label><input class="input" name="name" value="${course ? esc(course.name) : ''}" required></div>
          <div class="field"><label>Subject</label><input class="input" name="subject" value="${course ? esc(course.subject) : ''}" required></div>
          <div class="field"><label>Level</label><input class="input" name="level" value="${course ? esc(course.level) : ''}" placeholder="Grade 12" required></div>
          <div class="field"><label>Teacher</label>
            <select class="input" name="teacherId">
              ${teachers.map((t) => `<option value="${t.id}" ${course && course.teacherId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Room</label><input class="input" name="room" value="${course ? esc(course.room) : ''}" required></div>
          <div class="field"><label>Weekly slot</label><input class="input" name="schedule" value="${course ? esc(course.schedule) : ''}" placeholder="Sat &amp; Tue, 10:00"></div>
          <div class="field"><label>Monthly fee (EGP)</label><input class="input" name="feeEGP" type="number" min="1" value="${course ? course.feeEGP : 600}" required></div>
          <div class="field"><label>Seats</label><input class="input" name="capacity" type="number" min="1" value="${course ? course.capacity : 20}"></div>
          <div class="field"><label>Centre share (%)</label><input class="input" name="centerSharePercent" type="number" min="0" max="100" value="${course ? course.centerSharePercent : 30}"></div>
        </div>`,
      onSubmit: async (form) => {
        const data = Object.fromEntries(form.entries());
        const body = {
          name: data.name,
          subject: data.subject,
          level: data.level,
          teacherId: data.teacherId,
          room: data.room,
          schedule: data.schedule,
          feeEGP: Number(data.feeEGP),
          capacity: Number(data.capacity),
          centerSharePercent: Number(data.centerSharePercent),
        };
        if (course) await api(`/api/courses/${course.id}`, { method: 'PUT', body });
        else await api('/api/courses', { method: 'POST', body });
        toast(course ? 'Course saved.' : 'Course created.', 'success');
        await renderStaffCourses();
      },
    });
  };

  $('#view').innerHTML = `
    <div class="toolbar">
      <span class="badge grey">${courses.length} courses</span>
      <div class="spacer"></div>
      ${isManager ? '<button class="btn" id="new-course">+ New course</button>' : ''}
    </div>
    <div class="card">
      <div class="card-body tight">
        <table>
          <thead><tr><th>Course</th><th>Teacher</th><th>Room</th><th>Weekly slot</th><th>Fee</th><th>Seats</th><th></th></tr></thead>
          <tbody>
            ${courses.length ? courses.map((course) => `
              <tr>
                <td><strong>${esc(course.name)}</strong><span class="sub">${esc(course.subject)} &middot; ${esc(course.level)}</span></td>
                <td>${esc(course.teacherName)}</td>
                <td>${esc(course.room)}</td>
                <td>${esc(course.schedule || '—')}</td>
                <td>${fmtEGP(course.feeEGP)}</td>
                <td>${course.students} / ${course.capacity}</td>
                <td>
                  <button class="btn ghost small" data-class-list="${course.id}">Students</button>
                  ${isManager ? `<button class="btn ghost small" data-edit-course="${course.id}">Edit</button>
                  <button class="btn ghost small" data-toggle-course="${course.id}" data-active="${course.active ? '1' : '0'}">${course.active ? 'Switch off' : 'Switch on'}</button>
                  <button class="btn danger small" data-delete-course="${course.id}">Delete</button>` : ''}
                </td>
              </tr>`).join('') : '<tr><td colspan="8" class="empty">No course yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;

  // The class list is open to everyone who works at the desk or teaches: the
  // teacher manages the students in their own courses, the secretary in all.
  $$('[data-class-list]').forEach((button) => {
    button.addEventListener('click', () => openClassList(courses.find((c) => c.id === button.dataset.classList)));
  });

  if (!isManager) return;
  $('#new-course').addEventListener('click', () => openCourse(null));
  $$('[data-edit-course]').forEach((button) => {
    button.addEventListener('click', () => openCourse(courses.find((c) => c.id === button.dataset.editCourse)));
  });
  $$('[data-toggle-course]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        await api(`/api/courses/${button.dataset.toggleCourse}`, { method: 'PUT', body: { active: button.dataset.active !== '1' } });
        toast('Course updated.');
        await renderStaffCourses();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
  $$('[data-delete-course]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!confirm('Delete this course? A course with students or sessions cannot be deleted.')) return;
      try {
        await api(`/api/courses/${button.dataset.deleteCourse}`, { method: 'DELETE' });
        toast('Course deleted.');
        await renderStaffCourses();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
}

// The class list of one course: who is in it, and who could still be added.
// This is the teacher's own tool on their own course. It is not the course
// request: a request that is waiting for the secretary shows up here as waiting
// and cannot be taken from this screen.
async function openClassList(course) {
  const { course: info, students, candidates } = await api(`/api/courses/${course.id}/students`);
  const canManage = ['teacher', 'secretary'].includes(state.user.role);
  const body = `
    <div class="stack">
      <p class="muted small">${esc(info.room || 'Room to be set')} &middot; ${info.enrolled} of ${info.capacity} seats taken${info.full ? ' &middot; full' : ''}</p>
      <table>
        <thead><tr><th>Student</th><th>Code</th><th>Grade</th>${canManage ? '<th></th>' : ''}</tr></thead>
        <tbody>
          ${students.length ? students.map((s) => `<tr>
            <td>${esc(s.name)}</td>
            <td>${esc(s.code)}</td>
            <td>${esc(s.grade)}</td>
            ${canManage ? `<td><button type="button" class="btn ghost small" data-remove-student="${s.id}">Remove</button></td>` : ''}
          </tr>`).join('') : `<tr><td colspan="${canManage ? 4 : 3}" class="empty">Nobody in this course yet.</td></tr>`}
        </tbody>
      </table>
      ${canManage ? `
      <div class="field">
        <label>Add a registered student</label>
        <select class="input" name="studentId">
          <option value="">Pick a student</option>
          ${candidates.map((c) => `<option value="${c.id}" ${c.waiting ? 'disabled' : ''}>${esc(c.name)} (${esc(c.code)})${c.waiting ? ' - waiting for the secretary' : ''}</option>`).join('')}
        </select>
        <p class="hint">A student who has asked for this course is waiting for the secretary; she decides that one.</p>
      </div>` : ''}
    </div>`;
  openModal({
    title: `Class list - ${info.name}`,
    subtitle: canManage
      ? 'Adding a student here is the class list, not the course request.'
      : 'Read only: the teacher and the secretary keep this list.',
    body,
    submitLabel: canManage ? 'Add student' : 'Close',
    onSubmit: async (form) => {
      if (!canManage) return;
      const studentId = String(form.get('studentId') || '');
      if (!studentId) throw new Error('Pick a student first.');
      await api(`/api/courses/${course.id}/students`, { method: 'POST', body: { studentId } });
      toast('Student added to the course.', 'success');
      await renderStaffCourses();
      setTimeout(() => openClassList(course), 0);
    },
  });
  $$('[data-remove-student]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!confirm('Take this student out of the course?')) return;
      try {
        await api(`/api/courses/${course.id}/students/${button.dataset.removeStudent}`, { method: 'DELETE' });
        toast('Student removed from the course.');
        await renderStaffCourses();
        await openClassList(course);
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
}

// One student's attendance over time. The system keeps attendance, not marks,
// so this screen says so instead of showing a grade it does not have.
async function openPerformance(student) {
  const data = await api(`/api/students/${student.id}/performance`);
  const overall = data.overall;
  const bar = (percent) => `<span class="pbar"><span style="width:${percent === null ? 0 : Math.max(percent, 2)}%"></span></span>`;
  const shortDateOf = (date) => new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const monthLabel = (month) => {
    const [year, m] = month.split('-');
    return new Date(Number(year), Number(m) - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  };
  openModal({
    title: `Attendance - ${data.student.name}`,
    subtitle: `${data.student.code} - ${data.student.grade}`,
    submitLabel: 'Close',
    wide: true,
    body: `
      <div class="stack">
        <p class="perf-line">
          <strong>${overall.percent === null ? 'No session yet' : `${overall.percent}% attendance`}</strong>
          <span class="sub">attended ${overall.attended} of ${overall.sessions} sessions held &middot; ${overall.missed} missed</span>
        </p>
        <table>
          <thead><tr><th>Course</th><th>Teacher</th><th>Sessions</th><th>Attended</th><th>Missed</th><th>Attendance</th></tr></thead>
          <tbody>
            ${data.byCourse.length ? data.byCourse.map((row) => `<tr>
              <td>${esc(row.name)}</td>
              <td>${esc(row.teacherName)}</td>
              <td>${row.sessions}</td>
              <td>${row.attended}</td>
              <td>${row.missed}</td>
              <td>${row.percent === null ? '-' : `${row.percent}%`} ${bar(row.percent)}</td>
            </tr>`).join('') : '<tr><td colspan="6" class="empty">Not in a course yet.</td></tr>'}
          </tbody>
        </table>
        <div>
          <p class="muted small">Month by month</p>
          ${data.monthly.map((row) => `<div class="bar-row">
            <span class="bar-label">${monthLabel(row.month)}</span>
            ${bar(row.percent)}
            <span class="bar-value">${row.sessions ? `${row.attended}/${row.sessions}` : 'no session'}</span>
          </div>`).join('')}
        </div>
        <div>
          <p class="muted small">Recent sessions</p>
          <table>
            <thead><tr><th>Date</th><th>Course</th><th>Topic</th><th></th></tr></thead>
            <tbody>
              ${data.recent.length ? data.recent.slice(0, 4).map((row) => `<tr>
                <td class="nowrap">${esc(shortDateOf(row.date))} <span class="sub">${esc(row.startTime)}</span></td>
                <td>${esc(row.courseName)}</td>
                <td>${esc(row.topic || '-')}</td>
                <td>${row.attended ? '<span class="badge green">attended</span>' : '<span class="badge grey">missed</span>'}</td>
              </tr>`).join('') : '<tr><td colspan="4" class="empty">No session held yet.</td></tr>'}
            </tbody>
          </table>
        </div>
        <p class="hint">${esc(data.note)}</p>
      </div>`,
    onSubmit: async () => {},
  });
}

// The week as a grid: the repeating course slots, with the dated sessions on top.
async function renderSchedule() {
  const { days, weekStart, weekEnd, scope } = await api('/api/schedule/weekly');
  const shortDate = (date) => new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const entries = days.reduce((total, day) => total + day.items.length, 0);
  $('#view').innerHTML = `
    <div class="toolbar">
      <span class="badge grey">${entries} ${entries === 1 ? 'entry' : 'entries'} this week</span>
      ${scope === 'my-courses' ? '<span class="badge indigo">My courses only</span>' : ''}
      <div class="spacer"></div>
      <span class="sub">${shortDate(weekStart)} to ${shortDate(weekEnd)}</span>
    </div>
    <div class="week-grid">
      ${days.map((day) => `
        <div class="week-col${day.isToday ? ' today' : ''}">
          <div class="week-head">
            <strong>${esc(day.weekday)}</strong>
            <span>${shortDate(day.date)}</span>
          </div>
          ${day.items.length ? day.items.map((item) => `
            <div class="week-item ${item.kind}">
              <span class="week-time">${esc(item.startTime || '-')}${item.endTime ? `-${esc(item.endTime)}` : ''}</span>
              <strong>${esc(item.name)}</strong>
              <span class="sub">${esc(item.room || 'room to be set')} &middot; ${esc(item.teacherName)}</span>
              ${item.kind === 'session'
                ? `<span class="sub">Session &middot; ${item.present} checked in &middot; ${esc(item.status)}</span>`
                : `<span class="sub">${item.seats.enrolled} / ${item.seats.capacity} seats</span>`}
            </div>`).join('') : '<div class="week-empty">Free</div>'}
        </div>`).join('')}
    </div>`;
}

async function renderCourses() {
  if (state.user.role === 'student') return renderStudentCourses();
  return renderStaffCourses();
}

// ---------------------------------------------------------------------------
// Traceability
// ---------------------------------------------------------------------------
async function renderTraceability() {
  const [meta, backups] = await Promise.all([
    api('/api/meta/traceability'),
    api('/api/meta/backups').catch(() => ({ backups: [] })),
  ]);
  const counts = {
    implemented: meta.requirements.filter((r) => r.status === 'implemented').length,
    partial: meta.requirements.filter((r) => r.status === 'partial').length,
    out: meta.requirements.filter((r) => r.status === 'out-of-scope').length,
  };

  $('#view').innerHTML = `
    <div class="card">
      <div class="card-head">
        <div>
          <h2>How the system is put together</h2>
          <p>Analysis and design on the left, implementation on the right.</p>
        </div>
      </div>
      <div class="card-body">
        <div class="arch">
          <div class="node">
            <div class="kicker">Frontend</div>
            <h3>HTML, CSS, JavaScript</h3>
            <p>Eight screens in public/: login, dashboard, students, attendance, payments, traceability, the student dashboard and the courses tab, plus the phone check-in page.</p>
          </div>
          <div class="node">
            <div class="kicker">API</div>
            <h3>HTTP endpoints</h3>
            <p>${meta.routes.length} endpoints over GET, POST, PUT and DELETE, with 200 / 201 / 204 / 400 / 401 / 403 / 404 / 409 / 410.</p>
          </div>
          <div class="node">
            <div class="kicker">Backend</div>
            <h3>Node.js, no framework</h3>
            <p>Router, then service rules, then data access: role checks, approval, QR expiry, one check-in per student.</p>
          </div>
          <div class="node">
            <div class="kicker">Database</div>
            <h3>JSON document</h3>
            <p>Nine tables in data/db.json: users, courses, students, enrollments, sessions, attendance, payments, centerPayments, audit. The requirements name MySQL; the table shapes are the same.</p>
          </div>
        </div>
      </div>
    </div>

    <div class="section-title">
      <h2>Requirements to endpoints to screens</h2>
      <p>${counts.implemented} implemented &middot; ${counts.partial} partial &middot; ${counts.out} out of this demo's scope</p>
    </div>

    <div class="card">
      <div class="card-body tight">
        <table class="trace-table">
          <thead><tr><th style="width:52px">ID</th><th>Requirement</th><th style="width:200px">Endpoint</th><th style="width:140px">Screen</th><th style="width:120px">Status</th></tr></thead>
          <tbody>
            ${meta.requirements.map((req) => `
              <tr>
                <td><span class="req-id">${esc(req.id)}</span></td>
                <td>
                  ${esc(req.requirement)}
                  <span class="sub">From the document: ${esc(req.source)}</span>
                  <span class="sub">${esc(req.note)}</span>
                </td>
                <td>${req.endpoints.length ? req.endpoints.map((e) => `<code>${esc(e)}</code>`).join('<br>') : '<span class="muted">—</span>'}</td>
                <td>${req.screens.length ? esc(req.screens.join(', ')) : '<span class="muted">—</span>'}</td>
                <td>
                  ${req.status === 'implemented' ? '<span class="badge green">Implemented</span>' : ''}
                  ${req.status === 'partial' ? '<span class="badge amber">Partial</span>' : ''}
                  ${req.status === 'out-of-scope' ? '<span class="badge grey">Out of scope</span>' : ''}
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="section-title">
      <h2>The API</h2>
      <p>Read from the server's own route table, so this list is always the code.</p>
    </div>

    <div class="card">
      <div class="card-body tight">
        <table class="api-table">
          <thead><tr><th style="width:86px">Method</th><th style="width:280px">Path</th><th>Purpose</th><th style="width:170px">Roles</th><th style="width:260px">Status codes</th></tr></thead>
          <tbody>
            ${meta.routes.map((r) => `
              <tr>
                <td><span class="method ${esc(r.method)}">${esc(r.method)}</span></td>
                <td><code>${esc(r.path)}</code></td>
                <td>${esc(r.summary)}<span class="sub">Screen: ${esc(r.screen)} &middot; ${r.requirements.map(esc).join(', ')}</span></td>
                <td>${esc(r.roles.join(', '))}</td>
                <td class="muted small">${esc(r.codes)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="grid cols-2" style="margin-top:16px">
      <div class="card">
        <div class="card-head"><div><h2>Daily backups</h2><p>One copy per day in data/backups/.</p></div></div>
        <div class="card-body tight">
          <table>
            <thead><tr><th>File</th><th>Size</th><th>Taken</th></tr></thead>
            <tbody>
              ${backups.backups.length ? backups.backups.map((b) => `
                <tr><td class="mono small">${esc(b.file)}</td><td>${(b.bytes / 1024).toFixed(1)} KB</td><td class="muted">${fmtDateTime(b.createdAt)}</td></tr>`).join('')
                : '<tr><td colspan="3" class="empty">No backup yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>Screens</h2><p>What each one is for.</p></div></div>
        <div class="card-body tight">
          <table>
            <thead><tr><th>Screen</th><th>Where</th><th>Purpose</th></tr></thead>
            <tbody>
              ${meta.screens.map((s) => `
                <tr><td><strong>${esc(s.name)}</strong></td><td class="mono small">${esc(s.route)}</td><td class="muted small">${esc(s.description)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Theme
// The stylesheet holds one palette per theme; this only decides which one is on.
// index.html sets data-theme before the first paint, so this keeps that choice
// in step with the toggle and with the system preference.
// ---------------------------------------------------------------------------
const THEME_KEY = 'ecs.theme';

function systemTheme() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
  const toggle = $('#theme-toggle');
  if (toggle) {
    const next = theme === 'dark' ? 'light' : 'dark';
    toggle.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
    toggle.title = `Switch to the ${next} theme`;
    toggle.setAttribute('aria-label', `Switch to the ${next} theme`);
  }
}

function initTheme() {
  const stored = localStorage.getItem(THEME_KEY);
  applyTheme(stored === 'light' || stored === 'dark' ? stored : systemTheme());
  // Follow the system while the person has not chosen a theme themselves.
  if (window.matchMedia) {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const follow = () => { if (!localStorage.getItem(THEME_KEY)) applyTheme(systemTheme()); };
    if (query.addEventListener) query.addEventListener('change', follow);
    else if (query.addListener) query.addListener(follow);
  }
  const toggle = $('#theme-toggle');
  if (toggle) {
    toggle.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      localStorage.setItem(THEME_KEY, next);
      applyTheme(next);
    });
  }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
$$('#role-grid .role-tile').forEach((tile) => {
  tile.addEventListener('click', () => {
    $$('#role-grid .role-tile').forEach((t) => t.classList.toggle('selected', t === tile));
    state.role = tile.dataset.role;
    $('#login-email').value = DEMO[state.role].email;
    $('#login-password').value = DEMO[state.role].password;
    $('#login-error').classList.remove('show');
  });
});

$$('.nav-item').forEach((item) => {
  item.addEventListener('click', () => {
    if (location.hash === item.dataset.route) renderRoute();
    else location.hash = item.dataset.route;
  });
});

$('#login-form').addEventListener('submit', doLogin);
$('#logout-btn').addEventListener('click', () => {
  // The document asks for a confirmation before signing out: the session ends
  // on the server, so there is no way back into the screen without the password.
  if (confirm('Sign out now? Your session ends on the server as well.')) signOut();
});
window.addEventListener('hashchange', () => { if (state.user) renderRoute(); });

$('#today-label').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
initTheme();

(async function boot() {
  const restored = await restoreSession();
  if (restored) await renderRoute();
})();



