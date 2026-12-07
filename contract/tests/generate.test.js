// Generate Schedules' stream, GET /api/generate-schedules-stream (SPRING_BOOT_HANDOFF.md §6), on
// fake engines (fixtures/engines/, switched by lib/engine.js). Ported from
// server/tests/generateSchedules.test.js, plus the payload table (§6.1) and the cases where the Java
// API deliberately differs (D1-D4, tests named [Dn]).
//
// Every search ends with exactly one `done` (an answer the page can show) or one `error` (the page
// says "Scheduler failed – please try again."), the API survives a missing, failing or stuck
// engine, and the engine is stopped when the student leaves or at the time limit.
const { readStream, openStream, searchPath, nonLog, logLines } = require('../lib/sse');
const engine = require('../lib/engine');
const serverLog = require('../lib/serverLog');
const { api } = require('../lib/http');
const env = require('../lib/env');

const D = (n, title) => `[D${n}] ${title}`;
const FAILED = 'The scheduler failed.';
const TIMED_OUT = 'The search took too long and was stopped.';
const NOT_UNDERSTOOD = 'The search request was not understood.';
const EMPTY_DONE = { event: 'done', data: '{"schedules":[]}' };

// The three lines the page reads for its progress text (Scheduler.tsx), as valid.sh prints them.
const PROGRESS = [
  '[Generator] after spot 1: 48 schedules built (total build time so far: 4ms)',
  'Scoring schedules...',
  'Total scoring time: 17ms for 48 schedules (0.354167ms per schedule)',
];

const TAC_115 = { classSpots: [{ classes: [{ classCode: 'TAC 115' }] }], preferences: {} };
const STREAM = '/api/generate-schedules-stream';

// payload: an object (sent as the page sends it: JSON, URL-encoded once), { raw: 'JSON text' }
// for values JSON.stringify can't write (-0, 1.0), or { path } for a request built by hand.
const pathFor = (payload) => {
  if (payload && payload.path !== undefined) return payload.path;
  if (payload && payload.raw !== undefined) return `${STREAM}?payload=${encodeURIComponent(payload.raw)}`;
  return searchPath(payload);
};

async function search(fake, payload = TAC_115, options) {
  engine.use(fake);
  const res = await readStream(pathFor(payload), options);
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
  return res;
}

const isSubsequence = (wanted, lines) => {
  let at = 0;
  for (const line of lines) if (at < wanted.length && line === wanted[at]) at++;
  return at === wanted.length;
};

const apiStillAnswers = async () => expect((await api().get('/api/test')).status).toBe(200);

afterEach(() => engine.killLeftover());

describe('the stream', () => {
  it('answers 200 text/event-stream, not to be cached', async () => {
    const res = await search('valid.sh');
    expect(res.headers['cache-control']).toBe('no-cache');
  });
});

describe('a search that works', () => {
  const answer = () => {
    const text = require('fs').readFileSync(`${engine.FAKES}/valid.sh`, 'utf8');
    return JSON.parse(text.match(/^\{"schedules":.*$/m)[0]);
  };

  it('sends the page\'s three progress lines as `log`, in order, then the answer as one `done`, last', async () => {
    const { events } = await search('valid.sh');
    expect(isSubsequence(PROGRESS, logLines(events))).toBe(true);
    expect(nonLog(events)).toHaveLength(1);
    const last = events[events.length - 1];
    expect(last.event).toBe('done');
    expect(JSON.parse(last.data)).toEqual(answer());
    expect(JSON.parse(last.data).schedules[0].classes[0].code).toBe('BUAD 307');
  });

  it(D(1, 'Express also sends every other line the engine prints before its answer, as `log`'), async () => {
    const { events } = await search('valid.sh');
    expect(logLines(events)).toHaveLength(15);
    expect(logLines(events)[0]).toBe('Generating all valid schedules from 2 spots...');
    expect(logLines(events)).toContain('  [Bundles] TAC 115: 16 options from 8 lectures');
  });

  it('sends nothing else when the engine prints only its answer', async () => {
    const { events } = await search('echo-args.sh');
    expect(events).toEqual([EMPTY_DONE]);
  });

  it('gives the engine the search: the courses, the preferences, the term, --json', async () => {
    const { events } = await search('echo-args.sh', {
      classSpots: [
        { classes: [{ classCode: 'TAC 115' }, { classCode: 'CSCI 170' }] },
        { classes: [{ classCode: 'BUAD 307' }, { classCode: '  ' }] },
      ],
      preferences: {
        timeOfDay: ['morning', 'evening'], daysOff: ['Friday'], classLength: 'shorter-frequent',
        avoidLabs: true, avoidDiscussions: false, excludeFullSections: false,
      },
    });
    expect(engine.args()).toEqual([
      '--class-spots', 'TAC 115,CSCI 170|BUAD 307',
      '--preferences', 'morning,evening|Friday|shorter-frequent|1|0|0',
      '--semester', env.semester(),
      '--json',
    ]);
    expect(events).toEqual([EMPTY_DONE]);
  });

  it('passes accented names in the answer through unchanged', async () => {
    const { events } = await search('accented.sh');
    const last = events[events.length - 1];
    expect(last.event).toBe('done');
    expect(JSON.parse(last.data).schedules[0].classes[0].sections[0].instructor).toBe('José Peña, Zoë Ångström');
  });

  it('drops the carriage return of a line ending in \\r\\n', async () => {
    const { events } = await search('crlf.sh');
    expect(logLines(events)).toEqual([PROGRESS[1], PROGRESS[2]]);
    expect(nonLog(events)).toEqual([EMPTY_DONE]);
  });

  it('counts an answer that starts mid-line (the text before it is a line of its own)', async () => {
    const { events } = await search('answer-mid-line.sh');
    expect(nonLog(events)).toEqual([EMPTY_DONE]);
  });

  it(D(1, 'Express sends the text before a mid-line answer as `log`'), async () => {
    const { events } = await search('answer-mid-line.sh');
    expect(logLines(events)).toEqual(['Diversifying schedules to ensure variety...']);
  });

  it('ignores a line after the answer (the answer runs from the marker to the last "]}")', async () => {
    const { events } = await search('answer-then-text.sh');
    expect(events).toEqual([EMPTY_DONE]);
  });
});

describe('a search that fails ends with one `error`, and the API keeps answering', () => {
  it.each([
    ['the engine reports an error ({"error": ...}, exit code 1)', 'engine-error.sh', 'the engine failed (exit code 1)'],
    ['the engine\'s database is down (stderr, then {"error": ...})', 'db-down.sh', 'the engine failed (exit code 1)'],
    ['the engine is killed mid-search', 'killed.sh', 'the engine failed (signal SIGKILL)'],
    ['the engine prints an answer, then dies', 'answer-then-killed.sh', 'the engine failed (signal SIGKILL)'],
    ['the answer is cut short', 'truncated.sh', 'the engine ended with no usable answer (none, or cut short)'],
    ['the engine ends without an answer', 'no-answer.sh', 'the engine ended with no usable answer (none, or cut short)'],
    ['a "]}" after the answer makes it unreadable', 'answer-then-brackets.sh', 'the engine ended with no usable answer (none, or cut short)'],
    ['the engine is missing', null, 'could not run the engine (ENOENT)'],
    ['the engine can\'t be started (not executable)', 'not-executable.sh', 'could not run the engine (EACCES)'],
  ])('%s', async (_label, fake, reason) => {
    const mark = serverLog.mark();
    const { events } = await search(fake);
    expect(nonLog(events)).toEqual([{ event: 'error', data: FAILED }]);
    expect(events[events.length - 1].event).toBe('error');
    expect(await serverLog.since(mark, { waitFor: reason })).toContain(`generate-schedules: ${reason}`);
    await apiStillAnswers();
  });

  it('logs the engine\'s stderr lines on the server as "[scheduler] [stderr] ..."', async () => {
    const mark = serverLog.mark();
    await search('db-down.sh');
    const log = await serverLog.since(mark, { waitFor: 'Connection to database failed' });
    expect(log).toContain('[scheduler] [stderr] Connection to database failed: connection to server at "db.example"');
  });

  it(D(1, 'Express sends the engine\'s {"error": ...} line and its stderr to the browser, as `log`'), async () => {
    const { events } = await search('db-down.sh');
    expect(logLines(events)).toContain('{"error":"Failed to get sections"}');
    expect(logLines(events).some((l) => l.startsWith('[stderr] Connection to database failed'))).toBe(true);
  });
});

describe('a bad search request gets one `error`, and no engine starts', () => {
  it.each([
    ['a payload that isn\'t JSON', { path: `${STREAM}?payload=not-json` }, NOT_UNDERSTOOD, 'bad search request ('],
    ['a payload that isn\'t valid percent-encoding once decoded', { path: `${STREAM}?payload=%257B%25` }, NOT_UNDERSTOOD, 'bad search request ('],
    ['class spots that aren\'t a list', { classSpots: 5 }, NOT_UNDERSTOOD, 'bad search request ('],
    // A program's arguments can't hold a NUL byte (the operating system's rule).
    ['a class code holding a NUL character', { classSpots: [{ classes: [{ classCode: 'TAC\u0000115' }] }] }, FAILED, 'could not start the engine ('],
  ])('%s', async (_label, payload, data, reason) => {
    const mark = serverLog.mark();
    const { events } = await search('valid.sh', payload);
    expect(events).toEqual([{ event: 'error', data }]);
    expect(engine.exists('engine.pid')).toBe(false);
    expect(await serverLog.since(mark, { waitFor: reason })).toContain(`generate-schedules: ${reason}`);
    await apiStillAnswers();
  });
});

// §6.1: what the page's JSON becomes on the engine's command line, copied from JavaScript's own
// rules (formatForCli in server.js). Each row runs one search on echo-args.sh.
describe('the payload: what reaches the engine (formatForCli)', () => {
  const prefs = ({ tod = 'no-preference', days = 'none', len = 'no-preference', labs = '0', disc = '0', full = '1' } = {}) =>
    [tod, days, len, labs, disc, full].join('|');
  const one = (classCode) => ({ classSpots: [{ classes: [{ classCode }] }] });
  const withPrefs = (preferences) => ({ classSpots: [], preferences });
  const raw = (text) => ({ raw: text });
  const rawPrefs = (json) => raw(`{"classSpots":[],"preferences":${json}}`);

  // label, payload, then the expected --class-spots and --preferences, or the `error` text
  const ROWS = [
    // The page's own request (Scheduler.tsx: spot ids, selected sections, every preference).
    ['the page\'s own request', {
      classSpots: [
        { id: 'k3j9x2a', classes: [{ classCode: 'TAC 115', selectedSections: { lecture: '31807' } }, { classCode: 'CSCI 170', selectedSections: {} }] },
        { id: 'p0q1r2s', classes: [{ classCode: 'BUAD 307', selectedSections: {} }] },
      ],
      preferences: { timeOfDay: ['morning'], daysOff: ['Friday'], classLength: 'shorter-frequent', avoidLabs: true, avoidDiscussions: false, excludeFullSections: true },
    }, 'TAC 115,CSCI 170|BUAD 307', prefs({ tod: 'morning', days: 'Friday', len: 'shorter-frequent', labs: '1' })],

    // The payload itself
    ['no payload parameter: an empty search', { path: STREAM }, '', prefs()],
    ['an empty object', {}, '', prefs()],
    ['a number as the payload', raw('5'), '', prefs()],
    ['a string as the payload', raw('"TAC 115"'), '', prefs()],
    ['true as the payload', raw('true'), '', prefs()],
    ['a list as the payload', raw('[1,2]'), '', prefs()],
    ['null as the payload', raw('null'), NOT_UNDERSTOOD],

    // classSpots
    ['classSpots null', { classSpots: null }, NOT_UNDERSTOOD],
    ['classSpots an object', { classSpots: {} }, NOT_UNDERSTOOD],
    ['a spot that is a number', { classSpots: [5] }, NOT_UNDERSTOOD],
    ['a spot without classes', { classSpots: [{}] }, NOT_UNDERSTOOD],
    ['a spot whose classes is null', { classSpots: [{ classes: null }] }, NOT_UNDERSTOOD],
    ['a spot whose classes is a string', { classSpots: [{ classes: 'TAC 115' }] }, NOT_UNDERSTOOD],
    ['a class that is null', { classSpots: [{ classes: [null] }] }, NOT_UNDERSTOOD],
    ['a spot with no classes is dropped', { classSpots: [{ classes: [] }, { classes: [{ classCode: 'TAC 115' }] }] }, 'TAC 115', prefs()],
    ['a class without a code is dropped', { classSpots: [{ classes: [{}, { classCode: 'TAC 115' }] }] }, 'TAC 115', prefs()],
    ['a spot whose codes are all blank is dropped', { classSpots: [{ classes: [{ classCode: ' ' }] }, { classes: [{ classCode: 'TAC 115' }] }] }, 'TAC 115', prefs()],

    // classCode
    ['a code with spaces around it', one('  TAC 115  '), 'TAC 115', prefs()],
    ['a code with the Unicode spaces JavaScript trims', one(' ﻿　TAC 115  '), 'TAC 115', prefs()],
    ['an empty code', one(''), '', prefs()],
    ['a code of spaces', one('   '), '', prefs()],
    ['a null code', one(null), '', prefs()],
    ['a code of 0', one(0), '', prefs()],
    ['a code of false', one(false), '', prefs()],
    ['a number as the code', one(115), NOT_UNDERSTOOD],
    ['true as the code', one(true), NOT_UNDERSTOOD],
    ['an object as the code', one({}), NOT_UNDERSTOOD],
    ['a list as the code', one(['TAC 115']), NOT_UNDERSTOOD],
    ['a code holding a newline', one('TAC\n115'), 'TAC\n115', prefs()],
    ['a code holding "," and "|"', one('A,B|C'), 'A,B|C', prefs()],
    ['an accented code', one('ÉCON 100'), 'ÉCON 100', prefs()],
    ['a code holding "%20" (decoded a second time)', one('TAC%20115'), 'TAC 115', prefs()],
    ['a code holding a stray "%"', one('TAC%115'), NOT_UNDERSTOOD],

    // preferences
    ['no preferences', { classSpots: [] }, '', prefs()],
    ['preferences null', withPrefs(null), NOT_UNDERSTOOD],
    ['preferences a number', withPrefs(5), '', prefs()],
    ['preferences a string', withPrefs('morning'), '', prefs()],
    ['preferences a list', withPrefs([]), '', prefs()],
    ['every preference at its default', withPrefs({ timeOfDay: [], daysOff: [], classLength: '', avoidLabs: false, avoidDiscussions: false, excludeFullSections: true }), '', prefs()],

    // timeOfDay (daysOff follows the same code)
    ['timeOfDay: one choice', withPrefs({ timeOfDay: ['afternoon'] }), '', prefs({ tod: 'afternoon' })],
    ['timeOfDay: three choices', withPrefs({ timeOfDay: ['morning', 'afternoon', 'evening'] }), '', prefs({ tod: 'morning,afternoon,evening' })],
    ['timeOfDay: an empty string (no length, so no preference)', withPrefs({ timeOfDay: '' }), '', prefs()],
    ['timeOfDay: a string', withPrefs({ timeOfDay: 'morning' }), NOT_UNDERSTOOD],
    ['timeOfDay: null', withPrefs({ timeOfDay: null }), NOT_UNDERSTOOD],
    ['timeOfDay: an object with a length', withPrefs({ timeOfDay: { length: 2 } }), NOT_UNDERSTOOD],
    ['timeOfDay: numbers, booleans and null, joined as JavaScript writes them', withPrefs({ timeOfDay: [1, true, null, 'x', false] }), '', prefs({ tod: '1,true,,x,false' })],
    ['timeOfDay: numbers written as JavaScript writes them', rawPrefs('{"timeOfDay":[1.0,1.5,-0,-0.0,0.1,1e-7,1e21,123456789012345678901,9007199254740993]}'),
      '', prefs({ tod: '1,1.5,0,0,0.1,1e-7,1e+21,123456789012345680000,9007199254740992' })],
    [D(6, 'timeOfDay: an object, read as no preference'), withPrefs({ timeOfDay: {} }), '', prefs()],
    [D(6, 'timeOfDay: an object inside, read as "[object Object]"'), withPrefs({ timeOfDay: [{}] }), '', prefs({ tod: '[object Object]' })],
    [D(6, 'timeOfDay: a list inside, read as its items joined'), withPrefs({ timeOfDay: [['a', 'b']] }), '', prefs({ tod: 'a,b' })],
    ['daysOff: two days', withPrefs({ daysOff: ['Monday', 'Friday'] }), '', prefs({ days: 'Monday,Friday' })],
    ['daysOff: an empty string', withPrefs({ daysOff: '' }), '', prefs()],
    ['daysOff: a string', withPrefs({ daysOff: 'Friday' }), NOT_UNDERSTOOD],

    // classLength: `x || 'no-preference'`, then written as JavaScript writes it
    ['classLength: longer', withPrefs({ classLength: 'longer' }), '', prefs({ len: 'longer' })],
    ['classLength: null', withPrefs({ classLength: null }), '', prefs()],
    ['classLength: 0', withPrefs({ classLength: 0 }), '', prefs()],
    ['classLength: false', withPrefs({ classLength: false }), '', prefs()],
    ['classLength: a number', withPrefs({ classLength: 90 }), '', prefs({ len: '90' })],
    ['classLength: 1.0 (a whole number)', rawPrefs('{"classLength":1.0}'), '', prefs({ len: '1' })],
    ['classLength: true', withPrefs({ classLength: true }), '', prefs({ len: 'true' })],
    [D(6, 'classLength: an object, read as "[object Object]"'), withPrefs({ classLength: {} }), '', prefs({ len: '[object Object]' })],
    [D(6, 'classLength: an empty list, read as ""'), withPrefs({ classLength: [] }), '', prefs({ len: '' })],
    [D(6, 'classLength: a list, read as its items joined'), withPrefs({ classLength: ['a', 'b'] }), '', prefs({ len: 'a,b' })],

    // avoidLabs / avoidDiscussions: JavaScript truthiness
    ['avoidLabs: "false" (a non-empty string is true)', withPrefs({ avoidLabs: 'false' }), '', prefs({ labs: '1' })],
    ['avoidLabs: 1', withPrefs({ avoidLabs: 1 }), '', prefs({ labs: '1' })],
    ['avoidLabs: 0', withPrefs({ avoidLabs: 0 }), '', prefs()],
    ['avoidLabs: -0', rawPrefs('{"avoidLabs":-0}'), '', prefs()],
    ['avoidLabs: ""', withPrefs({ avoidLabs: '' }), '', prefs()],
    ['avoidLabs: null', withPrefs({ avoidLabs: null }), '', prefs()],
    ['avoidLabs: an empty object or list (true)', withPrefs({ avoidLabs: [] }), '', prefs({ labs: '1' })],
    ['avoidDiscussions: true', withPrefs({ avoidDiscussions: true }), '', prefs({ disc: '1' })],
    ['avoidDiscussions: "0" (a non-empty string is true)', withPrefs({ avoidDiscussions: '0' }), '', prefs({ disc: '1' })],

    // excludeFullSections: only `false` turns it off
    ['excludeFullSections: false', withPrefs({ excludeFullSections: false }), '', prefs({ full: '0' })],
    ['excludeFullSections: null', withPrefs({ excludeFullSections: null }), '', prefs()],
    ['excludeFullSections: 0', withPrefs({ excludeFullSections: 0 }), '', prefs()],
    ['excludeFullSections: "false"', withPrefs({ excludeFullSections: 'false' }), '', prefs()],
  ];

  // Rest parameters: rows of 3 and of 4 values, and a test function declaring more parameters than
  // its row has would be handed Jest's `done` callback (and wait for it).
  it.each(ROWS)('%s', async (...row) => {
    const [, payload, spots, preferences] = row;
    const { events } = await search('echo-args.sh', payload);
    if (spots === NOT_UNDERSTOOD) {
      expect(events).toEqual([{ event: 'error', data: NOT_UNDERSTOOD }]);
      expect(engine.exists('engine.args')).toBe(false);
      return;
    }
    expect(engine.args()).toEqual(['--class-spots', spots, '--preferences', preferences, '--semester', env.semester(), '--json']);
    expect(events).toEqual([EMPTY_DONE]);
  });
});

describe('a search that runs too long', () => {
  it('is stopped at GENERATION_TIMEOUT_MS, with one `error`', async () => {
    const limit = env.generationTimeoutMs();
    const mark = serverLog.mark();
    const started = Date.now();
    const { events } = await search('slow.sh');
    const elapsed = Date.now() - started;

    expect(nonLog(events)).toEqual([{ event: 'error', data: TIMED_OUT }]);
    expect(elapsed).toBeGreaterThanOrEqual(limit - 100);
    expect(elapsed).toBeLessThan(limit + 5000);
    const pid = await engine.pid();
    expect(pid).not.toBeNull();
    expect(await engine.hasStopped(pid, 3000)).toBe(true);
    expect(await serverLog.since(mark, { waitFor: 'stopped the engine' }))
      .toContain(`generate-schedules: stopped the engine after ${limit} ms`);
  });

  it(D(2, 'Express sends nothing at all while the engine is silent (no keep-alive comment)'), async () => {
    const { events, comments } = await search('slow.sh');
    expect(comments).toEqual([]);
    expect(events).toEqual([
      { event: 'log', data: 'Generating all valid schedules from 1 spots...' },
      { event: 'error', data: TIMED_OUT },
    ]);
  });

  it('is stopped at the time limit even while the engine floods its output; nothing follows the `error`', async () => {
    const { events } = await search('chatty.sh', TAC_115, { keepLogs: false });
    expect(events).toEqual([{ event: 'error', data: TIMED_OUT }]);
    const pid = await engine.pid();
    expect(await engine.hasStopped(pid, 3000)).toBe(true);
    await apiStillAnswers();
  });
});

describe('a student who leaves mid-search', () => {
  it('stops the engine within 5 seconds', async () => {
    engine.use('slow.sh');
    const mark = serverLog.mark();
    const { leave } = await openStream(searchPath(TAC_115));
    const pid = await engine.pid();
    expect(pid).not.toBeNull();
    expect(engine.isRunning(pid)).toBe(true);

    leave();
    expect(await engine.hasStopped(pid, 5000)).toBe(true);
    expect(await serverLog.since(mark, { waitFor: 'left' }))
      .toContain('generate-schedules: the student left before the answer; stopped the engine');
    await apiStillAnswers();
  });
});

describe('the engine\'s environment', () => {
  it('holds the 5 database settings the engine reads (scheduler/main.cpp) and PATH', async () => {
    await search('env.sh');
    const vars = engine.environment();
    expect(vars).toMatchObject({
      USC_DB_NAME: process.env.CONTRACT_DB_NAME,
      USC_DB_USER: process.env.CONTRACT_DB_ADMIN_USER,
      USC_DB_PASSWORD: process.env.CONTRACT_DB_ADMIN_PASSWORD,
      USC_DB_HOST: process.env.CONTRACT_DB_HOST,
      USC_DB_PORT: process.env.CONTRACT_DB_PORT,
    });
    expect(vars.PATH).toBeTruthy();
  });

  it(D(4, 'Express also passes the rest of its environment: the login secret, the mail password'), async () => {
    await search('env.sh');
    const vars = engine.environment();
    expect(vars.JWT_SECRET).toBe(env.jwtSecret());
    expect(vars.SMTP_PASS).toBe(process.env.CONTRACT_SMTP_PASS);
    expect(vars.NODE_ENV).toBe('production');
  });
});

describe('engine output split across reads', () => {
  it('still answers `done` when a progress line arrives in two pieces', async () => {
    const { events } = await search('split-line.sh');
    expect(logLines(events)).toContain('Scoring schedules...');
    expect(nonLog(events)).toEqual([EMPTY_DONE]);
  });

  it(D(3, 'Express sends a line that arrives in two pieces as two `log` events'), async () => {
    const { events } = await search('split-line.sh');
    expect(logLines(events)).toEqual([
      'Scoring schedules...',
      'Total scoring ti',
      'me: 17ms for 48 schedules (0.354167ms per schedule)',
    ]);
  });

  it(D(3, 'Express misses an answer whose first characters arrive apart, and answers `error`'), async () => {
    const { events } = await search('split-marker.sh');
    expect(nonLog(events)).toEqual([{ event: 'error', data: FAILED }]);
  });

  it(D(3, 'Express garbles an accented name split between two reads'), async () => {
    const { events } = await search('split-utf8.sh');
    const last = events[events.length - 1];
    expect(last.event).toBe('done');
    expect(JSON.parse(last.data).schedules[0].classes[0].sections[0].instructor).toBe('Jos�� Peña');
  });
});
