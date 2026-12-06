/* ─────────────────────────────  server.js  ───────────────────────────── */
const express    = require('express');
const cors       = require('cors');
const bodyParser = require('body-parser');
const path       = require('path');
const fs         = require('fs');
const { spawn }  = require('child_process');
const { Pool }   = require('pg');

// Import routes
const authRoutes = require('./routes/auth');
const scheduleRoutes = require('./routes/schedules');

const app       = express();
const PORT      = process.env.PORT || 3001;
const SEMESTER  = process.env.SEMESTER || '20253';                      // allow override via env
const schedulerPath = path.resolve(__dirname, '../scheduler/build/scheduler');

// Do not force NODE_ENV here; respect container/platform setting

/* ───────── middleware ───────── */
// Robust CORS setup for both development and production
app.use(cors({
  origin: function(origin, callback) {
    // Allow requests with no origin (like mobile apps, curl requests)
    if (!origin) return callback(null, true);

    const isProduction = process.env.NODE_ENV === 'production';
    if (!isProduction) {
      // In development, allow any localhost origin
      if (origin.match(/^https?:\/\/localhost:[0-9]+$/) ||
          origin.match(/^https?:\/\/127\.0\.0\.1:[0-9]+$/)) {
        return callback(null, true);
      }
    }

    // In production, allow list from env ALLOWED_ORIGINS (comma-separated)
    const envOrigins = (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    if (envOrigins.length > 0 && envOrigins.includes(origin)) {
      return callback(null, true);
    }

    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

/* ───────── Routes ───────── */
app.use('/api/auth', authRoutes);
app.use('/api/schedules', scheduleRoutes);

// Simple test endpoint directly in server.js
app.get('/api/test', (req, res) => {
  res.json({ message: 'API is working!' });
});

// The single source of truth for "which semester is live". The frontend
// stamps this on saved schedules. It is deliberately the same SEMESTER
// constant used for class lookups and passed to the C++ engine, so a saved
// schedule's semester always matches the data it was generated from.
app.get('/api/active-semester', (req, res) => {
  res.json({ semester: SEMESTER });
});

// Direct debug endpoint to test schedules route
app.get('/api/schedules-test', (req, res) => {
  res.json({ message: 'Schedules test endpoint in server.js' });
});

/* ───────── Postgres pool ───────── */
const pool = new Pool({
  host:     process.env.USC_DB_HOST     || 'localhost', // Docker container is mapped to localhost
  port:     Number(process.env.USC_DB_PORT) || 5432,
  database: process.env.USC_DB_NAME     || 'usc_sched',
  user:     process.env.USC_DB_USER,     // required via env
  password: process.env.USC_DB_PASSWORD  // required via env
});

// Validate presence of required credentials early
if (!process.env.USC_DB_USER || !process.env.USC_DB_PASSWORD) {
  console.error('Database credentials missing: ensure USC_DB_USER and USC_DB_PASSWORD are set');
}

// If a custom schema is provided, set search_path when clients connect
const customSchema = process.env.USC_DB_SCHEMA;
if (customSchema) {
  pool.on('connect', client => {
    const schemas = String(customSchema)
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
      .join(', ');
    if (schemas) {
      client.query(`SET search_path TO ${schemas}, public`).catch(() => {/* ignore */});
    }
  });
}

/* ───────── helpers ───────── */
// A section USC hasn't assigned an instructor to shows 'TBA': never a blank,
// and never a guessed name. pg returns sections.instructors (TEXT[]) as an
// array, so an unassigned section arrives as [] (blank entries are dropped);
// '{}' is the same empty array as unparsed text. Before 2026-11-17 an empty
// array came back as '' and the dropdown read ", MW, 5:00 pm…".
const formatProfessor = raw => {
  const names = !raw ? ''
    : Array.isArray(raw)
      ? raw.map(n => String(n ?? '').trim()).filter(Boolean).join(', ')
      : String(raw).replace(/[{}"]/g, '').split(',')[0].trim();
  return names || 'TBA';
};

const timeRange = (start, end) => (start && end ? `${start} - ${end}` : 'TBA');

/* --------------------------------------------------------------------- */
/*  GET  /api/available‑classes                                           */
/* --------------------------------------------------------------------- */
app.get('/api/available-classes', async (req, res) => {
  try {
    const q    = (req.query.q || '').trim().toUpperCase();
    const like = q ? `${q}%` : '%';

    const { rows } = await pool.query(
      `SELECT DISTINCT code
         FROM courses
        WHERE semester = $1
          AND code ILIKE $2
        ORDER BY code`,
      [SEMESTER, like]
    );

    res.json({ classes: rows.map(r => r.code) });
  } catch (err) {
    console.error('available-classes:', err);
    res.status(500).json({ error: 'Failed to fetch class list' });
  }
});

/* --------------------------------------------------------------------- */
/*  GET  /api/class-sections/:code                                       */
/* --------------------------------------------------------------------- */
app.get('/api/class-sections/:code', async (req, res) => {
  try {
    const code = decodeURIComponent(req.params.code).trim().toUpperCase();
    if (!code) return res.json({});

    const { rows } = await pool.query(
      `SELECT s.section_number,
              s.type,
              s.days_of_week,
              s.start_time,
              s.end_time,
              s.location,
              s.num_students_enrolled,
              s.num_seats,
              s.instructors,
              p.section_number AS parent_section_number
         FROM sections s
    LEFT JOIN sections p ON p.id = s.parent_section_id
         JOIN courses  c ON c.id = s.course_id
        WHERE c.code     = $1
          AND c.semester = $2
        ORDER BY s.type, s.section_number`,
      [code, SEMESTER]
    );

    /* group rows by section type for the React component */
    const grouped = {};
    rows.forEach(r => {
      const typeKey = (r.type || 'other').toLowerCase();
      const days =
        Array.isArray(r.days_of_week)
          ? r.days_of_week.join('')
          : (r.days_of_week || '').replace(/[{}"]/g, '');

      if (!grouped[typeKey]) grouped[typeKey] = [];
      grouped[typeKey].push({
        id:   r.section_number,
        professor: formatProfessor(r.instructors),
        days,
        time:  timeRange(r.start_time, r.end_time),
        seats: `${r.num_students_enrolled || 0}/${r.num_seats || 0}`,
        parent_section_number: r.parent_section_number
      });
    });

    res.json(grouped);
  } catch (err) {
    console.error(`class-sections (${req.params.code}):`, err);
    res.status(500).json({ error: 'Failed to fetch class sections' });
  }
});

/* --------------------------------------------------------------------- */
/*  GET  /api/generate‑schedules‑stream   (Server‑Sent Events)            */
/* --------------------------------------------------------------------- */
app.get('/api/generate-schedules-stream', (req, res) => {
  const writeLogLine = (line) => {
    const clean = String(line).replace(/\r/g, '');
    if (!clean.trim()) 
      return;          // ignore blank lines
    console.log('[scheduler]', clean);  // keep a copy in the server log
    res.write(`event: log\ndata: ${clean}\n\n`);
  };
  /*  SSE headers  */
  res.writeHead(200, {
    'Content-Type':  'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection:      'keep-alive'
  });

  try {
    const payload = JSON.parse(decodeURIComponent(req.query.payload || '%7B%7D'));
    const { formattedSpots, formattedPrefs } = formatForCli(payload);
    const args = [
      '--class-spots',  formattedSpots,
      '--preferences',  formattedPrefs,
      '--semester',     SEMESTER,
      '--json'
    ];

    const cpp = spawn(schedulerPath, args, { env: process.env });

    let jsonTail = '';
    let seenJson = false;
    cpp.stdout.on('data', chunk => {
      const txt = chunk.toString();
      if (!seenJson) {
        const idx = txt.indexOf('{"schedules":');
        if (idx !== -1) {
          seenJson = true;
          // only log everything BEFORE the JSON starts
          txt.slice(0, idx).split(/\r?\n/).forEach(writeLogLine);
          jsonTail += txt.slice(idx);
        } else {
          txt.split(/\r?\n/).forEach(writeLogLine);
        }
      } else {
        jsonTail += txt;          // we’re inside the JSON block now
      }
    });


    cpp.stderr.on('data', data =>
      data.toString()
      .split(/\r?\n/)
      .forEach(l => writeLogLine(`[stderr] ${l}`))
    );

    cpp.on('close', () => {
      const start = jsonTail.indexOf('{\"schedules\":');
      const end   = jsonTail.lastIndexOf(']}') + 2;
      const raw   = start > -1 ? jsonTail.slice(start, end) : '{}';
      const compact = JSON.stringify(JSON.parse(raw));
      res.write(`event: done\ndata: ${compact}\n\n`);
      res.end();
    });
  } catch (err) {
    res.write(`event: error\\ndata: ${err.message}\\n\\n`);
    res.end();
  }
});

/* --------------------------------------------------------------------- */
/*  GET  /api/professor-ratings                                          */
/* --------------------------------------------------------------------- */
// The professor cards' ratings (the schedule preview, saved schedules and the
// generated results). ?professors=A,B&courses=X,Y pairs each name with the
// course its card is for, by position; one professor per name (the frontend
// splits co-taught sections).
//
// Per name, never a made-up number (claude/RMP_FIX_HANDOFF.md, Phase 4):
//   - no rating (no row, or a row the RMP import blanked): null, and every
//     bar on the card says "No ratings yet";
//   - rated: { quality, difficulty, would_take_again, course_quality,
//     course_difficulty }, where a part we don't have is null and its bar says
//     "No ratings yet": course_quality and course_difficulty unless there's a
//     per-course row for this course, would_take_again when no review
//     answered it;
//   - TBA: skipped, no key.
// A database error fails the whole request (500): the cards then say
// "Ratings unavailable".
//
// Names are compared the way the engine's course query compares them (case,
// spaces and punctuation ignored: "T.J. Wong" = "TJ Wong"), never by
// substring: the old ILIKE '%name%' fallback gave "Ann Lee" the rating of
// "Ann Leeson", and would lend a blanked name someone else's.
const SAME_NAME = `lower(regexp_replace(p.name, '[^A-Za-z0-9]', '', 'g'))
                 = lower(regexp_replace($1, '[^A-Za-z0-9]', '', 'g'))`;

// The course query: the same match as the engine's (scheduler/database.cpp).
const COURSE_RATING_SQL = `
  SELECT p.avg_rating               AS quality,
         p.avg_difficulty           AS difficulty,
         p.would_take_again_percent AS would_take_again,
         pcr.avg_quality            AS course_quality,
         pcr.avg_difficulty         AS course_difficulty
    FROM professors p
    JOIN prof_course_ratings pcr ON p.id = pcr.professor_id
   WHERE ${SAME_NAME}
     AND lower(regexp_replace(pcr.course_code, '[^A-Za-z0-9]', '', 'g'))
       = lower(regexp_replace($2, '[^A-Za-z0-9]', '', 'g'))
   ORDER BY pcr.num_reviews DESC
   LIMIT 1`;

// No per-course row: the professor's overall rating. If two rows are the same
// name once punctuation is ignored, the exact spelling wins, then a rated row.
const OVERALL_RATING_SQL = `
  SELECT p.avg_rating               AS quality,
         p.avg_difficulty           AS difficulty,
         p.would_take_again_percent AS would_take_again
    FROM professors p
   WHERE ${SAME_NAME}
   ORDER BY (p.name = $1) DESC, (p.avg_rating IS NOT NULL) DESC, p.id
   LIMIT 1`;

// pg returns NUMERIC as text. RMP's ratings and difficulty run 1-5, so 0
// means none; would-take-again is a percentage where 0 is a real answer.
const numberOrNull = v => {
  const n = v === null || v === undefined ? NaN : Number(v);
  return Number.isFinite(n) ? n : null;
};
const ratingOrNull = v => {
  const n = numberOrNull(v);
  return n !== null && n > 0 ? n : null;
};

// One row → the route's value for that name (null = no rating).
const toCardRating = row => {
  const quality = row ? ratingOrNull(row.quality) : null;
  if (quality === null) return null;
  return {
    quality,
    difficulty:        ratingOrNull(row.difficulty),
    would_take_again:  numberOrNull(row.would_take_again),
    course_quality:    ratingOrNull(row.course_quality),
    course_difficulty: ratingOrNull(row.course_difficulty)
  };
};

app.get('/api/professor-ratings', async (req, res) => {
  try {
    const professors = req.query.professors;
    const courseCodes = req.query.courses;

    if (!professors) {
      return res.status(400).json({ error: 'No professors specified' });
    }

    // Split the comma-separated lists
    const professorList = decodeURIComponent(professors).split(',').map(p => p.trim());
    const courseList = courseCodes ? decodeURIComponent(courseCodes).split(',').map(c => c.trim()) : [];

    const ratings = {};
    for (let i = 0; i < professorList.length; i++) {
      const profName = professorList[i];
      const courseCode = i < courseList.length ? courseList[i] : '';

      if (!profName || profName.toLowerCase() === 'tba') continue;

      // Strip braces and quotes, as the engine does
      const cleanName = profName.replace(/[{}"]/g, '').trim();

      let row = null;
      if (courseCode) {
        row = (await pool.query(COURSE_RATING_SQL, [cleanName, courseCode])).rows[0] || null;
      }
      if (!row) {
        row = (await pool.query(OVERALL_RATING_SQL, [cleanName])).rows[0] || null;
      }
      ratings[profName] = toCardRating(row);
    }

    res.json(ratings);
  } catch (err) {
    console.error('professor-ratings:', err);
    res.status(500).json({ error: 'Failed to fetch professor ratings' });
  }
});

/* --------------------------------------------------------------------- */
/*  GET  /api/mock-professor                                             */
/* --------------------------------------------------------------------- */
app.get('/api/mock-professor', (req, res) => {
  console.log('Mock professor API hit');
  const mockData = {
    'Tracie Mayfield': {
      quality: 4.6,
      difficulty: 2.9,
      would_take_again: 92,
      course_quality: 4.5,
      course_difficulty: 3.0
    }
  };
  res.json(mockData);
});

/* --------------------------------------------------------------------- */
/*  POST /api/generate‑schedules   (existing JSON endpoint)               */
/* --------------------------------------------------------------------- */
app.post('/api/generate-schedules', async (req, res) => {
  /* left unchanged – use the body‑based flow as you had before */
  res.status(404).json({ error: 'Not re‑implemented in this snippet.' });
});

/* --------------------------------------------------------------------- */
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`=================================================================`);
    console.log(`✅ Server listening on http://localhost:${PORT}`);
    console.log(`=================================================================`);
    console.log('Available routes:');
    console.log(`- GET /api/test                     (test server connection)`);
    console.log(`- GET /api/active-semester          (active semester code: ${SEMESTER})`);
    console.log(`- GET /api/available-classes        (get list of classes)`);
    console.log(`- GET /api/class-sections/:code     (get sections for a class)`);
    console.log(`- GET /api/professor-ratings        (get professor ratings)`);
    console.log(`- GET /api/generate-schedules-stream (generate schedules via SSE)`);
    console.log(`- POST /api/auth/signup             (create a new user account)`);
    console.log(`- POST /api/auth/login              (login with email/password)`);
    console.log(`- GET /api/auth/profile             (get user profile, requires token)`);
    console.log(`- POST /api/auth/forgot-password    (request a password reset)`);
    console.log(`- POST /api/auth/reset-password     (reset password with token)`);
    console.log(`- GET /api/schedules/user           (get user's saved schedules, requires token)`);
    console.log(`- POST /api/schedules               (save a new schedule, requires token)`);
    console.log(`- GET /api/schedules/:id            (get a specific schedule, requires token)`);
    console.log(`- PUT /api/schedules/:id            (update a saved schedule, requires token)`);
    console.log(`- DELETE /api/schedules/:id         (delete a saved schedule, requires token)`);
    console.log(`=================================================================`);
  });
}

module.exports = { app, pool, formatProfessor };
/* ────────────────────────────────────────────────────────────────────── */

/* ---------- helpers for the SSE route ---------- */
function formatForCli({ classSpots = [], preferences = {} }) {
  /* class spots */
  const formattedSpots = classSpots
    .map(spot => spot.classes
      .filter(c => c.classCode && c.classCode.trim())
      .map(c => c.classCode.trim())
      .join(','))
    .filter(Boolean)
    .join('|');

  /* prefs */
  const {
    timeOfDay = [], daysOff = [], classLength = '',
    avoidLabs = false, avoidDiscussions = false, excludeFullSections = true
  } = preferences;

  const formattedPrefs = [
    timeOfDay.length ? timeOfDay.join(',') : 'no-preference',
    daysOff.length   ? daysOff.join(',')   : 'none',
    classLength || 'no-preference',
    avoidLabs          ? '1' : '0',
    avoidDiscussions   ? '1' : '0',
    excludeFullSections !== false ? '1' : '0'
  ].join('|');

  return { formattedSpots, formattedPrefs };
}


