// The class picker's routes (SPRING_BOOT_HANDOFF.md §2.2): /api/test, /api/active-semester,
// /api/available-classes and /api/class-sections/:code, on the test catalog (the engine's fixture
// of 16 real Spring 2027 courses plus TEST 400) and a few invented courses added here.
// The snapshot file records Express's answer for every fixture course; the Java API must give the
// same ones (CI runs Jest with --ci, so a missing snapshot fails instead of being written).
const { api, rawGet, mediaType } = require('../lib/http');
const { semester } = require('../lib/env');
const db = require('../lib/db');

const D = (n, title) => `[D${n}] ${title}`;
const sections = (code) => api().get(`/api/class-sections/${encodeURIComponent(code)}`);

// Invented courses: one in another term (never listed), and CTRT 100, whose sections cover each
// formatting rule of the sections answer.
const OTHER_TERM = 'CTRT 900';
const RULES = 'CTRT 100';
// section_number, type, days_of_week, start_time, end_time, instructors, enrolled, seats, parent
const RULE_SECTIONS = [
  ['00010', 'Lecture', '{Mon,Wed}', '10:00 am', '10:50 am', '{"Jane Doe"}', 10, 20, null],
  ['00011', 'Lecture', '{Tue}', '9:00 am', null, '{}', null, null, null],
  ['00012', 'Lecture', null, null, null, null, 0, 5, null],
  ['9', 'Lecture', '{}', '', '', '{NULL}', 7, 7, null],
  ['00013', 'Lab', '{Fri}', '2:00 pm', '3:50 pm', '{"","Jane Doe"," John Roe "}', 3, null, '00010'],
  ['00014', null, '{Thu}', '1:00 pm', '1:50 pm', '{"Jane Doe","John Roe","Ann Lee"}', 1, 2, '00011'],
  ['00015', '', '{Sat}', '8:00 am', '8:50 am', '{" "}', 0, 0, null],
];

beforeAll(async () => {
  await db.query('INSERT INTO courses (code, title, semester) VALUES ($1, $2, $3), ($4, $5, $6)',
    [OTHER_TERM, 'Invented: another term', '20263', RULES, 'Invented: the formatting rules', semester()]);
  const { rows: [course] } = await db.query('SELECT id FROM courses WHERE code = $1 AND semester = $2', [RULES, semester()]);
  for (const [number, type, days, start, end, instructors, enrolled, seats] of RULE_SECTIONS) {
    await db.query(
      `INSERT INTO sections (course_id, section_number, type, days_of_week, start_time, end_time, instructors,
                             num_students_enrolled, num_seats, location)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'THH 101')`,
      [course.id, number, type, days, start, end, instructors, enrolled, seats]);
  }
  for (const [number, , , , , , , , parent] of RULE_SECTIONS.filter((s) => s[8])) {
    await db.query(
      `UPDATE sections s SET parent_section_id = p.id FROM sections p
        WHERE s.course_id = $1 AND s.section_number = $2 AND p.course_id = $1 AND p.section_number = $3`,
      [course.id, number, parent]);
  }
});

afterAll(async () => {
  await db.query('DELETE FROM sections WHERE course_id IN (SELECT id FROM courses WHERE code = ANY($1))', [[RULES, OTHER_TERM]]);
  await db.query('DELETE FROM courses WHERE code = ANY($1)', [[RULES, OTHER_TERM]]);
  await db.close();
});

describe('GET /api/test and GET /api/active-semester', () => {
  it('/api/test answers {"message":"API is working!"} (the deploy\'s health check)', async () => {
    const res = await api().get('/api/test');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'API is working!' });
  });

  it('/api/active-semester answers the SEMESTER setting (not the built-in "20253")', async () => {
    const res = await api().get('/api/active-semester');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ semester: semester() });
  });
});

describe('GET /api/available-classes', () => {
  let all;
  beforeAll(async () => {
    const { rows } = await db.query(
      'SELECT DISTINCT code FROM courses WHERE semester = $1 ORDER BY code', [semester()]);
    all = rows.map((r) => r.code);
  });

  it('lists every course code of the live term, in the database\'s order (what the page asks for)', async () => {
    const res = await api().get('/api/available-classes');
    expect(res.status).toBe(200);
    expect(mediaType(res)).toBe('application/json');
    expect(res.body).toEqual({ classes: all });
    expect(all).toContain(RULES);
    expect(all).not.toContain(OTHER_TERM);
    expect(all.length).toBe(18);
  });

  it.each([
    ['csci', ['CSCI 170', 'CSCI 457'], 'letters in any case'],
    ['  tac ', ['TAC 115'], 'spaces around it trimmed'],
    ['CHEM 1', ['CHEM 105A', 'CHEM 115B'], 'a prefix with a space'],
    ['zzz', [], 'no match'],
    ['CTRT 9', [], 'only the live term'],
    ['CS_I', ['CSCI 170', 'CSCI 457'], '"_" matches any one character'],
  ])('q=%j lists the codes starting with it (%s)', async (q, expected) => {
    const res = await api().get('/api/available-classes').query({ q });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ classes: expected });
  });

  it.each([['   '], ['%'], ['_'], ['']])('q=%j lists everything', async (q) => {
    const res = await api().get('/api/available-classes').query({ q });
    expect(res.body).toEqual({ classes: all });
  });

  it(D(6, 'a repeated q gets 500 {"error":"Failed to fetch class list"}'), async () => {
    const res = await api().get('/api/available-classes?q=CS&q=TAC');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to fetch class list' });
  });

  it('a database error gets 500 {"error":"Failed to fetch class list"}', async () => {
    const res = await db.whileTableMissing('courses', () => api().get('/api/available-classes'));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to fetch class list' });
  });
});

describe('GET /api/class-sections/:code', () => {
  const FIXTURE = [
    'ACCT 371', 'AME 308', 'BISC 220', 'BUAD 307', 'BUAD 311', 'CE 108', 'CHEM 105A', 'CHEM 115B', 'COLT 102',
    'CORE 103', 'CSCI 170', 'CSCI 457', 'EE 510', 'MATH 511A', 'PHYS 135A', 'TAC 115', 'TEST 400',
  ];

  // The groups' order is part of the answer (first seen in the database's order); the snapshot of
  // the body alone wouldn't show it, since Jest sorts object keys when it prints them.
  it.each(FIXTURE.map((c) => [c]))('%s answers as Express recorded it', async (code) => {
    const res = await sections(code);
    expect(res.status).toBe(200);
    expect(mediaType(res)).toBe('application/json');
    expect({ groups: Object.keys(res.body), body: res.body }).toMatchSnapshot();
  });

  it('formats each section by the rules (an invented course with one section per rule)', async () => {
    const res = await sections(RULES);
    expect(res.status).toBe(200);
    // Grouped by type in lower case, a missing or empty type as "other"; groups and sections in
    // the order of `ORDER BY s.type, s.section_number` (so "9" after "00012": text order).
    expect(Object.keys(res.body)).toEqual(['other', 'lab', 'lecture']);
    expect(res.body).toEqual({
      other: [
        { id: '00015', professor: 'TBA', days: 'Sat', time: '8:00 am - 8:50 am', seats: '0/0', parent_section_number: null },
        { id: '00014', professor: 'Jane Doe, John Roe, Ann Lee', days: 'Thu', time: '1:00 pm - 1:50 pm', seats: '1/2', parent_section_number: '00011' },
      ],
      lab: [
        { id: '00013', professor: 'Jane Doe, John Roe', days: 'Fri', time: '2:00 pm - 3:50 pm', seats: '3/0', parent_section_number: '00010' },
      ],
      lecture: [
        { id: '00010', professor: 'Jane Doe', days: 'MonWed', time: '10:00 am - 10:50 am', seats: '10/20', parent_section_number: null },
        { id: '00011', professor: 'TBA', days: 'Tue', time: 'TBA', seats: '0/0', parent_section_number: null },
        { id: '00012', professor: 'TBA', days: '', time: 'TBA', seats: '0/5', parent_section_number: null },
        { id: '9', professor: 'TBA', days: '', time: 'TBA', seats: '7/7', parent_section_number: null },
      ],
    });
    // Each section has exactly these fields, in this order (the location isn't sent).
    for (const group of Object.values(res.body)) {
      for (const section of group) {
        expect(Object.keys(section)).toEqual(['id', 'professor', 'days', 'time', 'seats', 'parent_section_number']);
      }
    }
  });

  it('finds the course whatever the letters\' case and the spaces around the code', async () => {
    const expected = (await sections('ACCT 371')).body;
    expect(Object.keys(expected).length).toBeGreaterThan(0);
    for (const variant of ['acct 371', '  ACCT 371  ', 'Acct 371']) {
      const res = await sections(variant);
      expect(res.status).toBe(200);
      expect(res.body).toEqual(expected);
    }
  });

  it('decodes the code a second time: a code encoded twice (%2520 for the space) still matches', async () => {
    const expected = (await sections('ACCT 371')).body;
    const res = await rawGet('/api/class-sections/ACCT%2520371');
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual(expected);
  });

  it.each([['ZZZ 999'], ['CTRT 900'], [' ']])('%j answers {} (no such course this term, or blank)', async (code) => {
    const res = await sections(code);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
  });

  it('a code with a stray "%" is refused', async () => {
    const res = await rawGet('/api/class-sections/100%25');
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it(D(6, 'a code with a stray "%" gets 500 {"error":"Failed to fetch class sections"}'), async () => {
    const res = await rawGet('/api/class-sections/100%25');
    expect(res.status).toBe(500);
    expect(JSON.parse(res.body)).toEqual({ error: 'Failed to fetch class sections' });
  });

  it('a path that isn\'t valid percent-encoding gets 400', async () => {
    const res = await rawGet('/api/class-sections/%E0%A4%A');
    expect(res.status).toBe(400);
  });

  it(D(6, 'a path that isn\'t valid percent-encoding gets a 400 HTML page'), async () => {
    const res = await rawGet('/api/class-sections/%E0%A4%A');
    expect(String(res.headers['content-type'])).toMatch(/^text\/html/);
  });

  it('a database error gets 500 {"error":"Failed to fetch class sections"}', async () => {
    const res = await db.whileTableMissing('sections', () => sections('BUAD 307'));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to fetch class sections' });
  });
});
