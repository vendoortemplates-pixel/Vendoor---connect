// Weekly backup: every table in the database, saved as one compressed JSON file
// and emailed to the owner. Photos are left out to keep the email small (vendors
// keep their own copies); everything else is included, so the site's data can be
// restored if anything ever goes wrong.
const zlib = require('zlib');
const { rowsOf } = require('./common');

const SKIP_TABLES = ['site_views', 'site_visitors']; // anonymous visit counts, rebuilt by use
const PHOTO_COLUMNS = ['photo_data_url', 'data_url'];
const OWNER = 'vendoor.templates@gmail.com';
const FROM = process.env.EMAIL_FROM || 'Vendoor Connect <orders@vendoorconnect.com>';

async function makeBackup(db) {
  const tables = rowsOf(await db.sql`
    SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name
  `).map(r => r.table_name).filter(t => SKIP_TABLES.indexOf(t) === -1 && /^[a-z_][a-z0-9_]*$/.test(t));
  const out = { site: 'vendoorconnect.com', createdAt: new Date().toISOString(), tables: {} };
  const counts = {};
  for (const t of tables) {
    // Table names come from the database itself and are checked above.
    const q = Object.assign([`SELECT * FROM ${t}`], { raw: [`SELECT * FROM ${t}`] });
    const rows = rowsOf(await db.sql(q));
    rows.forEach(r => PHOTO_COLUMNS.forEach(c => { if (r[c]) r[c] = '[photo not included]'; }));
    out.tables[t] = rows;
    counts[t] = rows.length;
  }
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(out)));
  return { gz, counts, createdAt: out.createdAt };
}

async function emailBackup(db, to) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: 'RESEND_API_KEY is not set' };
  const b = await makeBackup(db);
  const day = b.createdAt.slice(0, 10);
  const rows = Object.keys(b.counts).map(t => `<tr><td style="padding:4px 12px 4px 0">${t.replace(/_/g, ' ')}</td><td style="padding:4px 0;text-align:right">${b.counts[t]}</td></tr>`).join('');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: FROM, to: [to || OWNER], subject: 'Vendoor Connect weekly backup, ' + day,
      html: '<div style="font-family:Arial,sans-serif;color:#5B4636;line-height:1.6"><p>Your weekly backup of the Vendoor Connect database is attached (' + Math.round(b.gz.length / 1024) + ' KB).</p>' +
        '<p>Keep this email. If anything ever goes wrong with the site, this file lets us restore your vendors, reviews, orders and messages. Photos are not included.</p>' +
        '<table style="font-size:13px;border-collapse:collapse">' + rows + '</table></div>',
      attachments: [{ filename: 'vendoor-connect-backup-' + day + '.json.gz', content: b.gz.toString('base64') }]
    })
  });
  return { ok: res.ok, error: res.ok ? null : 'Resend ' + res.status, bytes: b.gz.length, counts: b.counts };
}

module.exports = { makeBackup, emailBackup };
