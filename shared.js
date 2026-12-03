// Κοινά εργαλεία για τις Vercel functions στο /api.
import { createHmac, timingSafeEqual } from 'node:crypto';

export function clean(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, max);
}

// Καθαρίζει και τις αλλαγές γραμμής (για μονογραμμικά πεδία).
export function cleanLine(value, max) {
  return clean(value, max).replace(/\s+/g, ' ');
}

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  return body && typeof body === 'object' ? body : {};
}

// Παγίδες για bots: κρυφό πεδίο συμπληρωμένο ή υποβολή σε λιγότερο από 2 δευτερόλεπτα.
export function looksLikeBot(b) {
  return Boolean(b.website) || (Number(b.elapsedMs) > 0 && Number(b.elapsedMs) < 2000);
}

export function phoneDigits(v) {
  return String(v ?? '').replace(/\D/g, '');
}

// ---------- Email μέσω Resend ----------
export function emailConfig() {
  return {
    apiKey: process.env.RESEND_API_KEY,
    to: process.env.CONTACT_TO_EMAIL,
    from: process.env.CONTACT_FROM_EMAIL || 'Ελαιόλαδο Κυριακόπουλου <onboarding@resend.dev>',
  };
}

export async function sendEmail({ subject, text, html }) {
  const { apiKey, to, from } = emailConfig();
  if (!apiKey || !to) throw Object.assign(new Error('not_configured'), { code: 'not_configured' });
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, text, html }),
  });
  if (!r.ok) {
    console.error('Resend error', r.status, await r.text().catch(() => ''));
    throw Object.assign(new Error('send_failed'), { code: 'send_failed' });
  }
}

// ---------- Αποθήκευση (Upstash Redis μέσω REST) ----------
// Στο Vercel: Storage → Upstash (Redis) → Connect to project.
// Δημιουργούνται αυτόματα οι μεταβλητές KV_REST_API_URL και KV_REST_API_TOKEN.
function storeEnv() {
  return {
    url: process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN,
  };
}

export function storeConfigured() {
  const { url, token } = storeEnv();
  return Boolean(url && token);
}

export async function redis(command) {
  const { url, token } = storeEnv();
  if (!url || !token) throw Object.assign(new Error('store_not_configured'), { code: 'store_not_configured' });
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) {
    console.error('Redis error', r.status, data.error || '');
    throw Object.assign(new Error('store_failed'), { code: 'store_failed' });
  }
  return data.result;
}

// ---------- Υπογραφή για τους συνδέσμους έγκρισης ----------
// Στο Vercel: μεταβλητή REVIEW_SECRET με μια μεγάλη τυχαία φράση.
export function sign(id) {
  const secret = process.env.REVIEW_SECRET;
  if (!secret) return '';
  return createHmac('sha256', secret).update(String(id)).digest('hex').slice(0, 40);
}

export function verify(id, token) {
  const expected = sign(id);
  const got = String(token ?? '');
  if (!expected || got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(got));
}

export function siteUrl(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, '');
  const h = (req && req.headers) || {};
  const host = h['x-forwarded-host'] || h.host || 'kyriakopoulos-ladi.vercel.app';
  return `https://${String(host).split(',')[0].trim()}`;
}
