// The password-reset mailer (server/services/mailer.js), with nodemailer replaced: no email, no network.
// With no SMTP settings (production today), mail goes to Ethereal, whose preview URL shows the email,
// reset link included, to anyone who has the URL. So production must not log it; development still does,
// since it's the only way to see a test email (claude/SPRINT_HANDOFF.md §8.4 item 2.1).

jest.mock('nodemailer', () => ({
  createTestAccount: async () => ({ user: 'test-user', pass: 'test-pass' }),
  createTransport: () => ({ sendMail: async () => ({ messageId: 'test-message' }) }),
  getTestMessageUrl: () => 'https://ethereal.email/message/PREVIEW-FOR-TEST',
}));

const util = require('util');

// A plainly fake token: a random-looking one trips the repo's secret scan (gitleaks, generic-api-key).
const RESET_TOKEN = 'the-reset-token';
const RESET_LINK = `https://example.com/reset-password?token=${RESET_TOKEN}`;
const SMTP_VARS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_SECURE'];
const savedEnv = { ...process.env };
let logged;

async function sendResetEmail(nodeEnv) {
  process.env.NODE_ENV = nodeEnv;
  let mailer;
  jest.isolateModules(() => { mailer = require('../services/mailer'); });  // a fresh transporter each time
  await mailer.sendPasswordResetEmail('student@example.com', RESET_LINK);
}

beforeEach(() => {
  logged = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    jest.spyOn(console, method).mockImplementation((...args) => { logged.push(util.format(...args)); });
  }
  for (const name of SMTP_VARS) delete process.env[name];  // the Ethereal fallback, as in production today
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env = { ...savedEnv };
});

describe('the reset email preview URL', () => {
  it('is not logged in production, nor is the reset link', async () => {
    await sendResetEmail('production');
    expect(logged.filter((line) => line.includes('ethereal.email') || line.includes(RESET_TOKEN)))
      .toEqual([]);
  });

  it('is still logged in development', async () => {
    await sendResetEmail('development');
    expect(logged).toEqual(['Password reset email preview URL: https://ethereal.email/message/PREVIEW-FOR-TEST']);
  });
});
