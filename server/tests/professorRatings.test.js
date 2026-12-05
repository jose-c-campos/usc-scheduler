// Integration tests for GET /api/professor-ratings, the professor cards' ratings
// (claude/RMP_FIX_HANDOFF.md, Phase 4): real numbers or null, never made-up ones.
// Needs migrations 002 + 003 on the test database (CI's api-tests job applies them).
// The professors here are made up; each test run inserts them and removes them after.

// Set env vars before any require() so pool connections pick them up
process.env.USC_DB_HOST     = process.env.USC_DB_HOST     || 'localhost';
process.env.USC_DB_PORT     = process.env.USC_DB_PORT     || '5432';
process.env.USC_DB_NAME     = process.env.USC_DB_NAME     || 'usc_sched_test';
process.env.USC_DB_USER     = process.env.USC_DB_USER     || 'ci_user';
process.env.USC_DB_PASSWORD = process.env.USC_DB_PASSWORD || 'ci_password';
process.env.JWT_SECRET      = process.env.JWT_SECRET      || 'ci-test-jwt-secret';
process.env.NODE_ENV        = 'test';

const request = require('supertest');
const { app, pool } = require('../server');

// name, avg_rating, avg_difficulty, would_take_again_percent, rmp_match
const PROFESSORS = [
  ['Riley Rated',   4.5,  3.1,  80,   'confirmed'],
  ['Nora Nowta',    3.2,  2.0,  null, 'confirmed'],  // no review answered would-take-again
  ['Zara Zero',     2.0,  4.0,  0,    'confirmed'],  // every review said no: a real 0%
  ['Blake Blanked', null, null, null, 'rejected'],   // blanked by the RMP import
  ['Lee Legacy',    0,    0,    0,    null],         // an old row holding zeros
  ['Ann Leeson',    4.9,  2.2,  95,   'confirmed'],
  ['T.J. Wong',     4.1,  3.3,  70,   'confirmed'],
  ["Sam O'Neil",    null, null, null, 'rejected'],   // two spellings of one name: the exact one wins
  ['Sam ONeil',     3.9,  2.5,  60,   'confirmed'],
];
// professor, course_code (keyed by the USC code), avg_quality, avg_difficulty, num_reviews
const COURSE_RATINGS = [
  ['Riley Rated', 'PHIL 317',  4.8, 2.9, 6],
  ['Riley Rated', 'MUCO 233A', 4.0, 3.5, 2],
];
const NAMES = PROFESSORS.map(([name]) => name);

const removeRows = async () => {
  await pool.query(
    `DELETE FROM prof_course_ratings
      WHERE professor_id IN (SELECT id FROM professors WHERE name = ANY($1))`, [NAMES]);
  await pool.query('DELETE FROM professors WHERE name = ANY($1)', [NAMES]);
};

beforeAll(async () => {
  await removeRows();  // a run that crashed may have left them
  const ids = {};
  for (const [name, rating, difficulty, wta, match] of PROFESSORS) {
    const { rows } = await pool.query(
      `INSERT INTO professors (name, avg_rating, avg_difficulty, would_take_again_percent, rmp_match)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [name, rating, difficulty, wta, match]);
    ids[name] = rows[0].id;
  }
  for (const [name, code, quality, difficulty, reviews] of COURSE_RATINGS) {
    await pool.query(
      `INSERT INTO prof_course_ratings (professor_id, course_code, avg_quality, avg_difficulty, num_reviews)
       VALUES ($1, $2, $3, $4, $5)`,
      [ids[name], code, quality, difficulty, reviews]);
  }
});

afterAll(async () => {
  await removeRows();
  await pool.end();
});

const ratingsFor = (professors, courses) =>
  request(app).get('/api/professor-ratings').query(courses === undefined ? { professors } : { professors, courses });

describe('GET /api/professor-ratings: rated professors', () => {
  it('gives the overall and the course rating when the course has its own', async () => {
    const res = await ratingsFor('Riley Rated', 'PHIL 317');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      'Riley Rated': {
        quality: 4.5, difficulty: 3.1, would_take_again: 80,
        course_quality: 4.8, course_difficulty: 2.9,
      },
    });
  });

  it('finds a course rating whatever the spacing of the code', async () => {
    const res = await ratingsFor('Riley Rated', 'MUCO233A');
    expect(res.body['Riley Rated'].course_quality).toBe(4.0);
  });

  it('gives null for the course parts when the course has no rating of its own', async () => {
    // The card's Course bar then says "No ratings for this course yet"
    const res = await ratingsFor('Riley Rated', 'REL 125');
    expect(res.body['Riley Rated']).toEqual({
      quality: 4.5, difficulty: 3.1, would_take_again: 80,
      course_quality: null, course_difficulty: null,
    });
  });

  it('gives null for the course parts when no course is asked about', async () => {
    const res = await ratingsFor('Riley Rated');
    expect(res.body['Riley Rated'].quality).toBe(4.5);
    expect(res.body['Riley Rated'].course_quality).toBeNull();
  });

  it('gives null for a missing would-take-again, not 0', async () => {
    const res = await ratingsFor('Nora Nowta', 'PHIL 101');
    expect(res.body['Nora Nowta']).toEqual({
      quality: 3.2, difficulty: 2.0, would_take_again: null,
      course_quality: null, course_difficulty: null,
    });
  });

  it('keeps a real 0% would-take-again', async () => {
    const res = await ratingsFor('Zara Zero', 'PHIL 101');
    expect(res.body['Zara Zero'].would_take_again).toBe(0);
  });

  it('pairs each name with the course in the same position', async () => {
    const res = await ratingsFor('Nora Nowta,Riley Rated', 'PHIL 101,PHIL 317');
    expect(res.body['Nora Nowta'].course_quality).toBeNull();
    expect(res.body['Riley Rated'].course_quality).toBe(4.8);
  });

  it('ignores punctuation, spaces and case in names, like the engine', async () => {
    const res = await ratingsFor('TJ Wong', 'CSCI 103');
    expect(res.body['TJ Wong'].quality).toBe(4.1);
  });
});

describe('GET /api/professor-ratings: no rating means null, never made-up numbers', () => {
  it.each([
    ['a row the RMP import blanked', 'Blake Blanked'],
    ['an old row holding zeros', 'Lee Legacy'],
    ['a name with no row', 'Quinn Unknown'],
    ['a name the old mock list rated', 'Tracie Mayfield'],
  ])('gives null for %s', async (_label, name) => {
    const res = await ratingsFor(name, 'PHIL 317');
    expect(res.status).toBe(200);
    expect(res.body[name]).toBeNull();
  });

  it('does not give "Ann Lee" the rating of "Ann Leeson"', async () => {
    const res = await ratingsFor('Ann Lee,Ann Leeson', 'WRIT 150,WRIT 150');
    expect(res.body['Ann Lee']).toBeNull();
    expect(res.body['Ann Leeson'].quality).toBe(4.9);
  });

  it("does not lend a blanked name another spelling's rating", async () => {
    const res = await ratingsFor("Sam O'Neil,Sam O Neil", 'HIST 100,HIST 100');
    expect(res.body["Sam O'Neil"]).toBeNull();          // its own row: blanked
    expect(res.body['Sam O Neil'].quality).toBe(3.9);  // no exact row: the rated spelling
  });

  it('skips TBA', async () => {
    const res = await ratingsFor('TBA,Riley Rated', 'PHIL 317,PHIL 317');
    expect(Object.keys(res.body)).toEqual(['Riley Rated']);
  });
});

describe('GET /api/professor-ratings: errors', () => {
  it('returns 400 with no professors', async () => {
    const res = await request(app).get('/api/professor-ratings');
    expect(res.status).toBe(400);
  });

  it('returns 500 when the database fails, so the cards say "Ratings unavailable"', async () => {
    const query = jest.spyOn(pool, 'query').mockRejectedValueOnce(new Error('connection lost'));
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await ratingsFor('Riley Rated', 'PHIL 317');
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: 'Failed to fetch professor ratings' });
    } finally {
      query.mockRestore();
      quiet.mockRestore();
    }
  });
});
