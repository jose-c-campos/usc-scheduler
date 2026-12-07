// The API's log (its stdout and stderr, written to $API_LOG by scripts/run.sh).
// - since(): what a request added, for the reasons the Generate route logs in Express's words
//   (SPRING_BOOT_HANDOFF.md §6.3).
// - remember(): every secret a test sees (login and reset tokens, reset links, passwords, schedule
//   names); tests/logHygiene.test.js, which runs last, checks that none of them reached the log.
//   A failed deploy prints the API's last log lines in the public Actions log.
const fs = require('fs');
const path = require('path');
const { apiLog, tmpDir } = require('./env');
const { waitUntil } = require('./engine');

const mark = () => fs.statSync(apiLog()).size;

function readFrom(offset) {
  const fd = fs.openSync(apiLog(), 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const buffer = Buffer.alloc(Math.max(0, size - offset));
    fs.readSync(fd, buffer, 0, buffer.length, offset);
    return buffer.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

// The log written since `offset`; with `waitFor`, waits (up to `ms`) until it contains that text.
async function since(offset, { waitFor, ms = 3000 } = {}) {
  if (waitFor) await waitUntil(() => readFrom(offset).includes(waitFor), ms);
  return readFrom(offset);
}

const secretsFile = () => path.join(tmpDir(), 'secrets.jsonl');

function remember(kind, value) {
  if (typeof value !== 'string' || value.length < 6) throw new Error(`not a usable ${kind}: ${value}`);
  fs.appendFileSync(secretsFile(), `${JSON.stringify({ kind, value })}\n`);
}

function remembered() {
  if (!fs.existsSync(secretsFile())) return [];
  return fs.readFileSync(secretsFile(), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

const wholeLog = () => fs.readFileSync(apiLog(), 'utf8');

module.exports = { mark, since, remember, remembered, wholeLog };
