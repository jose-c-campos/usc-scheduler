// GET /api/professor-ratings, the professor cards' ratings (SPRING_BOOT_HANDOFF.md §2.2): real
// numbers or null, never made-up ones. Ported from server/tests/professorRatings.test.js, plus the
// edges of the parameters. Requests are built the way the page's axios builds them (spaces as "+").
// The professors here are made up; they're added before and removed after.
const { api, axiosQuery, rawGet } = require('../lib/http');
const db = require('../lib/db');

// name, avg_rating, avg_difficulty, would_take_again_percent, rmp_match
const PROFESSORS = [
  ['Riley Rated', 4.5, 3.1, 80, 'confirmed'],
  ['Nora Nowta', 3.2, 2.0, null, 'confirmed'],          // no review answered would-take-again
  ['Zara Zero', 2.0, 4.0, 0, 'confirmed'],              // every review said no: a real 0%
  ['Blake Blanked', null, null, null, 'rejected'],      // blanked by the RMP import
  ['Lee Legacy', 0, 0, 0, null],                        // an old row holding zeros
  ['Ann Leeson', 4.9, 2.2, 95, 'confirmed'],
  ['T.J. Wong', 4.1, 3.3, 70, 'confirmed'],
  ["Sam O'Neil", null, null, null, 'rejected'],         // two spellings of one name: the exact one wins
  ['Sam ONeil', 3.9, 2.5, 60, 'confirmed'],
  ['Pat Precise', '3.333333333333333333', '1.10', '66.70', 'confirmed'], // NUMERIC → JS numbers
];
// professor, course_code (keyed by the USC code), avg_quality, avg_difficulty, num_reviews
const COURSE_RATINGS = [
  ['Riley Rated', 'PHIL 317', 4.8, 2.9, 6],
  ['Riley Rated', 'MUCO 233A', 4.0, 3.5, 2],
  ['Riley Rated', 'PHIL317', 1.5, 1.5, 1],              // the same course spelled without a space, fewer reviews
];
const NAMES = PROFESSORS.map(([name]) => name);

const removeRows = async () => {
  await db.query(`DELETE FROM prof_course_ratings
                   WHERE professor_id IN (SELECT id FROM professors WHERE name = ANY($1))`, [NAMES]);
  await db.query('DELETE FROM professors WHERE name = ANY($1)', [NAMES]);
};

beforeAll(async () => {
  await removeRows();
  const ids = {};
  for (const [name, rating, difficulty, wta, match] of PROFESSORS) {
    const { rows } = await db.query(
      `INSERT INTO professors (name, avg_rating, avg_difficulty, would_take_again_percent, rmp_match)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`, [name, rating, difficulty, wta, match]);
    ids[name] = rows[0].id;
  }
  for (const [name, code, quality, difficulty, reviews] of COURSE_RATINGS) {
    await db.query(`INSERT INTO prof_course_ratings (professor_id, course_code, avg_quality, avg_difficulty, num_reviews)
                    VALUES ($1, $2, $3, $4, $5)`, [ids[name], code, quality, difficulty, reviews]);
  }
});

afterAll(async () => {
  await removeRows();
  await db.close();
});

const ratingsFor = (professors, courses) =>
  api().get(`/api/professor-ratings?${axiosQuery(courses === undefined ? { professors } : { professors, courses })}`);

describe('GET /api/professor-ratings: rated professors', () => {
  it('gives the overall and the course rating when the course has its own', async () => {
    const res = await ratingsFor('Riley Rated', 'PHIL 317');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      'Riley Rated': { quality: 4.5, difficulty: 3.1, would_take_again: 80, course_quality: 4.8, course_difficulty: 2.9 },
    });
    expect(Object.keys(res.body['Riley Rated']))
      .toEqual(['quality', 'difficulty', 'would_take_again', 'course_quality', 'course_difficulty']);
  });

  it('finds a course rating whatever the spacing and case of the code', async () => {
    const res = await ratingsFor('Riley Rated', 'muco233a');
    expect(res.body['Riley Rated'].course_quality).toBe(4.0);
  });

  it('takes the course row with the most reviews when two spellings of the code match', async () => {
    const res = await ratingsFor('Riley Rated', 'PHIL 317');
    expect(res.body['Riley Rated'].course_quality).toBe(4.8);
  });

  it('gives null for the course parts when the course has no rating of its own', async () => {
    const res = await ratingsFor('Riley Rated', 'REL 125');
    expect(res.body['Riley Rated']).toEqual({
      quality: 4.5, difficulty: 3.1, would_take_again: 80, course_quality: null, course_difficulty: null,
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
      quality: 3.2, difficulty: 2.0, would_take_again: null, course_quality: null, course_difficulty: null,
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
    const res = await ratingsFor('tj wong', 'CSCI 103');
    expect(res.body['tj wong'].quality).toBe(4.1);
  });

  it('turns the database\'s numbers into JSON numbers the way JavaScript does', async () => {
    const res = await ratingsFor('Pat Precise');
    expect(res.text).toContain('"quality":3.3333333333333335');
    expect(res.body['Pat Precise']).toEqual({
      quality: 3.3333333333333335, difficulty: 1.1, would_take_again: 66.7, course_quality: null, course_difficulty: null,
    });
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
    expect(res.body).toEqual({ [name]: null });
  });

  it('does not give "Ann Lee" the rating of "Ann Leeson"', async () => {
    const res = await ratingsFor('Ann Lee,Ann Leeson', 'WRIT 150,WRIT 150');
    expect(res.body['Ann Lee']).toBeNull();
    expect(res.body['Ann Leeson'].quality).toBe(4.9);
  });

  it("does not lend a blanked name another spelling's rating", async () => {
    const res = await ratingsFor("Sam O'Neil,Sam O Neil", 'HIST 100,HIST 100');
    expect(res.body["Sam O'Neil"]).toBeNull();
    expect(res.body['Sam O Neil'].quality).toBe(3.9);
  });

  it.each([['TBA'], ['tba'], [' Tba ']])('skips %j (no key at all)', async (tba) => {
    const res = await ratingsFor(`${tba},Riley Rated`, 'PHIL 317,PHIL 317');
    expect(Object.keys(res.body)).toEqual(['Riley Rated']);
  });

  it('skips blank names', async () => {
    const res = await ratingsFor(' ,Riley Rated,,', 'PHIL 317,PHIL 317');
    expect(Object.keys(res.body)).toEqual(['Riley Rated']);
  });
});

describe('GET /api/professor-ratings: the parameters', () => {
  it('keys each answer by the name as sent (trimmed); braces and quotes are ignored when looking it up', async () => {
    const res = await ratingsFor(' {"Riley Rated"} ', 'PHIL 317');
    expect(res.body).toEqual({
      '{"Riley Rated"}': { quality: 4.5, difficulty: 3.1, would_take_again: 80, course_quality: 4.8, course_difficulty: 2.9 },
    });
  });

  it('keeps the first position of a repeated name, with the last one\'s answer', async () => {
    const res = await ratingsFor('Riley Rated,Zara Zero,Riley Rated', 'PHIL 317,PHIL 101,REL 125');
    expect(Object.keys(res.body)).toEqual(['Riley Rated', 'Zara Zero']);
    expect(res.body['Riley Rated'].course_quality).toBeNull();
  });

  it('answers in the order the names were sent', async () => {
    const res = await ratingsFor('Zara Zero,Quinn Unknown,Riley Rated,Ann Leeson');
    expect(Object.keys(res.body)).toEqual(['Zara Zero', 'Quinn Unknown', 'Riley Rated', 'Ann Leeson']);
  });

  it('ignores courses beyond the names, and names beyond the courses get the overall rating', async () => {
    const extra = await ratingsFor('Riley Rated', 'PHIL 317,MUCO 233A,REL 125');
    expect(extra.body['Riley Rated'].course_quality).toBe(4.8);
    const fewer = await ratingsFor('Zara Zero,Riley Rated', 'PHIL 101');
    expect(fewer.body['Riley Rated'].course_quality).toBeNull();
    expect(fewer.body['Riley Rated'].quality).toBe(4.5);
  });

  it('an empty course in its position means the overall rating', async () => {
    const res = await ratingsFor('Zara Zero,Riley Rated', 'PHIL 101,');
    expect(res.body['Riley Rated'].course_quality).toBeNull();
  });

  it('reads a repeated parameter as its values joined with commas', async () => {
    const res = await api().get('/api/professor-ratings?professors=Zara+Zero&professors=Riley+Rated&courses=PHIL+101&courses=PHIL+317');
    expect(Object.keys(res.body)).toEqual(['Zara Zero', 'Riley Rated']);
    expect(res.body['Riley Rated'].course_quality).toBe(4.8);
  });

  it('decodes the names a second time: a name encoded twice (%2520 for the space) still matches', async () => {
    const res = await rawGet('/api/professor-ratings?professors=Riley%2520Rated&courses=PHIL%2520317');
    expect(JSON.parse(res.body)['Riley Rated'].course_quality).toBe(4.8);
  });

  it('a name with a stray "%" gets 500 {"error":"Failed to fetch professor ratings"}', async () => {
    const res = await rawGet('/api/professor-ratings?professors=100%25');
    expect(res.status).toBe(500);
    expect(JSON.parse(res.body)).toEqual({ error: 'Failed to fetch professor ratings' });
  });

  it('a name of only spaces answers {}', async () => {
    const res = await ratingsFor(' ');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
  });
});

describe('GET /api/professor-ratings: errors', () => {
  it.each([
    ['no professors parameter', '/api/professor-ratings'],
    ['an empty professors parameter', '/api/professor-ratings?professors='],
    ['only courses', '/api/professor-ratings?courses=PHIL+317'],
  ])('%s gets 400 {"error":"No professors specified"}', async (_label, path) => {
    const res = await api().get(path);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'No professors specified' });
  });

  it('a database error gets 500 {"error":"Failed to fetch professor ratings"} (the cards say "Ratings unavailable")', async () => {
    const res = await db.whileTableMissing('professors', () => ratingsFor('Riley Rated', 'PHIL 317'));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to fetch professor ratings' });
  });

  it('a database error on the course ratings also gets 500', async () => {
    const res = await db.whileTableMissing('prof_course_ratings', () => ratingsFor('Riley Rated', 'PHIL 317'));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to fetch professor ratings' });
  });

});
