// Generate Schedules' stream (GET /api/generate-schedules-stream; claude/SPRINT_HANDOFF.md §8.4
// item 2.3), run against small fake engines (tests/fixtures/engines/) through SCHEDULER_PATH.
// Every search ends with exactly one `done` (an answer the page can show) or one `error` (the
// page says "Scheduler failed – please try again."), the API survives a missing, failing or
// stuck engine, and the engine is stopped when the student leaves or after the time limit.
// No database: the route only runs the engine.

process.env.NODE_ENV = 'test';
process.env.SEMESTER = '20271';

const childProcess = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');
const util = require('util');
const request = require('supertest');

// Every engine the route starts, so a test can check it was stopped (signalCode
// 'SIGKILL'). Spied before server.js takes its copy of spawn(); it still runs the program.
const spawnSpy = jest.spyOn(childProcess, 'spawn');
const { app, pool } = require('../server');
const lastEngine = () => spawnSpy.mock.results[spawnSpy.mock.results.length - 1].value;
const hasExited = (child) => child.exitCode !== null || child.signalCode !== null;

const ENGINES = path.join(__dirname, 'fixtures', 'engines');
const engine = (name) => path.join(ENGINES, name);

// What the route sends with `error` (one line of plain text; the page doesn't show it yet).
const FAILED = 'The scheduler failed.';
const TIMED_OUT = 'The search took too long and was stopped.';
const BAD_REQUEST = 'The search request was not understood.';

// The page's request: the payload JSON, URL-encoded once (Scheduler.tsx, generateSchedules).
const TAC_115 = { classSpots: [{ classes: [{ classCode: 'TAC 115' }] }], preferences: {} };
const searchUrl = (payload = TAC_115) =>
  `/api/generate-schedules-stream?payload=${encodeURIComponent(JSON.stringify(payload))}`;

// The events a browser's EventSource would fire, in order. As in a browser, an event fires
// only once a blank line ends it.
function parseEvents(body) {
  const events = [];
  let event = 'message';
  let data = [];
  for (const line of body.split('\n')) {
    if (line === '') {
      if (data.length) events.push({ event, data: data.join('\n') });
      event = 'message';
      data = [];
    } else if (line.startsWith('event: ')) {
      event = line.slice('event: '.length);
    } else if (line.startsWith('data: ')) {
      data.push(line.slice('data: '.length));
    }
  }
  return events;
}

const readText = (res, callback) => {
  let text = '';
  res.setEncoding('utf8');
  res.on('data', (chunk) => { text += chunk; });
  res.on('end', () => callback(null, text));
};

async function search(url = searchUrl()) {
  const res = await request(app).get(url).buffer(true).parse(readText);
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
  return parseEvents(res.body);
}

const notLogs = (events) => events.filter((e) => e.event !== 'log');
const logLines = (events) => events.filter((e) => e.event === 'log').map((e) => e.data);

// The server log, captured (the route copies each engine line there and explains failures).
const logged = [];
const loggedLines = (text) => logged.filter((line) => line.includes(text));

async function waitUntil(check, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return check();
}

beforeAll(() => {
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    jest.spyOn(console, method).mockImplementation((...args) => { logged.push(util.format(...args)); });
  }
});

beforeEach(() => {
  logged.length = 0;
  spawnSpy.mockClear();
});

// A fake the route failed to stop doesn't outlive its test.
afterEach(() => {
  for (const { value: child } of spawnSpy.mock.results) {
    if (child && !hasExited(child)) child.kill('SIGKILL');
  }
  delete process.env.SCHEDULER_PATH;
  delete process.env.GENERATION_TIMEOUT_MS;
});

afterAll(async () => {
  jest.restoreAllMocks();
  await pool.end();
});

describe('a search that works', () => {
  it('streams the engine\'s lines as `log`, then its answer as one `done`', async () => {
    process.env.SCHEDULER_PATH = engine('valid.sh');
    const events = await search();

    // The three lines the page reads for its progress text, unchanged.
    expect(logLines(events)).toEqual(expect.arrayContaining([
      '[Generator] after spot 1: 48 schedules built (total build time so far: 4ms)',
      'Scoring schedules...',
      'Total scoring time: 17ms for 48 schedules (0.354167ms per schedule)',
    ]));
    expect(logLines(events)).toHaveLength(15);

    // The answer, compacted as before (JSON.stringify of the parsed answer), last.
    const answer = fs.readFileSync(engine('valid.sh'), 'utf8').match(/^\{"schedules":.*$/m)[0];
    expect(notLogs(events)).toEqual([{ event: 'done', data: JSON.stringify(JSON.parse(answer)) }]);
    expect(events[events.length - 1].event).toBe('done');
    expect(JSON.parse(events[events.length - 1].data).schedules[0].classes[0].code).toBe('BUAD 307');
  });

  it('gives the engine the search as before: the courses, the preferences, the term', async () => {
    process.env.SCHEDULER_PATH = engine('echo-args.sh');
    const events = await search(searchUrl({
      classSpots: [
        { classes: [{ classCode: 'TAC 115' }, { classCode: 'CSCI 170' }] },
        { classes: [{ classCode: 'BUAD 307' }, { classCode: '  ' }] },
      ],
      preferences: {
        timeOfDay: ['morning', 'evening'],
        daysOff: ['Friday'],
        classLength: 'shorter-frequent',
        avoidLabs: true,
        avoidDiscussions: false,
        excludeFullSections: false,
      },
    }));

    expect(logLines(events)).toEqual([
      'arg: --class-spots', 'arg: TAC 115,CSCI 170|BUAD 307',
      'arg: --preferences', 'arg: morning,evening|Friday|shorter-frequent|1|0|0',
      'arg: --semester', 'arg: 20271',
      'arg: --json',
    ]);
    expect(notLogs(events)).toEqual([{ event: 'done', data: '{"schedules":[]}' }]);
  });
});

describe('a search that fails ends with one `error`, and the API keeps answering', () => {
  it.each([
    ['the engine reports an error ({"error": ...}, exit code 1)', 'engine-error.sh', 'exit code 1'],
    ['the engine is killed mid-search', 'killed.sh', 'signal SIGKILL'],
    ['the engine prints an answer, then dies', 'answer-then-killed.sh', 'signal SIGKILL'],
    ['the answer is cut short', 'truncated.sh', 'no usable answer'],
    ['the engine ends without an answer', 'no-answer.sh', 'no usable answer'],
    ['the engine is missing', 'no-such-engine', 'ENOENT'],
    ['the engine can\'t be started (not executable)', 'not-executable.sh', 'EACCES'],
  ])('%s', async (_label, fake, why) => {
    process.env.SCHEDULER_PATH = engine(fake);
    const events = await search();

    expect(notLogs(events)).toEqual([{ event: 'error', data: FAILED }]);
    expect(events[events.length - 1].event).toBe('error');
    expect(loggedLines('generate-schedules:').join('\n')).toContain(why);
    expect((await request(app).get('/api/test')).status).toBe(200);
  });
});

describe('a bad search request gets one well-formed `error`', () => {
  it.each([
    ['a payload that isn\'t JSON', '/api/generate-schedules-stream?payload=not-json', BAD_REQUEST],
    ['class spots that aren\'t a list', searchUrl({ classSpots: 5 }), BAD_REQUEST],
    // spawn() refuses arguments with a NUL character, synchronously
    ['a class code holding a NUL character',
      searchUrl({ classSpots: [{ classes: [{ classCode: 'TAC\u0000115' }] }] }), FAILED],
  ])('%s', async (_label, url, data) => {
    process.env.SCHEDULER_PATH = engine('valid.sh');
    const events = await search(url);

    expect(events).toEqual([{ event: 'error', data }]);
    expect((await request(app).get('/api/test')).status).toBe(200);
  });
});

describe('a search that runs too long', () => {
  it('is stopped at GENERATION_TIMEOUT_MS, with one `error`', async () => {
    process.env.SCHEDULER_PATH = engine('slow.sh');
    process.env.GENERATION_TIMEOUT_MS = '300';
    const events = await search();

    expect(notLogs(events)).toEqual([{ event: 'error', data: TIMED_OUT }]);
    const child = lastEngine();
    expect(await waitUntil(() => hasExited(child))).toBe(true);
    expect(child.signalCode).toBe('SIGKILL');
    expect(loggedLines('generate-schedules:').join('\n')).toContain('after 300 ms');
  });

  // The route also writes nothing once it has ended the response (`finished`). Node 20
  // drops a write on a later tick by itself, and no code path writes in the same tick as
  // the end (where Node throws ERR_STREAM_WRITE_AFTER_END), so no test here fails
  // without that guard: it keeps a future edit from crashing the API.
  it('is stopped at the time limit even while the engine floods its output, and ends with `error`', async () => {
    process.env.SCHEDULER_PATH = engine('chatty.sh');
    process.env.GENERATION_TIMEOUT_MS = '200';
    const events = await search();

    expect(notLogs(events)).toEqual([{ event: 'error', data: TIMED_OUT }]);
    expect(events[events.length - 1].event).toBe('error');
    const child = lastEngine();
    expect(await waitUntil(() => hasExited(child))).toBe(true);
    expect(child.signalCode).toBe('SIGKILL');
    expect((await request(app).get('/api/test')).status).toBe(200);
  });
});

describe('a student who leaves mid-search', () => {
  it('stops the engine', async () => {
    process.env.SCHEDULER_PATH = engine('slow.sh');
    const server = app.listen(0, '127.0.0.1');
    try {
      await new Promise((resolve) => server.once('listening', resolve));
      const req = http.get({ host: '127.0.0.1', port: server.address().port, path: searchUrl() });
      req.on('error', () => { /* destroying the request below ends it with an error: expected */ });
      // The first line has arrived, so the engine is running; then the student leaves.
      await new Promise((resolve) => req.on('response', (res) => res.once('data', resolve)));
      const child = lastEngine();
      expect(hasExited(child)).toBe(false);
      req.destroy();

      expect(await waitUntil(() => hasExited(child))).toBe(true);
      expect(child.signalCode).toBe('SIGKILL');
      expect(loggedLines('generate-schedules:').join('\n')).toContain('left');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
