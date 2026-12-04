// Vercel Serverless Function: POST /api/contact
// Παίρνει το αίτημα παραγγελίας από τη φόρμα και στέλνει email μέσω Resend (https://resend.com).
// Χρειάζεται στο Vercel τις μεταβλητές:
//   RESEND_API_KEY     το κλειδί από το Resend
//   CONTACT_TO_EMAIL   το email όπου θα έρχονται τα μηνύματα
//   CONTACT_FROM_EMAIL (προαιρετικό) π.χ. "Ελαιόλαδο <forma@kyriakopoulos-ladi.gr>" όταν έχεις δικό σου domain

import { cleanLine, clean, escapeHtml, parseBody, looksLikeBot, phoneDigits, sendEmail } from '../lib/shared.js';

const MAX = { name: 80, phone: 20, area: 80, when: 80, notes: 500 };
const PRICE_PER_CAN = 30;
const FREE_DELIVERY_FROM = 2;

export function validate(body) {
  const b = body && typeof body === 'object' ? body : {};
  const isBot = looksLikeBot(b);

  const data = {
    name: cleanLine(b.name, MAX.name),
    phone: cleanLine(b.phone, MAX.phone),
    area: cleanLine(b.area, MAX.area),
    when: cleanLine(b.when, MAX.when),
    notes: clean(b.notes, MAX.notes),
    quantity: '',
  };

  const q = parseInt(String(b.quantity ?? '').trim(), 10);
  if (Number.isFinite(q) && q >= 1 && q <= 50) data.quantity = String(q);

  const digits = phoneDigits(data.phone);
  const errors = [];
  if (!data.name) errors.push('name');
  if (digits.length < 10 || digits.length > 14) errors.push('phone');

  return { data, errors, isBot };
}

export function summary(quantity) {
  const n = parseInt(quantity, 10);
  if (!Number.isFinite(n) || n < 1) return '—';
  const delivery = n >= FREE_DELIVERY_FROM ? 'δωρεάν παράδοση' : 'παράδοση κατόπιν συνεννόησης';
  return `${n} × 5 λίτρα = ${n * 5} λίτρα · ${n * PRICE_PER_CAN} € · ${delivery}`;
}

export function buildEmail(d) {
  const rows = [
    ['Όνομα', d.name],
    ['Τηλέφωνο', d.phone],
    ['Περιοχή', d.area || '—'],
    ['Δοχεία 5 λίτρων', d.quantity || '—'],
    ['Σύνολο', summary(d.quantity)],
    ['Πότε να καλέσω', d.when || '—'],
    ['Σχόλια', d.notes || '—'],
  ];
  const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n');
  const telHref = 'tel:' + d.phone.replace(/[^\d+]/g, '');
  const html =
    '<h2 style="font-family:Georgia,serif;color:#2F3B1F">Νέο αίτημα παραγγελίας</h2>' +
    '<table cellpadding="6" style="font-family:Arial,sans-serif;font-size:15px">' +
    rows.map(([k, v]) => `<tr><td valign="top"><b>${escapeHtml(k)}</b></td><td style="white-space:pre-line">${escapeHtml(v)}</td></tr>`).join('') +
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

  const { data, errors, isBot } = validate(parseBody(req));

  // Στα bots απαντάμε "ok" για να μην καταλάβουν ότι κόπηκαν.
  if (isBot) return res.status(200).json({ ok: true });
  if (errors.length) return res.status(400).json({ error: 'invalid', fields: errors });

  try {
    await sendEmail(buildEmail(data));
    return res.status(200).json({ ok: true });
  } catch (err) {
    if (err.code === 'not_configured') {
      console.error('Missing RESEND_API_KEY or CONTACT_TO_EMAIL');
      return res.status(500).json({ error: 'not_configured' });
    }
    console.error('Send failed', err.message);
    return res.status(502).json({ error: 'send_failed' });
  }
}
