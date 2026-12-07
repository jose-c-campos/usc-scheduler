// Accounts (SPRING_BOOT_HANDOFF.md §2.3, §7): signup, login, the profile, the login token's rules, and
// the password reset, whose email Mailpit catches. Ported from server/tests/api.test.js and
// noSecretsInLogs.test.js, plus §2.3's edges. Every token, link and password a test sees is remembered
// for tests/logHygiene.test.js.
const jwt = require('jsonwebtoken');
const { api } = require('../lib/http');
const env = require('../lib/env');
const db = require('../lib/db');
const mailpit = require('../lib/mailpit');
const { remember } = require('../lib/serverLog');
const { sleep } = require('../lib/engine');

const D = (n, title) => `[D${n}] ${title}`;
const STAMP = Date.now();
const emailFor = (label) => `contract_acct_${label}_${STAMP}@example.com`;
const PASSWORD = 'Contract-pass-1';
const GENERIC = 'If a user with that email exists, a password reset link has been sent';
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const INVALID = { message: 'Invalid or expired token' };
const REQUIRED = { message: 'Authentication token required' };

async function signup(label, { name = 'Contract Student', password = PASSWORD } = {}) {
  const email = emailFor(label);
  remember('password', password);
  const res = await api().post('/api/auth/signup').send({ name, email, password });
  if (res.body.token) remember('login token', res.body.token);
  return { res, email, password, token: res.body.token, user: res.body.user };
}

async function login(email, password) {
  const res = await api().post('/api/auth/login').send({ email, password });
  if (res.body && res.body.token) remember('login token', res.body.token);
  return res;
}

const profile = (authorization) => {
  const req = api().get('/api/auth/profile');
  return authorization === undefined ? req : req.set('Authorization', authorization);
};

// A token the suite signs itself (jsonwebtoken 9, as Express): HS256 with the API's secret unless
// told otherwise.
const sign = (payload, options = {}, secret = env.jwtSecret()) => {
  const token = jwt.sign(payload, secret, options);
  remember('login token', token);
  return token;
};
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);

const accounts = (email) => db.query('SELECT count(*)::int AS n FROM users WHERE email = $1', [email]).then((r) => r.rows[0].n);
const withinSeconds = (iso, seconds) => Math.abs(Date.parse(iso) - Date.now()) <= seconds * 1000;

afterAll(async () => {
  const pattern = `contract\\_acct\\_%\\_${STAMP}@example.com`;
  await db.query('DELETE FROM password_reset_tokens WHERE user_id IN (SELECT id FROM users WHERE lower(email) LIKE $1)', [pattern]);
  await db.query('DELETE FROM users WHERE lower(email) LIKE $1', [pattern]);
  await db.close();
});

describe('POST /api/auth/signup', () => {
  it('signs a student up: 201, the user without the password, and a login token', async () => {
    const { res, email } = await signup('new');
    expect(res.status).toBe(201);
    expect(Object.keys(res.body)).toEqual(['message', 'user', 'token']);
    expect(res.body.message).toBe('User created successfully');
    expect(Object.keys(res.body.user)).toEqual(['id', 'name', 'email', 'created_at']);
    expect(res.body.user).toMatchObject({ name: 'Contract Student', email });
    expect(Number.isInteger(res.body.user.id)).toBe(true);
    expect(res.body.user.created_at).toMatch(ISO);
    expect(withinSeconds(res.body.user.created_at, 60)).toBe(true);
  });

  it('the token is HS256, holds the student\'s id and email, and lasts 7 days', async () => {
    const { token, user, email } = await signup('token');
    const { header, payload } = jwt.decode(token, { complete: true });
    expect(header).toEqual({ alg: 'HS256', typ: 'JWT' });
    expect(Object.keys(payload)).toEqual(['id', 'email', 'iat', 'exp']);
    expect(payload).toMatchObject({ id: user.id, email });
    expect(payload.exp - payload.iat).toBe(7 * 24 * 3600);
    expect(Math.abs(payload.iat - now())).toBeLessThanOrEqual(60);
    expect(() => jwt.verify(token, env.jwtSecret(), { algorithms: ['HS256'] })).not.toThrow();
  });

  it('an email already taken gets 400 {"message":"User with this email already exists"}', async () => {
    const { email } = await signup('taken');
    const res = await api().post('/api/auth/signup').send({ name: 'Someone Else', email, password: PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'User with this email already exists' });
    expect(await accounts(email)).toBe(1);
  });

  it('compares emails exactly: the same address in capitals is another account', async () => {
    const { email } = await signup('case');
    const res = await api().post('/api/auth/signup').send({ name: 'Contract Student', email: email.toUpperCase(), password: PASSWORD });
    remember('login token', res.body.token);
    expect(res.status).toBe(201);
  });

  const MISSING = [
    ['a name', (email) => ({ email, password: PASSWORD })],
    ['an email', () => ({ name: 'Contract Student', password: PASSWORD })],
    ['a password', (email) => ({ name: 'Contract Student', email })],
  ];

  it.each(MISSING)('signup without %s is refused, and no account is made', async (what, body) => {
    const email = emailFor(`missing_${what.split(' ')[1]}`);
    const res = await api().post('/api/auth/signup').send(body(email));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await accounts(email)).toBe(0);
  });

  it.each(MISSING)(D(6, 'signup without %s gets 500 {"message":"Server error during signup"}'), async (what, body) => {
    const res = await api().post('/api/auth/signup').send(body(emailFor(`missing2_${what.split(' ')[1]}`)));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Server error during signup' });
  });

  it('a password that isn\'t text is refused, and no account is made', async () => {
    const email = emailFor('numeric_password');
    const res = await api().post('/api/auth/signup').send({ name: 'Contract Student', email, password: 12345678 });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await accounts(email)).toBe(0);
  });

  it(D(6, 'a password that isn\'t text gets 500 {"message":"Server error during signup"}'), async () => {
    const res = await api().post('/api/auth/signup').send({ name: 'Contract Student', email: emailFor('numeric_password2'), password: 12345678 });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Server error during signup' });
  });

  it('a database error gets 500 {"message":"Server error during signup"}', async () => {
    const res = await db.whileTableMissing('users', () =>
      api().post('/api/auth/signup').send({ name: 'Contract Student', email: emailFor('db_down'), password: PASSWORD }));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Server error during signup' });
  });
});

describe('POST /api/auth/login', () => {
  let student;
  beforeAll(async () => { student = await signup('login'); });

  it('logs in: 200, the user with updated_at too, and a token', async () => {
    const res = await login(student.email, PASSWORD);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['message', 'user', 'token']);
    expect(res.body.message).toBe('Login successful');
    expect(Object.keys(res.body.user)).toEqual(['id', 'name', 'email', 'created_at', 'updated_at']);
    expect(res.body.user).toMatchObject({ id: student.user.id, name: 'Contract Student', email: student.email, created_at: student.user.created_at });
    expect(res.body.user.updated_at).toMatch(ISO);
    expect(jwt.verify(res.body.token, env.jwtSecret())).toMatchObject({ id: student.user.id, email: student.email });
  });

  it.each([
    ['a wrong password', () => [student.email, 'Wrong-pass-1']],
    ['an unknown email', () => [emailFor('nobody'), PASSWORD]],
    ['the email in capitals', () => [student.email.toUpperCase(), PASSWORD]],
    ['no email', () => [undefined, PASSWORD]],
    ['no password, with an unknown email', () => [emailFor('nobody'), undefined]],
  ])('%s gets 401 {"message":"Invalid email or password"}', async (_label, credentials) => {
    const res = await login(...credentials());
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: 'Invalid email or password' });
  });

  it('no password, with a known email, is refused', async () => {
    const res = await login(student.email, undefined);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.token).toBeUndefined();
  });

  it(D(6, 'no password, with a known email, gets 500 {"message":"Server error during login"}'), async () => {
    const res = await login(student.email, undefined);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Server error during login' });
  });

  it('a database error gets 500 {"message":"Server error during login"}', async () => {
    const res = await db.whileTableMissing('users', () => login(student.email, PASSWORD));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Server error during login' });
  });
});

// bcrypt (Node's bcrypt 6, $2b$, cost 10) uses the password's UTF-8 bytes, at most 72 of them; a NUL
// byte is an ordinary byte. The Java API must hash and check the same bytes (§7.2).
describe('passwords: which bytes count', () => {
  it.each([
    ['8 characters', 'Abcdefg8', ['Abcdefg8'], ['Abcdefg9', 'abcdefg8']],
    ['100 characters: only the first 72 bytes count', `${'x'.repeat(72)}${'t'.repeat(28)}`,
      [`${'x'.repeat(72)}${'other'}`, 'x'.repeat(72)], ['x'.repeat(71)]],
    ['accented: the cut is in bytes, even inside a character', `a${'é'.repeat(40)}`,
      [`a${'é'.repeat(35)}ê`, `a${'é'.repeat(36)}`], [`a${'é'.repeat(35)}`]],
    ['holding a NUL character: it\'s part of the password', 'abcdefgh\u0000tail',
      ['abcdefgh\u0000tail'], ['abcdefgh', 'abcdefgh\u0000other']],
    ['emoji (4 bytes each in UTF-8)', '😀😀😀😀🙂', ['😀😀😀😀🙂'], ['😀😀😀😀😀']],
  ])('%s', async (label, password, accepted, refused) => {
    const { res, email } = await signup(`bytes_${label.split(' ')[0].replace(/\W/g, '')}`, { password });
    expect(res.status).toBe(201);
    for (const attempt of accepted) {
      remember('password', attempt);
      expect((await login(email, attempt)).status).toBe(200);
    }
    for (const attempt of refused) {
      remember('password', attempt);
      expect((await login(email, attempt)).status).toBe(401);
    }
  });
});

describe('GET /api/auth/profile and the login token', () => {
  let student;
  beforeAll(async () => { student = await signup('profile'); });

  it('with the token: 200 {"user": {id, name, email, created_at}}', async () => {
    const res = await profile(`Bearer ${student.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: student.user });
    expect(Object.keys(res.body.user)).toEqual(['id', 'name', 'email', 'created_at']);
  });

  it('without an Authorization header: 401 {"message":"Authentication token required"}', async () => {
    const res = await profile();
    expect(res.status).toBe(401);
    expect(res.body).toEqual(REQUIRED);
  });

  // The token is the header's second word, split on single spaces (Authorization.split(' ')[1]).
  it.each([
    ['"Bearer" alone', () => 'Bearer'],
    ['"Bearer " and nothing after it', () => 'Bearer '],
    ['the token with no word before it', () => student.token],
    ['two spaces after "Bearer"', () => `Bearer  ${student.token}`],
  ])('%s: 401 (no token where the second word should be)', async (_label, header) => {
    const res = await profile(header());
    expect(res.status).toBe(401);
    expect(res.body).toEqual(REQUIRED);
  });

  it.each([
    ['"bearer" in lower case', () => `bearer ${student.token}`],
    ['another word than "Bearer"', () => `Token ${student.token}`],
    ['words after the token', () => `Bearer ${student.token} extra`],
  ])('%s: 200 (the first word isn\'t checked)', async (_label, header) => {
    const res = await profile(header());
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(student.user.id);
  });

  it('a token that expires in 5 seconds still works now', async () => {
    const res = await profile(`Bearer ${sign({ id: student.user.id, email: student.email }, { expiresIn: '5s' })}`);
    expect(res.status).toBe(200);
  });

  it.each([
    ['not a token at all', () => 'notavalidtoken'],
    ['expired 1 second ago (no grace period)', () => sign({ id: student.user.id, email: student.email, exp: now() - 1 })],
    ['not valid yet (nbf in a minute)', () => sign({ id: student.user.id, email: student.email, nbf: now() + 60 })],
    ['signed with another secret', () => sign({ id: student.user.id, email: student.email }, { expiresIn: '1h' }, 'another-secret-another-secret-another-secret')],
    ['unsigned (alg "none")', () => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ id: student.user.id, email: student.email, iat: now() })}.`],
    ['with its payload changed after signing', () => {
      const [header, , signature] = student.token.split('.');
      return `${header}.${b64({ id: student.user.id + 1, email: student.email, iat: now(), exp: now() + 3600 })}.${signature}`;
    }],
  ])('a token %s: 403 {"message":"Invalid or expired token"}', async (_label, token) => {
    const res = await profile(`Bearer ${token()}`);
    expect(res.status).toBe(403);
    expect(res.body).toEqual(INVALID);
  });

  it('a valid token for an account that doesn\'t exist: 404 {"message":"User not found"}', async () => {
    const res = await profile(`Bearer ${sign({ id: 2147483000, email: emailFor('gone') }, { expiresIn: '1h' })}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: 'User not found' });
  });

  it('a valid token without an id: 404 {"message":"User not found"}', async () => {
    const res = await profile(`Bearer ${sign({ email: student.email }, { expiresIn: '1h' })}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: 'User not found' });
  });

  // pg turns `timestamp without time zone` into a Date in the process's time zone (UTC in the
  // container) and keeps whole milliseconds: the microseconds are cut, never rounded.
  it.each([
    ['2026-01-02 03:04:05.123456', '2026-01-02T03:04:05.123Z'],
    ['2026-01-02 03:04:05.000999', '2026-01-02T03:04:05.000Z'],
    ['2026-01-02 03:04:05.999999', '2026-01-02T03:04:05.999Z'],
    ['2026-01-02 03:04:05', '2026-01-02T03:04:05.000Z'],
    ['2026-07-04 23:30:00.5', '2026-07-04T23:30:00.500Z'],
    ['1969-12-31 23:59:59.5', '1969-12-31T23:59:59.500Z'],
  ])('a created_at stored as %s is sent as %s', async (stored, sent) => {
    await db.query('UPDATE users SET created_at = $1 WHERE id = $2', [stored, student.user.id]);
    const res = await profile(`Bearer ${student.token}`);
    expect(res.body.user.created_at).toBe(sent);
  });

  it(D(8, 'the profile has an ETag, and a repeat with If-None-Match gets 304'), async () => {
    const first = await profile(`Bearer ${student.token}`);
    expect(first.headers.etag).toBeTruthy();
    const repeat = await profile(`Bearer ${student.token}`).set('If-None-Match', first.headers.etag);
    expect(repeat.status).toBe(304);
  });

  it('a database error gets 500 {"message":"Server error fetching profile"}', async () => {
    const res = await db.whileTableMissing('users', () => profile(`Bearer ${student.token}`));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Server error fetching profile' });
  });
});

describe('the password reset', () => {
  const askReset = (email) => api().post('/api/auth/forgot-password').send(email === undefined ? {} : { email });
  const reset = (token, password) => {
    if (typeof password === 'string' && password.length >= 8) remember('password', password);
    return api().post('/api/auth/reset-password').send({ token, password });
  };
  const tokenRows = (userId) => db.query(
    'SELECT token, expires_at::text AS expires_at FROM password_reset_tokens WHERE user_id = $1', [userId]).then((r) => r.rows);
  const linkIn = (message) => {
    const link = message.Text.match(/http\S+/)[0];
    remember('reset link', link);
    const token = new URL(link).searchParams.get('token');
    remember('reset token', token);
    return { link, token };
  };
  const SITE = env.appUrl().replace(/\/$/, '');

  it.each([[undefined], ['']])('asking without an email (%j) gets 400 {"message":"Email is required"}', async (email) => {
    const res = await askReset(email);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'Email is required' });
  });

  it('an unknown email gets the same 200, and no email is sent', async () => {
    const email = emailFor('reset_unknown');
    const res = await askReset(email);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: GENERIC });
    await sleep(1500);
    expect(await mailpit.messagesTo(email)).toEqual([]);
  });

  it('a known email gets 200 and one email with a 15-minute link', async () => {
    const student = await signup('reset_mail');
    const asked = Date.now();
    const res = await askReset(student.email);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: GENERIC });

    const [message] = await mailpit.waitForMessages(student.email, 1);
    expect(message).toBeDefined();
    const { link, token } = linkIn(message);
    expect(link).toMatch(new RegExp(`^${SITE.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/reset-password\\?token=[0-9a-f]{64}$`));
    expect(message.Subject).toBe('USC Scheduler – Reset your password');
    expect(message.From).toEqual({ Name: 'USC Scheduler', Address: 'no-reply@usc-scheduler.com' });
    expect(message.To.map((to) => to.Address)).toEqual([student.email]);
    expect(message.Text.replace(/\r\n/g, '\n').trim()).toBe(
      'We received a request to reset your password. Click the link below to set a new password. '
      + 'If you did not request this, you can ignore this email.\n\n'
      + `${link}\n\nThis link expires in 15 minutes.`);
    expect(message.HTML.split(`href="${link}"`)).toHaveLength(3);
    expect(message.HTML).toContain('Reset Password');
    expect(message.HTML).toContain('This link expires in 15 minutes.');

    const rows = await tokenRows(student.user.id);
    expect(rows.map((r) => r.token)).toEqual([token]);
    const expires = Date.parse(`${rows[0].expires_at.replace(' ', 'T')}Z`);
    expect(Math.abs(expires - (asked + 15 * 60 * 1000))).toBeLessThan(10000);
  });

  it('asking again replaces the link: the first one stops working', async () => {
    const student = await signup('reset_twice');
    await askReset(student.email);
    await askReset(student.email);
    const [second, first] = await mailpit.waitForMessages(student.email, 2);
    const old = linkIn(first).token;
    const current = linkIn(second).token;
    expect(old).not.toBe(current);
    expect((await tokenRows(student.user.id)).map((r) => r.token)).toEqual([current]);

    const stale = await reset(old, 'Brand-new-pass-1');
    expect(stale.status).toBe(400);
    expect(stale.body).toEqual({ message: 'Invalid reset token' });
    expect((await reset(current, 'Brand-new-pass-1')).status).toBe(200);
  });

  it('a reset changes the password, updates updated_at, and uses the link up', async () => {
    const student = await signup('reset_use');
    await db.query("UPDATE users SET updated_at = '2026-01-01 00:00:00' WHERE id = $1", [student.user.id]);
    await askReset(student.email);
    const { token } = linkIn((await mailpit.waitForMessages(student.email, 1))[0]);

    const res = await reset(token, 'Brand-new-pass-1');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'Password has been reset successfully' });
    expect((await login(student.email, PASSWORD)).status).toBe(401);
    const after = await login(student.email, 'Brand-new-pass-1');
    expect(after.status).toBe(200);
    expect(withinSeconds(after.body.user.updated_at, 60)).toBe(true);
    expect(await tokenRows(student.user.id)).toEqual([]);

    const again = await reset(token, 'Another-pass-2');
    expect(again.status).toBe(400);
    expect(again.body).toEqual({ message: 'Invalid reset token' });
  });

  it.each([
    ['no token', undefined, 'Brand-new-pass-1'],
    ['no password', 'a'.repeat(64), undefined],
    ['an empty token', '', 'Brand-new-pass-1'],
    ['an empty password', 'a'.repeat(64), ''],
  ])('%s gets 400 {"message":"Token and password are required"}', async (_label, token, password) => {
    const res = await reset(token, password);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'Token and password are required' });
  });

  it('a password under 8 characters gets 400 {"message":"Password must be at least 8 characters long"}', async () => {
    const res = await reset('a'.repeat(64), 'Short-7');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'Password must be at least 8 characters long' });
  });

  it('a link that doesn\'t exist gets 400 {"message":"Invalid reset token"}', async () => {
    const res = await reset('0'.repeat(64), 'Brand-new-pass-1');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'Invalid reset token' });
  });

  it('an expired link gets 400 {"message":"Reset token has expired"}', async () => {
    const student = await signup('reset_expired');
    await askReset(student.email);
    const { token } = linkIn((await mailpit.waitForMessages(student.email, 1))[0]);
    await db.query("UPDATE password_reset_tokens SET expires_at = now() - interval '1 second' WHERE token = $1", [token]);
    const res = await reset(token, 'Brand-new-pass-1');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'Reset token has expired' });
  });

  it('length counts UTF-16 units, as JavaScript does: 4 emoji are 8, and enough', async () => {
    const student = await signup('reset_emoji');
    await askReset(student.email);
    const { token } = linkIn((await mailpit.waitForMessages(student.email, 1))[0]);
    expect((await reset(token, '😀😀😀😀')).status).toBe(200);
    remember('password', '😀😀😀😀');
    expect((await login(student.email, '😀😀😀😀')).status).toBe(200);
  });

  it('a new password that isn\'t text is refused, and the link still works', async () => {
    const student = await signup('reset_numeric');
    await askReset(student.email);
    const { token } = linkIn((await mailpit.waitForMessages(student.email, 1))[0]);
    const res = await reset(token, 123456789);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await reset(token, 'Brand-new-pass-1')).status).toBe(200);
  });

  it(D(6, 'a new password that isn\'t text gets 500 {"message":"Server error during password reset"}'), async () => {
    const student = await signup('reset_numeric2');
    await askReset(student.email);
    const { token } = linkIn((await mailpit.waitForMessages(student.email, 1))[0]);
    const res = await reset(token, 123456789);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Server error during password reset' });
  });

  it('a database error while asking gets 500 {"message":"Server error during password reset request"}', async () => {
    const student = await signup('reset_db');
    const res = await db.whileTableMissing('password_reset_tokens', () => askReset(student.email));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Server error during password reset request' });
  });

  it('a database error while resetting gets 500 {"message":"Server error during password reset"}', async () => {
    const res = await db.whileTableMissing('password_reset_tokens', () => reset('a'.repeat(64), 'Brand-new-pass-1'));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Server error during password reset' });
  });
});
