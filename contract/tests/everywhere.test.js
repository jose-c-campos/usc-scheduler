// What every route shares (SPRING_BOOT_HANDOFF.md §2.1): CORS, request bodies, unknown and removed
// routes, JSON answers and their ETags. The API runs as production does (NODE_ENV=production), with
// the two test origins of scripts/settings.sh allowed.
//
// Test names starting [Dn] pin what Express does where the Java API deliberately differs (§3);
// allowed-differences.json lists them. Every other test must pass on both APIs.
const { api, mediaType } = require('../lib/http');
const { allowedOrigins } = require('../lib/env');
const db = require('../lib/db');

const [ORIGIN, WWW_ORIGIN] = allowedOrigins();
const D = (n, title) => `[D${n}] ${title}`;
const HTML = 'text/html';

afterAll(() => db.close());

// A browser lets the page read a cross-origin answer only when Access-Control-Allow-Origin names
// the page's origin and, since the page sends credentials, Allow-Credentials is "true".
const browserAllows = (res, origin) =>
  res.headers['access-control-allow-origin'] === origin
  && res.headers['access-control-allow-credentials'] === 'true';

// A preflight passes when it's a 2xx that allows the origin, the method and every header asked for.
const list = (value) => String(value || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const preflightPasses = (res, origin, method, headers) =>
  res.status >= 200 && res.status <= 299 && browserAllows(res, origin)
  && list(res.headers['access-control-allow-methods']).includes(method.toLowerCase())
  && headers.every((h) => list(res.headers['access-control-allow-headers']).includes(h));

const preflight = (path, origin, method, headers) => {
  const req = api().options(path).set('Origin', origin).set('Access-Control-Request-Method', method);
  return headers.length ? req.set('Access-Control-Request-Headers', headers.join(',')) : req;
};

describe('CORS: only the allowed origins may read answers', () => {
  it('a request without an Origin (curl, the deploy\'s health check) is answered as usual', async () => {
    const res = await api().get('/api/test');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'API is working!' });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  // The second origin is listed after ", " in ALLOWED_ORIGINS: the space is trimmed.
  it.each([[ORIGIN], [WWW_ORIGIN]])('the allowed origin %s may read the answer', async (origin) => {
    const res = await api().get('/api/test').set('Origin', origin);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'API is working!' });
    expect(browserAllows(res, origin)).toBe(true);
    expect(res.headers.vary).toMatch(/\bOrigin\b/i);
  });

  it('a POST from an allowed origin works (browsers send Origin on every POST, same-site ones too)', async () => {
    const res = await api().post('/api/auth/login').set('Origin', ORIGIN)
      .send({ email: 'nobody@contract.example', password: 'not-a-password' });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: 'Invalid email or password' });
    expect(browserAllows(res, ORIGIN)).toBe(true);
  });

  const REFUSED = [
    ['another site', 'https://evil.example'],
    ['the dev server (allowed only when NODE_ENV isn\'t production)', 'http://localhost:5173'],
    ['an opaque origin ("null": a sandboxed frame, a file)', 'null'],
  ];

  it.each(REFUSED)('%s may not read the answer', async (_label, origin) => {
    const res = await api().get('/api/test').set('Origin', origin);
    expect(browserAllows(res, origin)).toBe(false);
  });

  it.each(REFUSED)(D(6, '%s gets a 500 HTML page'), async (_label, origin) => {
    const res = await api().get('/api/test').set('Origin', origin);
    expect(res.status).toBe(500);
    expect(mediaType(res)).toBe(HTML);
  });

  it.each([
    ['POST', '/api/auth/login', ['content-type']],
    ['POST', '/api/schedules', ['content-type', 'authorization']],
    ['PUT', '/api/schedules/1', ['content-type', 'authorization']],
    ['DELETE', '/api/schedules/1', ['authorization']],
    ['GET', '/api/auth/profile', ['authorization']],
  ])('a preflight for %s %s from an allowed origin passes', async (method, path, headers) => {
    const res = await preflight(path, ORIGIN, method, headers);
    expect(preflightPasses(res, ORIGIN, method, headers)).toBe(true);
  });

  it('a preflight from an origin that isn\'t allowed fails', async () => {
    const res = await preflight('/api/auth/login', 'https://evil.example', 'POST', ['content-type']);
    expect(preflightPasses(res, 'https://evil.example', 'POST', ['content-type'])).toBe(false);
  });

  it(D(6, 'a preflight from an origin that isn\'t allowed gets a 500 HTML page'), async () => {
    const res = await preflight('/api/auth/login', 'https://evil.example', 'POST', ['content-type']);
    expect(res.status).toBe(500);
    expect(mediaType(res)).toBe(HTML);
  });

  it('a preflight asking for a header the API doesn\'t allow fails', async () => {
    const res = await preflight('/api/auth/login', ORIGIN, 'POST', ['x-custom']);
    expect(preflightPasses(res, ORIGIN, 'POST', ['x-custom'])).toBe(false);
  });

  it('a preflight asking for a method the API doesn\'t allow fails', async () => {
    const res = await preflight('/api/schedules/1', ORIGIN, 'PATCH', ['authorization']);
    expect(preflightPasses(res, ORIGIN, 'PATCH', ['authorization'])).toBe(false);
  });
});

describe('request bodies', () => {
  const LOGIN_UNKNOWN = { email: 'nobody@contract.example', password: 'not-a-password' };

  it('a body that isn\'t JSON, sent as JSON, gets 400', async () => {
    const res = await api().post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    expect(res.status).toBe(400);
  });

  it(D(6, 'a body that isn\'t JSON, sent as JSON, gets a 400 HTML page'), async () => {
    const res = await api().post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    expect(mediaType(res)).toBe(HTML);
  });

  it(D(6, 'a form-encoded body is read like JSON'), async () => {
    const res = await api().post('/api/auth/login').type('form').send(LOGIN_UNKNOWN);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: 'Invalid email or password' });
  });

  it.each([
    ['/api/auth/signup'], ['/api/auth/login'], ['/api/auth/forgot-password'], ['/api/auth/reset-password'],
  ])('a POST to %s with no body is refused', async (path) => {
    const res = await api().post(path);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it.each([
    ['/api/auth/signup'], ['/api/auth/login'], ['/api/auth/forgot-password'], ['/api/auth/reset-password'],
  ])(D(6, 'a POST to %s with no body gets a 500 HTML page'), async (path) => {
    const res = await api().post(path);
    expect(res.status).toBe(500);
    expect(mediaType(res)).toBe(HTML);
  });

  // body-parser's default limit: 100 kB = 102,400 bytes of JSON.
  const bodyOf = (bytes) => {
    const json = JSON.stringify({ ...LOGIN_UNKNOWN, password: '' });
    return json.replace('"password":""', `"password":"${'p'.repeat(bytes - json.length)}"`);
  };

  it('a JSON body of exactly 100 kB is read', async () => {
    const body = bodyOf(102400);
    expect(Buffer.byteLength(body)).toBe(102400);
    const res = await api().post('/api/auth/login').set('Content-Type', 'application/json').send(body);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: 'Invalid email or password' });
  });

  it('a JSON body one byte over 100 kB gets 413', async () => {
    const res = await api().post('/api/auth/login').set('Content-Type', 'application/json').send(bodyOf(102401));
    expect(res.status).toBe(413);
  });

  it('the 100 kB limit comes before the login check (413, not 401)', async () => {
    const big = JSON.stringify({ name: 'n'.repeat(150000), semester: '20271', schedule_data: {} });
    const res = await api().post('/api/schedules').set('Content-Type', 'application/json').send(big);
    expect(res.status).toBe(413);
  });

  it(D(6, 'a JSON body over 100 kB gets a 413 HTML page'), async () => {
    const res = await api().post('/api/auth/login').set('Content-Type', 'application/json').send(bodyOf(102401));
    expect(mediaType(res)).toBe(HTML);
  });
});

describe('unknown and removed routes', () => {
  it.each([
    ['GET', '/api/nope'], ['GET', '/api'], ['GET', '/api/class-sections/'], ['GET', '/api/mock-professor'],
    ['GET', '/api/auth/nope'], ['GET', '/api/schedules/user/extra'],
  ])('%s %s gets 404', async (method, path) => {
    const res = await api()[method.toLowerCase()](path);
    expect(res.status).toBe(404);
  });

  // A known path with a method it doesn't answer: Express 404, Spring 405 (both refuse).
  it.each([
    ['POST', '/api/test'], ['GET', '/api/auth/login'], ['DELETE', '/api/schedules'], ['PUT', '/api/auth/profile'],
  ])('%s %s is refused with a 4xx', async (method, path) => {
    const res = await api()[method.toLowerCase()](path);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it.each([
    ['GET', '/api/nope'], ['POST', '/api/test'], ['GET', '/api/auth/login'],
  ])(D(6, '%s %s gets a 404 HTML page'), async (method, path) => {
    const res = await api()[method.toLowerCase()](path);
    expect(res.status).toBe(404);
    expect(mediaType(res)).toBe(HTML);
    expect(res.text).toContain(`Cannot ${method} ${path}`);
  });

  it('POST /api/generate-schedules (the old JSON route) gets 404', async () => {
    const res = await api().post('/api/generate-schedules').send({});
    expect(res.status).toBe(404);
  });

  it(D(5, 'POST /api/generate-schedules answers 404 with a JSON message'), async () => {
    const res = await api().post('/api/generate-schedules').send({});
    expect(res.body).toEqual({ error: 'Not re‑implemented in this snippet.' });
  });

  it(D(5, 'GET /api/schedules-test answers 200'), async () => {
    const res = await api().get('/api/schedules-test');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'Schedules test endpoint in server.js' });
  });

  it(D(5, 'GET /api/schedules/debug answers 200 without a login'), async () => {
    const res = await api().get('/api/schedules/debug');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'Schedules routes are working!' });
  });
});

describe('JSON answers and ETags (the public GETs)', () => {
  it.each([
    ['/api/test'],
    ['/api/active-semester'],
    ['/api/available-classes'],
    ['/api/available-classes?q=CS'],
    ['/api/class-sections/BUAD%20307'],
    ['/api/professor-ratings?professors=Instructor+08,Instructor+41&courses=BUAD+307,TEST+400'],
  ])('%s answers JSON with an ETag, and 304 to a repeat with If-None-Match', async (path) => {
    const first = await api().get(path);
    expect(first.status).toBe(200);
    expect(mediaType(first)).toBe('application/json');
    expect(first.headers.etag).toBeTruthy();

    const repeat = await api().get(path).set('If-None-Match', first.headers.etag);
    expect(repeat.status).toBe(304);
    expect(repeat.text || '').toBe('');

    const changed = await api().get(path).set('If-None-Match', '"something-else"');
    expect(changed.status).toBe(200);
    expect(changed.body).toEqual(first.body);
  });

  it('an error answer is JSON too (a database error on the class list)', async () => {
    const res = await db.whileTableMissing('courses', () => api().get('/api/available-classes'));
    expect(res.status).toBe(500);
    expect(mediaType(res)).toBe('application/json');
    expect(res.body).toEqual({ error: 'Failed to fetch class list' });
  });
});
