// Vercel Serverless Function: /api/reviews
//   GET  → οι εγκεκριμένες αξιολογήσεις (μόνο όνομα, περιοχή, βαθμός, κείμενο, ημερομηνία)
//   POST → νέα αξιολόγηση από πελάτη. Δεν δημοσιεύεται αμέσως: αποθηκεύεται ως "σε αναμονή"
//          και σου έρχεται email με σύνδεσμο για Δημοσίευση ή Απόρριψη.
// Χρειάζεται στο Vercel, εκτός από τις μεταβλητές του Resend:
//   KV_REST_API_URL, KV_REST_API_TOKEN  (μπαίνουν αυτόματα όταν συνδέσεις Upstash Redis στο project)
//   REVIEW_SECRET                       μια μεγάλη τυχαία φράση για τους συνδέσμους έγκρισης

import { randomUUID } from 'node:crypto';
import {
  clean, cleanLine, escapeHtml, parseBody, looksLikeBot, phoneDigits,
  sendEmail, storeConfigured, redis, sign, siteUrl,
} from '../lib/shared.js';

export const KEYS = {
  approved: 'reviews:approved',
  pending: (id) => `review:pending:${id}`,
  rate: (ip) => `rl:review:${ip}`,
};
const PENDING_TTL = 60 * 60 * 24 * 30; // 30 ημέρες
const RATE_LIMIT = 5;                   // υποβολές ανά ώρα ανά IP
const MAX = { name: 60, area: 60, phone: 20, text: 800 };

export function validateReview(body) {
  const b = body && typeof body === 'object' ? body : {};
  const isBot = looksLikeBot(b);
  const rating = parseInt(String(b.rating ?? ''), 10);
  const data = {
    name: cleanLine(b.name, MAX.name),
    area: cleanLine(b.area, MAX.area),
    phone: cleanLine(b.phone, MAX.phone),
    text: clean(b.text, MAX.text).replace(/\n{3,}/g, '\n\n'),
    rating: Number.isFinite(rating) && rating >= 1 && rating <= 5 ? rating : 0,
  };
  const errors = [];
  if (!data.name) errors.push('name');
  const digits = phoneDigits(data.phone);
  if (digits.length < 10 || digits.length > 14) errors.push('phone');
  if (!data.rating) errors.push('rating');
  if (data.text.length < 10) errors.push('text');
  if (b.consent !== true && b.consent !== 'true' && b.consent !== 'on') errors.push('consent');
  return { data, errors, isBot };
}

// Μόνο τα στοιχεία που επιτρέπεται να φανούν στη σελίδα. Το τηλέφωνο δεν δημοσιεύεται ποτέ.
export function publicReview(r) {
  return {
    id: r.id,
    name: r.name,
    area: r.area || '',
    rating: r.rating,
    text: r.text,
    createdAt: r.createdAt,
  };
}

const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);

export function buildReviewEmail(r, links) {
  const rows = [
    ['Όνομα', r.name],
    ['Περιοχή', r.area || '—'],
    ['Τηλέφωνο (δεν δημοσιεύεται)', r.phone],
    ['Βαθμός', `${stars(r.rating)} (${r.rating}/5)`],
    ['Κείμενο', r.text],
  ];
  const subject = `Νέα αξιολόγηση ${stars(r.rating)} από ${r.name}${r.area ? ` (${r.area})` : ''}`;
  const howto = links
    ? `Έλεγξε ότι το τηλέφωνο ανήκει σε πελάτη σου και μετά άνοιξε: ${links.review}`
    : 'Η αποθήκευση αξιολογήσεων δεν έχει ρυθμιστεί ακόμη στο Vercel, οπότε δεν μπορεί να δημοσιευτεί από εδώ.';
  const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n\n' + howto;
  const html =
    '<h2 style="font-family:Georgia,serif;color:#2F3B1F">Νέα αξιολόγηση από τη σελίδα</h2>' +
    '<table cellpadding="6" style="font-family:Arial,sans-serif;font-size:15px">' +
    rows.map(([k, v]) => `<tr><td valign="top"><b>${escapeHtml(k)}</b></td><td style="white-space:pre-line">${escapeHtml(v)}</td></tr>`).join('') +
    '</table>' +
    (links
      ? '<p style="font-family:Arial,sans-serif;font-size:15px">Έλεγξε ότι το τηλέφωνο ανήκει σε πελάτη σου πριν τη δημοσιεύσεις.</p>' +
        `<p><a href="${escapeHtml(links.review)}" style="display:inline-block;background:#2F3B1F;color:#F6F1E4;padding:12px 22px;border-radius:999px;font-family:Arial,sans-serif;font-weight:bold;text-decoration:none">Άνοιγμα για Δημοσίευση ή Απόρριψη</a></p>`
      : `<p style="font-family:Arial,sans-serif;font-size:15px">${escapeHtml(howto)}</p>`);
  return { subject, text, html };
}

function clientIp(req) {
  const h = (req && req.headers) || {};
  return String(h['x-forwarded-for'] || h['x-real-ip'] || 'unknown').split(',')[0].trim();
}

async function listApproved() {
  if (!storeConfigured()) return [];
  const values = (await redis(['HVALS', KEYS.approved])) || [];
  return values
    .map((v) => { try { return JSON.parse(v); } catch { return null; } })
    .filter(Boolean)
    .map(publicReview)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 50);
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    try {
      const reviews = await listApproved();
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
      return res.status(200).json({ reviews });
    } catch {
      return res.status(200).json({ reviews: [] });
    }
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  const { data, errors, isBot } = validateReview(parseBody(req));
  if (isBot) return res.status(200).json({ ok: true });
  if (errors.length) return res.status(400).json({ error: 'invalid', fields: errors });

  const review = { id: randomUUID(), ...data, createdAt: new Date().toISOString() };
  let links = null;

  if (storeConfigured()) {
    try {
      const key = KEYS.rate(clientIp(req));
      const count = await redis(['INCR', key]);
      if (count === 1) await redis(['EXPIRE', key, '3600']);
      if (count > RATE_LIMIT) return res.status(429).json({ error: 'too_many' });

      await redis(['SET', KEYS.pending(review.id), JSON.stringify(review), 'EX', String(PENDING_TTL)]);
      const t = sign(review.id);
      if (t) links = { review: `${siteUrl(req)}/api/review-admin?id=${review.id}&t=${t}` };
    } catch (err) {
      console.error('Review store failed', err.message);
      // Συνεχίζουμε: η αξιολόγηση δεν χάνεται, έρχεται τουλάχιστον με email.
    }
  }

  try {
    await sendEmail(buildReviewEmail(review, links));
  } catch (err) {
    if (!links) {
      // Ούτε αποθηκεύτηκε ούτε στάλθηκε: ο πελάτης πρέπει να το μάθει.
      return res.status(err.code === 'not_configured' ? 500 : 502).json({ error: err.code || 'send_failed' });
    }
    console.error('Review email failed', err.message);
  }
  return res.status(200).json({ ok: true });
}
