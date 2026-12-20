// Automatic checks run on every review before it can go live on its own.
// A flag never rejects a review: it only holds it for the owner to read.
// Low ratings are NOT a flag. Negative reviews publish exactly like positive ones.

const FLAG_LABELS = {
  contact_details: 'Has a phone number, email address or web link in the text',
  abusive_language: 'May contain profanity, insults or threats',
  self_review: 'Reviewer email matches the vendor\'s own email',
  same_device: 'Several reviews of this vendor from the same device in 30 days',
  spam_pattern: 'Looks like spam (repeated characters, mostly capitals, or repeated text)'
};

// Kept short on purpose: words that are almost never fair in a review.
const ABUSIVE = [
  'fuck', 'fucking', 'shit', 'bitch', 'bastard', 'asshole', 'dickhead', 'motherfucker', 'cunt', 'whore',
  'ashawo', 'mumu', 'werey', 'ode', 'olodo', 'oloshi', 'ewu', 'idiot', 'stupid', 'fool', 'useless woman', 'useless man',
  'i will kill', 'kill you', 'deal with you', 'you will die', 'burn your', 'see what i will do'
];
const ABUSIVE_RE = new RegExp('(^|[^a-z])(' + ABUSIVE.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|') + ')(?=$|[^a-z])', 'i');
const EMAIL_IN_TEXT = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const LINK_IN_TEXT = /(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(com|ng|net|org|co|io|me|shop|store)(\/\S*)?\b/i;
const PHONE_IN_TEXT = /(\+?\d[\d\s().-]{8,}\d)/;

function textFlags(text) {
  const t = String(text || '');
  const flags = [];
  const digits = (t.match(PHONE_IN_TEXT) || [''])[0].replace(/\D/g, '');
  if (EMAIL_IN_TEXT.test(t) || LINK_IN_TEXT.test(t) || digits.length >= 10) flags.push('contact_details');
  if (ABUSIVE_RE.test(t)) flags.push('abusive_language');
  const letters = t.replace(/[^a-zA-Z]/g, '');
  const caps = t.replace(/[^A-Z]/g, '');
  const words = t.toLowerCase().split(/\s+/).filter(Boolean);
  const unique = new Set(words);
  if (/(.)\1{7,}/.test(t) || (letters.length >= 40 && caps.length / letters.length > 0.7) || (words.length >= 12 && unique.size / words.length < 0.35)) {
    flags.push('spam_pattern');
  }
  return flags;
}

// db checks need the saved context: who the vendor is and the device hash
async function reviewFlags(db, rowsOf, r, vendorEmail) {
  const flags = textFlags(r.review_text);
  if (vendorEmail && String(vendorEmail).toLowerCase() === String(r.reviewer_email || '').toLowerCase()) flags.push('self_review');
  if (r.vendor_id && r.ip_hash) {
    const n = rowsOf(await db.sql`
      SELECT COUNT(*)::int AS n FROM reviews
      WHERE vendor_id = ${r.vendor_id} AND ip_hash = ${r.ip_hash} AND created_at > NOW() - INTERVAL '30 days'
    `)[0];
    if (n && Number(n.n) >= 3) flags.push('same_device');
  }
  return flags;
}

function flagText(csv) {
  return String(csv || '').split(',').filter(Boolean).map(f => FLAG_LABELS[f] || f);
}

module.exports = { textFlags, reviewFlags, flagText, FLAG_LABELS };
