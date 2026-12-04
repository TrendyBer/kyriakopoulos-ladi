// Vercel Serverless Function: /api/review-admin
// Ανοίγει από τον σύνδεσμο του email. Δείχνει την αξιολόγηση με κουμπιά Δημοσίευση / Απόρριψη.
// Η αλλαγή γίνεται μόνο με το κουμπί (POST), ώστε να μη δημοσιεύεται κάτι επειδή
// κάποιο πρόγραμμα email "άνοιξε" μόνο του τον σύνδεσμο για έλεγχο.

import { escapeHtml, redis, storeConfigured, verify } from '../lib/shared.js';
import { KEYS, publicReview } from './reviews.js';

function readParams(req) {
  const out = {};
  const q = req.query || {};
  for (const k of ['id', 't', 'action']) if (q[k]) out[k] = String(q[k]);
  let b = req.body;
  if (typeof b === 'string') b = Object.fromEntries(new URLSearchParams(b));
  if (b && typeof b === 'object') for (const k of ['id', 't', 'action']) if (b[k]) out[k] = String(b[k]);
  return out;
}

function page(title, inner) {
  return `<!doctype html><html lang="el"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
body{margin:0;background:#F6F1E4;color:#2B2A22;font:17px/1.6 system-ui,sans-serif}
main{max-width:560px;margin:0 auto;padding:40px 20px}
h1{font-family:Georgia,serif;font-weight:500;color:#2F3B1F;font-size:30px;margin:0 0 20px}
.card{background:#FBF7EC;border:1px solid #D8CFB6;border-radius:6px;padding:20px;margin-bottom:24px}
.stars{color:#8A6A1F;font-size:22px;letter-spacing:2px}
.meta{color:#5C5641;font-size:15px}
.text{white-space:pre-line;margin:12px 0 0}
.state{font-weight:600;color:#2F3B1F}
form{display:inline}
button{font:inherit;font-weight:700;border-radius:999px;padding:14px 24px;cursor:pointer;margin:0 8px 10px 0;min-height:48px}
.ok{background:#2F3B1F;color:#F6F1E4;border:0}
.no{background:transparent;color:#8A2B1F;border:1.5px solid #8A2B1F}
a{color:#2F3B1F}
</style></head><body><main>${inner}<p><a href="/#axiologiseis">Άνοιγμα της σελίδας</a></p></main></body></html>`;
}

function button(id, t, action, label, cls) {
  return `<form method="post" action="/api/review-admin">
<input type="hidden" name="id" value="${escapeHtml(id)}"><input type="hidden" name="t" value="${escapeHtml(t)}">
<input type="hidden" name="action" value="${action}"><button class="${cls}" type="submit">${label}</button></form>`;
}

function card(r, stateLabel) {
  return `<div class="card"><div class="stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</div>
<div><b>${escapeHtml(r.name)}</b><span class="meta">${r.area ? ' · ' + escapeHtml(r.area) : ''}</span></div>
${r.phone ? `<div class="meta">Τηλέφωνο: ${escapeHtml(r.phone)} (δεν δημοσιεύεται)</div>` : ''}
<p class="text">${escapeHtml(r.text)}</p><p class="state">${stateLabel}</p></div>`;
}

async function load(id) {
  const pending = await redis(['GET', KEYS.pending(id)]);
  if (pending) return { state: 'pending', review: JSON.parse(pending) };
  const approved = await redis(['HGET', KEYS.approved, id]);
  if (approved) return { state: 'approved', review: JSON.parse(approved) };
  return { state: 'missing', review: null };
}

function send(res, status, html) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).send(html);
}

export default async function handler(req, res) {
  const { id, t, action } = readParams(req);

  if (!storeConfigured() || !process.env.REVIEW_SECRET) {
    return send(res, 500, page('Δεν έχει ρυθμιστεί', '<h1>Δεν έχει ρυθμιστεί ακόμη</h1><p>Λείπουν οι μεταβλητές αποθήκευσης ή το REVIEW_SECRET στο Vercel.</p>'));
  }
  if (!id || !/^[0-9a-f-]{36}$/.test(id) || !verify(id, t)) {
    return send(res, 403, page('Μη έγκυρος σύνδεσμος', '<h1>Μη έγκυρος σύνδεσμος</h1><p>Ο σύνδεσμος δεν είναι σωστός. Άνοιξέ τον ξανά από το email.</p>'));
  }

  try {
    if (req.method === 'POST') {
      const current = await load(id);
      if (action === 'approve' && current.state === 'pending') {
        await redis(['HSET', KEYS.approved, id, JSON.stringify(publicReview(current.review))]);
        await redis(['DEL', KEYS.pending(id)]);
        return send(res, 200, page('Δημοσιεύτηκε', '<h1>Δημοσιεύτηκε ✓</h1>' + card(current.review, 'Φαίνεται πλέον στη σελίδα (μπορεί να χρειαστεί ένα λεπτό).') + button(id, t, 'remove', 'Αφαίρεση από τη σελίδα', 'no')));
      }
      if (action === 'reject' && current.state === 'pending') {
        await redis(['DEL', KEYS.pending(id)]);
        return send(res, 200, page('Απορρίφθηκε', '<h1>Απορρίφθηκε</h1><p>Η αξιολόγηση διαγράφηκε και δεν θα δημοσιευτεί.</p>'));
      }
      if (action === 'remove' && current.state === 'approved') {
        await redis(['HDEL', KEYS.approved, id]);
        return send(res, 200, page('Αφαιρέθηκε', '<h1>Αφαιρέθηκε</h1><p>Η αξιολόγηση δεν φαίνεται πια στη σελίδα.</p>'));
      }
      // Π.χ. διπλό πάτημα: δείχνουμε απλώς την τρέχουσα κατάσταση.
    }

    const { state, review } = await load(id);
    if (state === 'pending') {
      return send(res, 200, page('Νέα αξιολόγηση', '<h1>Νέα αξιολόγηση</h1>' +
        card(review, 'Σε αναμονή. Δημοσίευσέ τη αφού επιβεβαιώσεις ότι είναι πελάτης σου.') +
        button(id, t, 'approve', 'Δημοσίευση', 'ok') + button(id, t, 'reject', 'Απόρριψη', 'no')));
    }
    if (state === 'approved') {
      return send(res, 200, page('Δημοσιευμένη αξιολόγηση', '<h1>Δημοσιευμένη αξιολόγηση</h1>' +
        card(review, 'Φαίνεται στη σελίδα.') + button(id, t, 'remove', 'Αφαίρεση από τη σελίδα', 'no')));
    }
    return send(res, 404, page('Δεν βρέθηκε', '<h1>Δεν βρέθηκε</h1><p>Η αξιολόγηση έχει ήδη απορριφθεί ή έληξε (μετά από 30 ημέρες σε αναμονή).</p>'));
  } catch (err) {
    console.error('review-admin failed', err.message);
    return send(res, 502, page('Σφάλμα', '<h1>Κάτι πήγε στραβά</h1><p>Δοκίμασε ξανά σε λίγο.</p>'));
  }
}
