// Mailpit catches the password-reset email (both APIs send it over SMTP to Mailpit). Its HTTP API:
// https://mailpit.axllent.org/docs/api-v1/
const { mailpitUrl } = require('./env');
const { waitUntil } = require('./engine');

async function call(path, options) {
  const res = await fetch(`${mailpitUrl()}${path}`, options);
  if (!res.ok) throw new Error(`Mailpit ${path}: ${res.status}`);
  return res.status === 204 ? null : res.json();
}

// Every message sent to `address` so far, newest first, each with its full text and HTML.
async function messagesTo(address) {
  const found = await call(`/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`);
  const exact = (found.messages || []).filter((m) =>
    (m.To || []).some((to) => to.Address.toLowerCase() === address.toLowerCase()));
  return Promise.all(exact.map((m) => call(`/api/v1/message/${m.ID}`)));
}

// Waits for the `count`-th message to `address` (up to `ms`); returns all of them, newest first.
async function waitForMessages(address, count = 1, ms = 10000) {
  let messages = [];
  await waitUntil(async () => {
    messages = await messagesTo(address);
    return messages.length >= count;
  }, ms);
  return messages;
}

module.exports = { messagesTo, waitForMessages };
