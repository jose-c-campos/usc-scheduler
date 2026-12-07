// Keeps allowed-differences.json and the suite in step, from Jest's JSON results of a whole run:
//   - every test named [Dn] is listed under Dn, by its full name;
//   - every listed test exists and is named with its own D-number;
//   - every test passed (on Express, all of them must).
// Phase 1 extends this to the Java run: there, only listed tests may fail.
//   node scripts/check-differences.js <results.json>
//   node scripts/check-differences.js <results.json> --print   (the tagged tests, grouped, as JSON)
const fs = require('fs');
const path = require('path');

const [resultsFile, flag] = process.argv.slice(2);
if (!resultsFile) {
  console.error('usage: check-differences.js <jest results.json> [--print]');
  process.exit(2);
}

const results = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
const tests = results.testResults.flatMap((file) => file.assertionResults);
const tagOf = (test) => (test.title.match(/^\[(D\d+)\]/) || [])[1];

const tagged = {};
for (const test of tests) {
  const tag = tagOf(test);
  if (tag) (tagged[tag] = tagged[tag] || []).push(test.fullName);
}

if (flag === '--print') {
  console.log(JSON.stringify(tagged, null, 2));
  process.exit(0);
}

const allowed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'allowed-differences.json'), 'utf8')).differences;
const problems = [];
const byName = new Map(tests.map((t) => [t.fullName, t]));

for (const [tag, names] of Object.entries(tagged)) {
  for (const name of names) {
    if (!(allowed[tag] && allowed[tag].tests.includes(name))) problems.push(`not listed under ${tag}: ${name}`);
  }
}
for (const [tag, { tests: names }] of Object.entries(allowed)) {
  for (const name of names) {
    const test = byName.get(name);
    if (!test) problems.push(`listed under ${tag} but not in this run: ${name}`);
    else if (tagOf(test) !== tag) problems.push(`listed under ${tag} but named otherwise: ${name}`);
  }
}
const failed = tests.filter((t) => t.status !== 'passed');
for (const test of failed) problems.push(`did not pass (${test.status}): ${test.fullName}`);

if (problems.length) {
  console.error(`check-differences: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
const listed = Object.values(allowed).reduce((n, d) => n + d.tests.length, 0);
console.log(`check-differences: ${tests.length} tests passed; the ${listed} listed differences match the [Dn] tests.`);
