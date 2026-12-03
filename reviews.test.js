import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import reviews, { validateReview, buildReviewEmail, KEYS } from '../api/reviews.js';
import admin from '../api/review-admin.js';
import { sign } from '../lib/shared.js';

function mockRes() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
  };
}

const good = {
  name: 'Μαρία', area: 'Χαλάνδρι', rating: 5,
  text: 'Πολύ ωραίο λάδι, πράσινο και πικάντικο.', consent: true, website: '', elapsedMs: 9000,
};

// Ψεύτικο Upstash (Redis) στη μνήμη + καταγραφή των email.
let kv, hashes, emails, storeDown;
const realFetch = globalThis.fetch;
const STORE = 'https://fake-upstash.example';

function fakeRedis([cmd, ...a]) {
  switch (cmd) {
    case 'INCR': kv.set(a[0], String(Number(kv.get(a[0]) || 0) + 1)); return Number(kv.get(a[0]));
    case 'EXPIRE': return 1;
    case 'SET': kv.set(a[0], a[1]); return 'OK';
    case 'GET': return kv.has(a[0]) ? kv.get(a[0]) : null;
    case 'DEL': return kv.delete(a[0]) ? 1 : 0;
    case 'HSET': (hashes[a[0]] ||= new Map()).set(a[1], a[2]); return 1;
    case 'HGET': return hashes[a[0]]?.get(a[1]) ?? null;
    case 'HDEL': return hashes[a[0]]?.delete(a[1]) ? 1 : 0;
    case 'HVALS': return [...(hashes[a[0]]?.values() || [])];
    default: throw new Error('unknown ' + cmd);
  }
}

beforeEach(() => {
  kv = new Map(); hashes = {}; emails = []; storeDown = false;
  process.env.RESEND_API_KEY = 'test_key';
  process.env.CONTACT_TO_EMAIL = 'nick@example.com';
  process.env.KV_REST_API_URL = STORE;
  process.env.KV_REST_API_TOKEN = 'kv_token';
  process.env.REVIEW_SECRET = 'a-long-random-secret';
  process.env.SITE_URL = 'https://ladi.example';
  globalThis.fetch = async (url, opts) => {
    if (url === STORE) {
      if (storeDown) return { ok: false, status: 500, json: async () => ({ error: 'down' }) };
      return { ok: true, json: async () => ({ result: fakeRedis(JSON.parse(opts.body)) }) };
    }
    if (url === 'https://api.resend.com/emails') { emails.push(JSON.parse(opts.body)); return { ok: true, text: async () => '' }; }
    throw new Error('unexpected fetch ' + url);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const post = (body, headers = { 'x-forwarded-for': '1.2.3.4' }) => {
  const res = mockRes();
  return reviews({ method: 'POST', body, headers }, res).then(() => res);
};
const pendingIds = () => [...kv.keys()].filter((k) => k.startsWith('review:pending:')).map((k) => k.slice(15));
const quiet = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };

test('νέα αξιολόγηση: αποθηκεύεται σε αναμονή, έρχεται email με σύνδεσμο, ΔΕΝ δημοσιεύεται', async () => {
  const res = await post(good);
  assert.equal(res.statusCode, 200);
  const ids = pendingIds();
  assert.equal(ids.length, 1);
  assert.equal(emails.length, 1);
  assert.match(emails[0].subject, /★★★★★ από Μαρία \(Χαλάνδρι\)/);
  assert.match(emails[0].text, new RegExp(`https://ladi.example/api/review-admin\\?id=${ids[0]}&t=${sign(ids[0])}`));
  const list = mockRes();
  await reviews({ method: 'GET' }, list);
  assert.deepEqual(list.body.reviews, []);
});

test('λάθος στοιχεία → 400 με τα πεδία, τίποτα δεν αποθηκεύεται', async () => {
  const res = await post({ ...good, name: '', rating: 9, text: 'λίγο', consent: false });
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body.fields, ['name', 'rating', 'text', 'consent']);
  assert.equal(pendingIds().length, 0);
  assert.equal(emails.length, 0);
});

test('bot (κρυφό πεδίο ή πολύ γρήγορο) → σιωπηλό 200, τίποτα', async () => {
  await post({ ...good, website: 'x.com' });
  await post({ ...good, elapsedMs: 300 });
  assert.equal(pendingIds().length, 0);
  assert.equal(emails.length, 0);
});

test('όριο 5 υποβολών την ώρα ανά IP', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await post(good)).statusCode, 200);
  assert.equal((await post(good)).statusCode, 429);
  assert.equal((await post(good, { 'x-forwarded-for': '9.9.9.9' })).statusCode, 200);
});

test('ροή έγκρισης: GET δείχνει κουμπιά χωρίς να αλλάζει τίποτα, POST approve δημοσιεύει', async () => {
  await post(good);
  const [id] = pendingIds();
  const t = sign(id);

  const view = mockRes();
  await admin({ method: 'GET', query: { id, t } }, view);
  assert.equal(view.statusCode, 200);
  assert.match(view.body, /Δημοσίευση/);
  assert.equal(pendingIds().length, 1, 'το άνοιγμα του συνδέσμου δεν δημοσιεύει');

  const ok = mockRes();
  await admin({ method: 'POST', query: {}, body: `id=${id}&t=${t}&action=approve` }, ok);
  assert.equal(ok.statusCode, 200);
  assert.match(ok.body, /Δημοσιεύτηκε/);
  assert.equal(pendingIds().length, 0);

  const list = mockRes();
  await reviews({ method: 'GET' }, list);
  assert.equal(list.body.reviews.length, 1);
  const r = list.body.reviews[0];
  assert.equal(r.name, 'Μαρία');
  assert.equal(r.rating, 5);
  assert.deepEqual(Object.keys(r).sort(), ['area', 'createdAt', 'id', 'name', 'rating', 'text']);

  const rm = mockRes();
  await admin({ method: 'POST', query: {}, body: { id, t, action: 'remove' } }, rm);
  const after = mockRes();
  await reviews({ method: 'GET' }, after);
  assert.equal(after.body.reviews.length, 0);
});

test('απόρριψη: διαγράφεται και δεν δημοσιεύεται', async () => {
  await post(good);
  const [id] = pendingIds();
  const res = mockRes();
  await admin({ method: 'POST', query: {}, body: { id, t: sign(id), action: 'reject' } }, res);
  assert.match(res.body, /Απορρίφθηκε/);
  assert.equal(pendingIds().length, 0);
  assert.equal(hashes[KEYS.approved], undefined);
});

test('λάθος υπογραφή → 403 και τίποτα δεν αλλάζει', async () => {
  await post(good);
  const [id] = pendingIds();
  const res = mockRes();
  await admin({ method: 'POST', query: {}, body: { id, t: 'f'.repeat(40), action: 'approve' } }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(pendingIds().length, 1);
});

test('χωρίς αποθήκευση: η αξιολόγηση έρχεται με email χωρίς σύνδεσμο και η λίστα είναι κενή', async () => {
  delete process.env.KV_REST_API_URL;
  const res = await post(good);
  assert.equal(res.statusCode, 200);
  assert.equal(emails.length, 1);
  assert.match(emails[0].text, /δεν έχει ρυθμιστεί/);
  const list = mockRes();
  await reviews({ method: 'GET' }, list);
  assert.deepEqual(list.body.reviews, []);
});

test('αποθήκευση εκτός λειτουργίας: η αξιολόγηση δεν χάνεται, έρχεται με email', async () => {
  storeDown = true;
  const res = await quiet(() => post(good));
  assert.equal(res.statusCode, 200);
  assert.equal(emails.length, 1);
});

test('ούτε αποθήκευση ούτε email → σφάλμα για να το δει ο πελάτης', async () => {
  delete process.env.KV_REST_API_URL;
  delete process.env.RESEND_API_KEY;
  const res = await quiet(() => post(good));
  assert.equal(res.statusCode, 500);
});

test('δεν χρειάζεται τηλέφωνο', async () => {
  const res = await post(good);
  assert.equal(res.statusCode, 200);
  assert.ok(!('phone' in good));
});

test('HTML στο κείμενο γίνεται escape στο email', () => {
  const { data } = validateReview({ ...good, text: '<img src=x onerror=alert(1)> πολύ καλό' });
  const { html } = buildReviewEmail({ ...data, id: 'x' }, null);
  assert.ok(!html.includes('<img src=x'));
});
