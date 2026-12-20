// Runs every Sunday (see netlify.toml): emails the owner a backup of the database.
const { getDb } = require('../lib/common');
const { emailBackup } = require('../lib/backup');

exports.handler = async () => {
  try {
    const out = await emailBackup(getDb());
    console.log('weekly-backup', JSON.stringify({ ok: out.ok, bytes: out.bytes, error: out.error }));
    return { statusCode: out.ok ? 200 : 500, body: JSON.stringify({ ok: out.ok }) };
  } catch (err) {
    console.error('weekly-backup error:', err);
    return { statusCode: 500, body: 'error' };
  }
};
