// The suite's settings (scripts/settings.sh), and its one safety rule: every address must be this
// machine. The suite writes to its database (accounts, saved schedules, made-up professors) and
// renames tables there to make the API's queries fail, so it must never reach the live site or
// its database.
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: run the suite through contract/scripts/run.sh`);
  return value;
}

function local(name) {
  const value = required(name);
  const { hostname } = new URL(value);
  if (!LOCAL.has(hostname)) throw new Error(`${name} must point at this machine, not ${hostname}`);
  return value;
}

module.exports = {
  apiUrl: () => local('API_URL'),
  dbUrl: () => local('CONTRACT_DB_URL'),
  mailpitUrl: () => local('MAILPIT_URL'),
  apiLog: () => required('API_LOG'),
  tmpDir: () => required('CONTRACT_TMP'),
  semester: () => required('CONTRACT_SEMESTER'),
  jwtSecret: () => required('CONTRACT_JWT_SECRET'),
  allowedOrigins: () => required('CONTRACT_ALLOWED_ORIGINS').split(',').map((s) => s.trim()),
  appUrl: () => required('CONTRACT_APP_URL'),
  generationTimeoutMs: () => Number(required('CONTRACT_GENERATION_TIMEOUT_MS')),
  // Which API is under test: 'express' today; 'java' from Phase 1.
  apiKind: () => process.env.API_KIND || 'express',
};
