// Generate Schedules' event stream, read the way a browser's EventSource reads it (the HTML spec's
// event-stream rules), so the same parser fits both APIs: one optional space after the colon (Express
// writes "event: log", Spring "event:log"); lines end with \n, \r\n or \r; lines starting with ":"
// are comments (the Java API's keep-alive, D2); an event fires only when a blank line ends it, and
// one left unfinished when the stream ends is dropped.
const http = require('http');
const { apiUrl } = require('./env');

class EventStreamParser {
  constructor({ keepLogs = true } = {}) {
    this.keepLogs = keepLogs;      // false: count `log` events without keeping them (a flood)
    this.events = [];              // { event, data }, in order
    this.logCount = 0;
    this.comments = [];
    this.pending = '';
    this.type = '';
    this.data = [];
    this.lastWasCR = false;
  }

  push(text) {
    let buffer = this.pending + text;
    // A "\r\n" split across two chunks: the "\n" belongs to the line the "\r" ended.
    if (this.lastWasCR && buffer.startsWith('\n')) buffer = buffer.slice(1);
    this.lastWasCR = false;
    let start = 0;
    for (let i = 0; i < buffer.length; i++) {
      const ch = buffer[i];
      if (ch !== '\n' && ch !== '\r') continue;
      this.line(buffer.slice(start, i));
      if (ch === '\r') {
        if (i + 1 < buffer.length) {
          if (buffer[i + 1] === '\n') i++;
        } else {
          this.lastWasCR = true;
        }
      }
      start = i + 1;
    }
    this.pending = buffer.slice(start);
  }

  line(line) {
    if (line === '') return this.dispatch();
    if (line.startsWith(':')) {
      this.comments.push(line.slice(1));
      return;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.type = value;
    else if (field === 'data') this.data.push(value);
  }

  dispatch() {
    if (this.data.length) {
      const event = this.type || 'message';
      if (event === 'log') this.logCount++;
      if (event !== 'log' || this.keepLogs) this.events.push({ event, data: this.data.join('\n') });
    }
    this.type = '';
    this.data = [];
  }
}

const searchPath = (payload) =>
  `/api/generate-schedules-stream?payload=${encodeURIComponent(JSON.stringify(payload))}`;

// One search, read to the end: { status, headers, events, comments, logCount }.
function readStream(path, { keepLogs = true } = {}) {
  const url = new URL(apiUrl());
  return new Promise((resolve, reject) => {
    const req = http.get({ host: url.hostname, port: url.port, path }, (res) => {
      const parser = new EventStreamParser({ keepLogs });
      res.setEncoding('utf8');
      res.on('data', (text) => parser.push(text));
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers, events: parser.events,
        comments: parser.comments, logCount: parser.logCount,
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

// A search the test leaves before the answer: resolves with { response, leave } once the
// response's headers have arrived; leave() closes the connection, as a student closing the page.
function openStream(path) {
  const url = new URL(apiUrl());
  return new Promise((resolve, reject) => {
    const req = http.get({ host: url.hostname, port: url.port, path });
    req.on('error', () => { /* leaving ends the request with an error: expected */ });
    req.on('response', (response) => {
      response.on('error', () => {});
      response.resume();
      resolve({ response, leave: () => req.destroy() });
    });
    req.once('error', reject);
  });
}

const nonLog = (events) => events.filter((e) => e.event !== 'log');
const logLines = (events) => events.filter((e) => e.event === 'log').map((e) => e.data);

module.exports = { EventStreamParser, searchPath, readStream, openStream, nonLog, logLines };
