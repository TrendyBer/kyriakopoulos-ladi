import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import handler, { validate, buildEmail } from '../api/contact.js';

function mockRes() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

const good = { name: 'Μαρία', phone: '6912345678', area: 'Χαλάνδρι', quantity: '2', when: 'απόγευμα', website: '', elapsedMs: 8000 };
let calls; const realFetch = globalThis.fetch;

beforeEach(() => {
  calls = [];
  process.env.RESEND_API_KEY = 'test_key';
  process.env.CONTACT_TO_EMAIL = 'nick@example.com';
  globalThis.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, text: async () => '' }; };
});
afterEach(() => { globalThis.fetch = realFetch; });

test('valid submission sends one email via Resend', async () => {
  const res = mockRes();
  await handler({ method: 'POST', body: good }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  const sent = JSON.parse(calls[0].opts.body);
  assert.deepEqual(sent.to, ['nick@example.com']);
  assert.match(sent.subject, /Μαρία · 2 δοχεία · Χαλάνδρι/);
  assert.match(sent.text, /Τηλέφωνο: 6912345678/);
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer test_key');
});

test('string JSON body is accepted', async () => {
  const res = mockRes();
  await handler({ method: 'POST', body: JSON.stringify(good) }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1);
});

test('missing name or bad phone → 400, no email', async () => {
  const res = mockRes();
  await handler({ method: 'POST', body: { ...good, name: '', phone: '123' } }, res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body.fields, ['name', 'phone']);
  assert.equal(calls.length, 0);
});

test('honeypot filled → silent 200, no email', async () => {
  const res = mockRes();
  await handler({ method: 'POST', body: { ...good, website: 'spam.com' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 0);
});

test('too-fast submit → silent 200, no email', async () => {
  const res = mockRes();
  await handler({ method: 'POST', body: { ...good, elapsedMs: 500 } }, res);
  assert.equal(calls.length, 0);
});

test('GET → 405', async () => {
  const res = mockRes();
  await handler({ method: 'GET' }, res);
  assert.equal(res.statusCode, 405);
});

test('missing env → 500 not_configured', async () => {
  delete process.env.RESEND_API_KEY;
  const res = mockRes();
  await handler({ method: 'POST', body: good }, res);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, 'not_configured');
});

test('Resend failure → 502', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 422, text: async () => 'bad' });
  const res = mockRes();
  const origErr = console.error; console.error = () => {};
  await handler({ method: 'POST', body: good }, res);
  console.error = origErr;
  assert.equal(res.statusCode, 502);
});

test('notes and order total are included in the email', async () => {
  const res = mockRes();
  await handler({ method: 'POST', body: { ...good, notes: 'Κουδούνι: Παπαδόπουλος' } }, res);
  const sent = JSON.parse(calls[0].opts.body);
  assert.match(sent.text, /Σχόλια: Κουδούνι: Παπαδόπουλος/);
  assert.match(sent.text, /Σύνολο: 2 × 5 λίτρα = 10 λίτρα · 60 € · δωρεάν παράδοση/);
});

test('one can → delivery by arrangement in the total', () => {
  const { data } = validate({ ...good, quantity: '1' });
  assert.match(buildEmail(data).text, /30 € · παράδοση κατόπιν συνεννόησης/);
});

test('HTML in fields is escaped; quantity out of range dropped', () => {
  const { data } = validate({ ...good, name: '<script>x</script>', quantity: '999' });
  assert.equal(data.quantity, '');
  const { html } = buildEmail(data);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});
