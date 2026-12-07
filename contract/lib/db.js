// The suite's own connection to the contract database (never the API's): it adds the rows a test
// needs, reads what the API wrote, and makes the API's queries fail on purpose.
const { Pool } = require('pg');
const { dbUrl } = require('./env');

let pool = null;
const db = () => {
  if (!pool) pool = new Pool({ connectionString: dbUrl(), max: 2 });
  return pool;
};

const query = (text, params) => db().query(text, params);

// The API's queries on `table` fail while fn runs ("relation does not exist"), the way a database
// error would; the table is renamed back afterwards, whatever happens.
async function whileTableMissing(table, fn) {
  if (!/^[a-z_]+$/.test(table)) throw new Error(`unexpected table name: ${table}`);
  await query(`ALTER TABLE ${table} RENAME TO ${table}_contract_missing`);
  try {
    return await fn();
  } finally {
    await query(`ALTER TABLE ${table}_contract_missing RENAME TO ${table}`);
  }
}

async function close() {
  if (pool) await pool.end();
  pool = null;
}

module.exports = { query, whileTableMissing, close };
