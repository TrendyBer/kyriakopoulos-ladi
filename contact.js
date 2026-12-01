// Vercel Serverless Function: POST /api/contact
// Παίρνει τα στοιχεία της φόρμας και στέλνει email μέσω Resend (https://resend.com).
// Χρειάζεται στο Vercel τις μεταβλητές:
//   RESEND_API_KEY     το κλειδί από το Resend
//   CONTACT_TO_EMAIL   το email όπου θα έρχονται τα μηνύματα
//   CONTACT_FROM_EMAIL (προαιρετικό) π.χ. "Ελαιόλαδο <forma@kyriakopoulos-ladi.gr>" όταν έχεις δικό σου domain

const MAX = { name: 80, phone: 20, area: 80, when: 80 };

function clean(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, max);
}

function escapeHtml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function validate(body) {
  const b = body && typeof body === 'object' ? body : {};

  // Παγίδες για bots: κρυφό πεδίο συμπληρωμένο ή υποβολή σε λιγότερο από 2 δευτερόλεπτα.
  const isBot = Boolean(b.website) || (Number(b.elapsedMs) > 0 && Number(b.elapsedMs) < 2000);

  const data = {
    name: clean(b.name, MAX.name),
    phone: clean(b.phone, MAX.phone),
    area: clean(b.area, MAX.area),
    when: clean(b.when, MAX.when),
    quantity: '',
  };

  const q = parseInt(String(b.quantity ?? '').trim(), 10);
  if (Number.isFinite(q) && q >= 1 && q <= 50) data.quantity = String(q);

  const digits = data.phone.replace(/\D/g, '');
  const errors = [];
  if (!data.name) errors.push('name');
  if (digits.length < 10 || digits.length > 14) errors.push('phone');

  return { data, errors, isBot };
}

export function buildEmail(d) {
  const rows = [
    ['Όνομα', d.name],
    ['Τηλέφωνο', d.phone],
    ['Περιοχή', d.area || '—'],
    ['Δοχεία 5 λίτρων', d.quantity || '—'],
    ['Πότε να καλέσω', d.when || '—'],
  ];
  const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n');
  const telHref = 'tel:' + d.phone.replace(/[^\d+]/g, '');
  const html =
    '<h2 style="font-family:Georgia,serif;color:#2F3B1F">Νέο αίτημα από τη σελίδα</h2>' +
    '<table cellpadding="6" style="font-family:Arial,sans-serif;font-size:15px">' +
    rows.map(([k, v]) => `<tr><td><b>${escapeHtml(k)}</b></td><td>${escapeHtml(v)}</td></tr>`).join('') +
    '</table>' +
    `<p><a href="${escapeHtml(telHref)}" style="font-family:Arial,sans-serif;font-size:18px">Πάρε τηλέφωνο</a></p>`;
  const subject = `Λάδι: ${d.name}${d.quantity ? ` · ${d.quantity} δοχεία` : ''}${d.area ? ` · ${d.area}` : ''}`;
  return { subject, text, html };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const { data, errors, isBot } = validate(body);

  // Στα bots απαντάμε "ok" για να μην καταλάβουν ότι κόπηκαν.
  if (isBot) return res.status(200).json({ ok: true });
  if (errors.length) return res.status(400).json({ error: 'invalid', fields: errors });

  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.CONTACT_TO_EMAIL;
  const from = process.env.CONTACT_FROM_EMAIL || 'Ελαιόλαδο Κυριακόπουλου <onboarding@resend.dev>';
  if (!apiKey || !to) {
    console.error('Missing RESEND_API_KEY or CONTACT_TO_EMAIL');
    return res.status(500).json({ error: 'not_configured' });
  }

  const { subject, text, html } = buildEmail(data);

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
    });
    if (!r.ok) {
      console.error('Resend error', r.status, await r.text().catch(() => ''));
      return res.status(502).json({ error: 'send_failed' });
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Resend request failed', err);
    return res.status(502).json({ error: 'send_failed' });
  }
}
