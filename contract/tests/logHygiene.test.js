// The API's log never holds a login token, a password-reset token or link, a password, or a saved
// schedule's name (ported from server/tests/noSecretsInLogs.test.js; SPRING_BOOT_HANDOFF.md §4.2).
// A login token works for 7 days and a reset link resets a password; a failed deploy prints the
// API's last log lines in the public Actions log. This file runs last (lib/sequencer.js) and reads
// everything the API logged during the run, against every secret the other files remembered.
const { remembered, wholeLog } = require('../lib/serverLog');
const env = require('../lib/env');

describe('the API\'s log after the whole run', () => {
  it('the run remembered secrets of every kind (so the check below means something)', () => {
    const kinds = new Set(remembered().map((s) => s.kind));
    expect([...kinds].sort()).toEqual(['login token', 'password', 'reset link', 'reset token', 'schedule name']);
  });

  it('holds none of them', () => {
    const log = wholeLog();
    expect(log.length).toBeGreaterThan(0);
    const found = remembered().filter((secret) => log.includes(secret.value));
    expect(found.map((s) => s.kind)).toEqual([]);
  });

  it('holds neither the login-token secret nor the mail password', () => {
    const log = wholeLog();
    expect(log.includes(env.jwtSecret())).toBe(false);
    expect(log.includes(process.env.CONTRACT_SMTP_PASS)).toBe(false);
  });
});
