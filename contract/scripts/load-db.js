// Recreates the contract database and loads the schema and the test catalog: the engine's
// fixture of 16 real Spring 2027 courses with placeholder instructors and invented ratings
// (scheduler/tests/fixtures/). The suite adds and removes its own rows on top.
// Only ever on this machine (lib/env.js refuses anything else).
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { dbUrl } = require('../lib/env');

const ROOT = path.resolve(__dirname, '..', '..');
const FILES = [
  'server/database/migrations/create_users_table.sql',
  'server/database/migrations/002_scheduling_schema.sql',
  'server/database/migrations/003_rmp_match.sql',
  'scheduler/tests/fixtures/spring2027.sql',
  'scheduler/tests/fixtures/ratings_edge_cases.sql',
];

async function main() {
  const url = new URL(dbUrl());
  const name = decodeURIComponent(url.pathname.slice(1));
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unexpected database name: ${name}`);

  const serverUrl = new URL(url);
  serverUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: serverUrl.toString() });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();

  const db = new Client({ connectionString: url.toString() });
  await db.connect();
  for (const file of FILES) await db.query(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const { rows } = await db.query('SELECT count(*)::int AS courses FROM courses');
  await db.end();
  console.log(`contract database ${name}: schema and test catalog loaded (${rows[0].courses} courses)`);
}

main().catch((err) => {
  console.error(`load-db: ${err.message}`);
  process.exit(1);
});
