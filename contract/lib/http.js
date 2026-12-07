// Requests to the API under test, and the page's own ways of building them.
const http = require('http');
const request = require('supertest');
const { apiUrl } = require('./env');

// supertest aimed at the API's URL (no app object: the API runs in its own process).
const api = () => request(apiUrl());

// The query string axios builds from `params` (frontend/src/lib/professorRatings.ts): axios 1.x's
// encode(), which keeps commas, colons and brackets and writes spaces as "+".
const axiosEncode = (value) => encodeURIComponent(value)
  .replace(/%3A/gi, ':').replace(/%24/g, '$').replace(/%2C/gi, ',')
  .replace(/%20/g, '+').replace(/%5B/gi, '[').replace(/%5D/gi, ']');
const axiosQuery = (params) => Object.entries(params)
  .map(([key, value]) => `${axiosEncode(key)}=${axiosEncode(value)}`).join('&');

// A raw GET with Node's http, for what supertest hides: the exact path bytes, and the response as
// it streams. Resolves with { status, headers, body } once the response ends.
function rawGet(path, headers = {}) {
  const url = new URL(apiUrl());
  return new Promise((resolve, reject) => {
    const req = http.get({ host: url.hostname, port: url.port, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8'),
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

// The media type without parameters ("application/json; charset=utf-8" → "application/json"): the
// contract compares media types, not charset parameters (SPRING_BOOT_HANDOFF.md §4).
const mediaType = (res) => String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();

module.exports = { api, axiosQuery, rawGet, mediaType };
