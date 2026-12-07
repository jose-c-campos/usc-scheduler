// Saved schedules (SPRING_BOOT_HANDOFF.md §2.4) for two students signed up here. Ported from
// server/tests/api.test.js's login guard and noSecretsInLogs.test.js, plus §2.4's edges. Every
// schedule name and token is remembered for tests/logHygiene.test.js.
const { api } = require('../lib/http');
const db = require('../lib/db');
const { remember } = require('../lib/serverLog');

const D = (n, title) => `[D${n}] ${title}`;
const STAMP = Date.now();
const PASSWORD = 'Contract-pass-2';
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const COLUMNS = ['id', 'user_id', 'name', 'semester', 'schedule_data', 'created_at', 'updated_at'];
const REQUIRED = { message: 'Name, semester, and schedule data are required' };
const BAD_FORMAT = { message: 'Invalid schedule data format' };
const NOT_FOUND = { message: 'Schedule not found' };

// What the page saves (Scheduler.tsx, saveSchedule): the sections shown, the class spots, and an
// empty preferences object.
const PAGE_DATA = {
  sections: [{ classCode: 'TAC 115', type: 'Lecture/Lab', section_number: '31807', days: 'TueThu', time: '10:00 am - 10:50 am', instructor: 'TBA' }],
  classSpots: [{ id: 'k3j9x2a', classes: [{ classCode: 'TAC 115', selectedSections: { 'lecture/lab': '31807' } }] }],
  preferences: {},
};

let alice;
let bob;
let nameCount = 0;
const uniqueName = (label) => {
  nameCount += 1;
  const name = `Contract ${label} ${STAMP}-${nameCount}`;
  remember('schedule name', name);
  return name;
};

async function signup(label) {
  const email = `contract_saved_${label}_${STAMP}@example.com`;
  remember('password', PASSWORD);
  const res = await api().post('/api/auth/signup').send({ name: `Contract ${label}`, email, password: PASSWORD });
  expect(res.status).toBe(201);
  remember('login token', res.body.token);
  return { ...res.body.user, auth: `Bearer ${res.body.token}` };
}

const as = (student, method, path) => api()[method](path).set('Authorization', student.auth);
const save = (student, body) => as(student, 'post', '/api/schedules').send(body);
const saveOne = async (student, label = 'plan', data = PAGE_DATA) => {
  const res = await save(student, { name: uniqueName(label), semester: '20271', schedule_data: data });
  expect(res.status).toBe(201);
  return res.body.schedule;
};
const stored = (id) => db.query('SELECT count(*)::int AS n FROM user_schedules WHERE id = $1', [id]).then((r) => r.rows[0].n);
const countFor = (student) => db.query('SELECT count(*)::int AS n FROM user_schedules WHERE user_id = $1', [student.id]).then((r) => r.rows[0].n);

beforeAll(async () => {
  alice = await signup('alice');
  bob = await signup('bob');
});

afterAll(async () => {
  await db.query('DELETE FROM user_schedules WHERE user_id = ANY($1)', [[alice.id, bob.id]]);
  await db.query('DELETE FROM users WHERE id = ANY($1)', [[alice.id, bob.id]]);
  await db.close();
});

describe('the login guard', () => {
  const ROUTES = [['get', '/api/schedules/user'], ['post', '/api/schedules'], ['get', '/api/schedules/1'],
    ['put', '/api/schedules/1'], ['delete', '/api/schedules/1']];

  it.each(ROUTES)('%s %s without a token: 401 {"message":"Authentication token required"}', async (method, path) => {
    const res = await api()[method](path).send(method === 'post' || method === 'put' ? { name: 'x', semester: '20271', schedule_data: {} } : undefined);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: 'Authentication token required' });
  });

  it.each(ROUTES)('%s %s with an invalid token: 403 {"message":"Invalid or expired token"}', async (method, path) => {
    const res = await api()[method](path).set('Authorization', 'Bearer notavalidtoken');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ message: 'Invalid or expired token' });
  });
});

describe('saving and listing', () => {
  it('a student with nothing saved gets 200 {"schedules":[]}', async () => {
    const res = await as(bob, 'get', '/api/schedules/user');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ schedules: [] });
  });

  it('saves the page\'s schedule: 201, and the saved row with every column', async () => {
    const name = uniqueName('first');
    const res = await save(alice, { name, semester: '20271', schedule_data: PAGE_DATA });
    expect(res.status).toBe(201);
    expect(Object.keys(res.body)).toEqual(['message', 'schedule']);
    expect(res.body.message).toBe('Schedule saved successfully');
    const { schedule } = res.body;
    expect(Object.keys(schedule)).toEqual(COLUMNS);
    expect(schedule).toMatchObject({ user_id: alice.id, name, semester: '20271', schedule_data: PAGE_DATA });
    expect(schedule.created_at).toMatch(ISO);
    expect(schedule.updated_at).toMatch(ISO);
  });

  it('lists a student\'s schedules newest first, each with every column', async () => {
    const ids = [];
    for (const [label, created] of [['older', '2026-03-01 10:00:00'], ['newest', '2026-05-01 10:00:00'], ['middle', '2026-04-01 10:00:00']]) {
      const schedule = await saveOne(bob, label);
      await db.query('UPDATE user_schedules SET created_at = $1 WHERE id = $2', [created, schedule.id]);
      ids.push(schedule.id);
    }
    const res = await as(bob, 'get', '/api/schedules/user');
    expect(res.status).toBe(200);
    expect(res.body.schedules.map((s) => s.id)).toEqual([ids[1], ids[2], ids[0]]);
    for (const schedule of res.body.schedules) expect(Object.keys(schedule)).toEqual(COLUMNS);
  });

  it('gets one schedule by id: 200 {"schedule": ...}, as in the list', async () => {
    const schedule = await saveOne(alice, 'by-id');
    const res = await as(alice, 'get', `/api/schedules/${schedule.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ schedule });
    const list = await as(alice, 'get', '/api/schedules/user');
    expect(list.body.schedules.find((s) => s.id === schedule.id)).toEqual(schedule);
  });

  it.each([
    ['a JSON string of an object', '{"sections":[],"classSpots":[]}', { sections: [], classSpots: [] }],
    ['a JSON string of a number', '5', 5],
    ['a JSON string of a list', '[1,2]', [1, 2]],
    ['a list', [1, 'two'], [1, 'two']],
    ['true', true, true],
  ])('schedule data given as %s is stored as that JSON value', async (_label, data, expected) => {
    const res = await save(alice, { name: uniqueName('shape'), semester: '20271', schedule_data: data });
    expect(res.status).toBe(201);
    expect(res.body.schedule.schedule_data).toEqual(expected);
  });

  it.each([
    ['no name', { semester: '20271', schedule_data: PAGE_DATA }],
    ['an empty name', { name: '', semester: '20271', schedule_data: PAGE_DATA }],
    ['no semester', { name: 'x', schedule_data: PAGE_DATA }],
    ['an empty semester', { name: 'x', semester: '', schedule_data: PAGE_DATA }],
    ['no schedule data', { name: 'x', semester: '20271' }],
    ['null schedule data', { name: 'x', semester: '20271', schedule_data: null }],
    ['false as schedule data', { name: 'x', semester: '20271', schedule_data: false }],
    ['0 as schedule data', { name: 'x', semester: '20271', schedule_data: 0 }],
    ['"" as schedule data', { name: 'x', semester: '20271', schedule_data: '' }],
  ])('%s gets 400 {"message":"Name, semester, and schedule data are required"}', async (_label, body) => {
    const before = await countFor(alice);
    const res = await save(alice, body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual(REQUIRED);
    expect(await countFor(alice)).toBe(before);
  });

  it('schedule data that is a string but not JSON gets 400 {"message":"Invalid schedule data format"}', async () => {
    const res = await save(alice, { name: uniqueName('not-json'), semester: '20271', schedule_data: 'not json' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual(BAD_FORMAT);
  });

  // The database's own limits (VARCHAR(255) and VARCHAR(10)): a failed INSERT answers like bad data.
  it.each([
    ['a 255-character name', { name: 'n'.repeat(255), semester: '20271' }, 201],
    ['a 255-character name in accented letters (the limit counts characters)', { name: 'é'.repeat(255), semester: '20271' }, 201],
    ['a 256-character name', { name: 'n'.repeat(256), semester: '20271' }, 400],
    ['a 10-character semester', { name: 'x', semester: '2027100000' }, 201],
    ['an 11-character semester', { name: 'x', semester: '20271000000' }, 400],
  ])('%s: %#', async (_label, fields, status) => {
    const before = await countFor(alice);
    const res = await save(alice, { ...fields, schedule_data: PAGE_DATA });
    expect(res.status).toBe(status);
    if (status === 400) {
      expect(res.body).toEqual(BAD_FORMAT);
      expect(await countFor(alice)).toBe(before);
    } else {
      expect(res.body.schedule).toMatchObject(fields);
    }
  });

  it('a save with no body is refused', async () => {
    const res = await as(alice, 'post', '/api/schedules');
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it(D(6, 'a save with no body gets 500 {"message":"Server error saving schedule"}'), async () => {
    const res = await as(alice, 'post', '/api/schedules');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Server error saving schedule' });
  });

  it.each([
    ['2026-01-02 03:04:05.123456', '2026-01-02T03:04:05.123Z'],
    ['2026-01-02 03:04:05.000999', '2026-01-02T03:04:05.000Z'],
    ['2026-01-02 03:04:05.999999', '2026-01-02T03:04:05.999Z'],
  ])('a created_at stored as %s is sent as %s', async (storedAt, sent) => {
    const schedule = await saveOne(alice, 'time');
    await db.query('UPDATE user_schedules SET created_at = $1, updated_at = $1 WHERE id = $2', [storedAt, schedule.id]);
    const res = await as(alice, 'get', `/api/schedules/${schedule.id}`);
    expect(res.body.schedule.created_at).toBe(sent);
    expect(res.body.schedule.updated_at).toBe(sent);
  });

  it(D(8, 'the list has an ETag, and a repeat with If-None-Match gets 304'), async () => {
    const first = await as(alice, 'get', '/api/schedules/user');
    expect(first.headers.etag).toBeTruthy();
    const repeat = await as(alice, 'get', '/api/schedules/user').set('If-None-Match', first.headers.etag);
    expect(repeat.status).toBe(304);
  });
});

describe('one student can\'t reach another\'s schedules', () => {
  it('GET, PUT and DELETE of another student\'s schedule get 404 {"message":"Schedule not found"}, and it stays', async () => {
    const schedule = await saveOne(alice, 'private');
    for (const method of ['get', 'put', 'delete']) {
      const res = await as(bob, method, `/api/schedules/${schedule.id}`).send(method === 'put' ? { name: 'Taken', schedule_data: {} } : undefined);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
    }
    expect(await stored(schedule.id)).toBe(1);
    const mine = await as(alice, 'get', `/api/schedules/${schedule.id}`);
    expect(mine.body.schedule.name).toBe(schedule.name);
    const list = await as(bob, 'get', '/api/schedules/user');
    expect(list.body.schedules.map((s) => s.id)).not.toContain(schedule.id);
  });

  it.each([['999999'], ['0'], ['-1']])('id %s, which no schedule has, gets 404', async (id) => {
    for (const method of ['get', 'delete']) {
      const res = await as(alice, method, `/api/schedules/${id}`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
    }
  });
});

describe('ids that aren\'t whole numbers', () => {
  const IDS = [['abc'], ['1.5'], ['99999999999']];

  it.each(IDS)('id %s is refused', async (id) => {
    for (const method of ['get', 'put', 'delete']) {
      const res = await as(alice, method, `/api/schedules/${id}`).send(method === 'put' ? { name: 'x', schedule_data: {} } : undefined);
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
  });

  it.each(IDS)(D(6, 'id %s gets 500, with each route\'s own message'), async (id) => {
    const messages = { get: 'Server error fetching schedule', put: 'Server error updating schedule', delete: 'Server error deleting schedule' };
    for (const method of ['get', 'put', 'delete']) {
      const res = await as(alice, method, `/api/schedules/${id}`).send(method === 'put' ? { name: 'x', schedule_data: {} } : undefined);
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ message: messages[method] });
    }
  });
});

describe('PUT /api/schedules/:id (the page doesn\'t use it)', () => {
  it('renames and replaces the data: 200, the row with a new updated_at; the semester stays', async () => {
    const schedule = await saveOne(alice, 'to-update');
    await db.query("UPDATE user_schedules SET updated_at = '2026-01-01 00:00:00' WHERE id = $1", [schedule.id]);
    const name = uniqueName('updated');
    const res = await as(alice, 'put', `/api/schedules/${schedule.id}`).send({ name, schedule_data: { sections: [] } });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['message', 'schedule']);
    expect(res.body.message).toBe('Schedule updated successfully');
    expect(res.body.schedule).toMatchObject({ id: schedule.id, user_id: alice.id, name, semester: '20271', schedule_data: { sections: [] }, created_at: schedule.created_at });
    expect(Object.keys(res.body.schedule)).toEqual(COLUMNS);
    expect(Date.parse(res.body.schedule.updated_at)).toBeGreaterThan(Date.parse('2026-06-01T00:00:00Z'));
  });

  it('schedule data given as a JSON string is stored as that JSON', async () => {
    const schedule = await saveOne(alice, 'to-update-string');
    const res = await as(alice, 'put', `/api/schedules/${schedule.id}`).send({ name: schedule.name, schedule_data: '{"a":1}' });
    expect(res.status).toBe(200);
    expect(res.body.schedule.schedule_data).toEqual({ a: 1 });
  });

  it.each([
    ['no name', { schedule_data: {} }],
    ['no schedule data', { name: 'x' }],
    ['schedule data that is a string but not JSON', { name: 'x', schedule_data: 'not json' }],
  ])('%s is refused, and the schedule is unchanged', async (_label, body) => {
    const schedule = await saveOne(alice, 'refused-update');
    const res = await as(alice, 'put', `/api/schedules/${schedule.id}`).send(body);
    expect(res.status).toBeGreaterThanOrEqual(400);
    const after = await as(alice, 'get', `/api/schedules/${schedule.id}`);
    expect(after.body.schedule).toEqual(schedule);
  });

  it.each([
    ['no name', { schedule_data: {} }],
    ['no schedule data', { name: 'x' }],
  ])(D(6, '%s gets 500 {"message":"Server error updating schedule"}'), async (_label, body) => {
    const schedule = await saveOne(alice, 'refused-update-2');
    const res = await as(alice, 'put', `/api/schedules/${schedule.id}`).send(body);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Server error updating schedule' });
  });
});

describe('DELETE /api/schedules/:id', () => {
  it('deletes the student\'s schedule: 200 {"message":"Schedule deleted successfully"}; then it\'s gone', async () => {
    const schedule = await saveOne(alice, 'to-delete');
    const res = await as(alice, 'delete', `/api/schedules/${schedule.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'Schedule deleted successfully' });
    expect(await stored(schedule.id)).toBe(0);
    expect((await as(alice, 'get', `/api/schedules/${schedule.id}`)).status).toBe(404);
    expect((await as(alice, 'delete', `/api/schedules/${schedule.id}`)).status).toBe(404);
  });
});

describe('database errors', () => {
  it.each([
    ['GET /user', (s) => as(alice, 'get', '/api/schedules/user'), 500, { message: 'Server error fetching saved schedules' }],
    ['GET /:id', (s) => as(alice, 'get', `/api/schedules/${s.id}`), 500, { message: 'Server error fetching schedule' }],
    // The save's INSERT is inside the same try as the data's parse, so it answers like bad data.
    ['POST', () => save(alice, { name: 'x', semester: '20271', schedule_data: PAGE_DATA }), 400, BAD_FORMAT],
    ['PUT /:id', (s) => as(alice, 'put', `/api/schedules/${s.id}`).send({ name: 'x', schedule_data: {} }), 500, { message: 'Server error updating schedule' }],
    ['DELETE /:id', (s) => as(alice, 'delete', `/api/schedules/${s.id}`), 500, { message: 'Server error deleting schedule' }],
  ])('%s', async (_label, call, status, body) => {
    const schedule = await saveOne(alice, 'db-error');
    const res = await db.whileTableMissing('user_schedules', () => call(schedule));
    expect(res.status).toBe(status);
    expect(res.body).toEqual(body);
  });
});
