// Login and password-reset tokens must never reach the server log (claude/SPRINT_HANDOFF.md §8.4 item 2.1).
// A login token works for 7 days, and a failed deploy's health check copies the API's last log lines into
// the public Actions log; a reset token resets a password for 15 minutes. Every console call is captured
// while a student lists and saves schedules and resets a password, and none may contain a token.
// Needs the CI Postgres (create_users_table.sql). The mailer is replaced, so no email is sent.

// Set env vars before any require() so pool connections pick them up
process.env.USC_DB_HOST     = process.env.USC_DB_HOST     || 'localhost';
process.env.USC_DB_PORT     = process.env.USC_DB_PORT     || '5432';
process.env.USC_DB_NAME     = process.env.USC_DB_NAME     || 'usc_sched_test';
process.env.USC_DB_USER     = process.env.USC_DB_USER     || 'ci_user';
process.env.USC_DB_PASSWORD = process.env.USC_DB_PASSWORD || 'ci_password';
process.env.JWT_SECRET      = process.env.JWT_SECRET      || 'ci-test-jwt-secret';
process.env.NODE_ENV        = 'test';

jest.mock('../services/mailer', () => ({ sendPasswordResetEmail: jest.fn().mockResolvedValue({}) }));

const util = require('util');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { app, pool } = require('../server');
const { sendPasswordResetEmail } = require('../services/mailer');

// Each console call as console.log would print it (util.format inspects objects, e.g. a token row).
const logged = [];
const capture = (...args) => { logged.push(util.format(...args)); };
const linesWith = (text) => logged.filter((line) => line.includes(text));

const stamp = Date.now();
const email = `ci_logs_${stamp}@example.com`;
const scheduleName = `Log check schedule ${stamp}`;
let token;

beforeAll(async () => {
  const res = await request(app)
    .post('/api/auth/signup')
    .send({ name: 'CI Log Check', email, password: 'password123' });
  expect(res.status).toBe(201);
  token = res.body.token;
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    jest.spyOn(console, method).mockImplementation(capture);
  }
});

beforeEach(() => { logged.length = 0; });

afterAll(async () => {
  jest.restoreAllMocks();
  const user = 'SELECT id FROM users WHERE email = $1';
  await pool.query(`DELETE FROM user_schedules WHERE user_id IN (${user})`, [email]);
  await pool.query(`DELETE FROM password_reset_tokens WHERE user_id IN (${user})`, [email]);
  await pool.query('DELETE FROM users WHERE email = $1', [email]);
  await pool.end();
});

describe('the server log never holds a login token', () => {
  it('when a student lists their saved schedules', async () => {
    const res = await request(app).get('/api/schedules/user').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(linesWith(token)).toEqual([]);
  });

  it('when a student saves a schedule; its name stays out of the log too', async () => {
    const res = await request(app)
      .post('/api/schedules')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: scheduleName, semester: '20271', schedule_data: { sections: [] } });
    expect(res.status).toBe(201);
    expect(linesWith(token)).toEqual([]);
    expect(linesWith(scheduleName)).toEqual([]);
  });

  it('when a token signed with another secret is refused (403)', async () => {
    const forged = jwt.sign({ id: 1, email }, 'not-the-server-secret', { expiresIn: '1h' });
    const res = await request(app).get('/api/schedules/user').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(403);
    expect(linesWith(forged)).toEqual([]);
  });
});

describe('the server log never holds a password-reset token', () => {
  it('when a student asks for a reset and then uses it', async () => {
    const asked = await request(app).post('/api/auth/forgot-password').send({ email });
    expect(asked.status).toBe(200);
    const calls = sendPasswordResetEmail.mock.calls;
    const resetToken = new URL(calls[calls.length - 1][1]).searchParams.get('token');
    expect(resetToken).toMatch(/^[0-9a-f]{64}$/);

    const used = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: resetToken, password: 'newpassword123' });
    expect(used.status).toBe(200);
    expect(linesWith(resetToken)).toEqual([]);
  });
});
