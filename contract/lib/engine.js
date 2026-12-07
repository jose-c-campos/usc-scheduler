// The fake engines (fixtures/engines/). The API under test runs $CONTRACT_TMP/engine (its
// SCHEDULER_PATH); use() points that link at one fake before a search. No link at all is "the
// engine is missing", and a link to the mode-644 fake is "the engine can't be started": the
// API's own start-up of the program fails, as it would with a missing or broken binary.
// Each fake writes its process id to engine.pid next to the link (not an environment variable,
// which the Java API doesn't pass on, D4), so a test can check from outside the API that the
// process was stopped.
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('./env');

const FAKES = path.join(__dirname, '..', 'fixtures', 'engines');
const file = (name) => path.join(tmpDir(), name);
const OUTPUTS = ['engine.pid', 'engine.args', 'engine.env'];

function use(fake) {
  fs.rmSync(file('engine'), { force: true });
  for (const name of OUTPUTS) fs.rmSync(file(name), { force: true });
  if (fake) fs.symlinkSync(path.join(FAKES, fake), file('engine'));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntil(check, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value || Date.now() >= end) return value;
    await sleep(25);
  }
}

function readPid() {
  try {
    const pid = Number(fs.readFileSync(file('engine.pid'), 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

// The running fake's process id, once it has written it (null if it never did within `ms`).
const pid = (ms = 5000) => waitUntil(readPid, ms);

function isRunning(processId) {
  try {
    process.kill(processId, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

// True once the process is gone (within `ms`).
const hasStopped = (processId, ms) => waitUntil(() => !isRunning(processId), ms);

// A fake the API failed to stop doesn't outlive its test.
function killLeftover() {
  const processId = readPid();
  if (processId && isRunning(processId)) {
    try { process.kill(processId, 'SIGKILL'); } catch { /* already gone */ }
  }
}

// The arguments echo-args.sh received, exactly (each was written with a NUL after it).
function args() {
  const text = fs.readFileSync(file('engine.args')).toString('utf8');
  return text.split('\0').slice(0, -1);
}

// The environment env.sh received, as { NAME: value }.
function environment() {
  const vars = {};
  for (const line of fs.readFileSync(file('engine.env'), 'utf8').split('\n')) {
    const eq = line.indexOf('=');
    if (eq > 0) vars[line.slice(0, eq)] = line.slice(eq + 1);
  }
  return vars;
}

const exists = (name) => fs.existsSync(file(name));

module.exports = { FAKES, use, pid, isRunning, hasStopped, killLeftover, args, environment, exists, sleep, waitUntil };
