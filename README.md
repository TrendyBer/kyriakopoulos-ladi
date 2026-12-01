# Ελαιόλαδο Κυριακόπουλου — σελίδα

Μία στατική σελίδα (`index.html`) και μία Vercel function (`api/contact.js`) που στέλνει τη φόρμα στο email σου μέσω Resend.

## Αρχεία
- `index.html` — όλη η σελίδα (CSS και JS μέσα)
- `api/contact.js` — δέχεται τη φόρμα, ελέγχει τα στοιχεία, κόβει bots, στέλνει email
- `favicon.svg` — το μονόγραμμα
- `tests/contact.test.js` — τεστ της φόρμας (`npm test`)

## Μεταβλητές στο Vercel
| Όνομα | Τιμή |
|---|---|
| `RESEND_API_KEY` | το κλειδί από το Resend |
| `CONTACT_TO_EMAIL` | το email όπου θα έρχονται τα μηνύματα (ίδιο με του λογαριασμού Resend) |
| `CONTACT_FROM_EMAIL` | προαιρετικό, μόνο όταν επιβεβαιώσεις δικό σου domain στο Resend |

## Φωτογραφίες
Βάλε τις εικόνες σε φάκελο `img/` και στο `index.html` αντικατάστησε τα δύο `<div class="photo" ...>` με το `<img ...>` που γράφει το σχόλιο ακριβώς από πάνω τους.
