// Extra parts of a vendor profile: a photo gallery and packages.
//   gallery:  up to 7 photos besides the main one. The dashboard sends the full
//             list in order: { keep: <photo id> } for photos already saved, or
//             { data: <data URL> } for new ones. Anything not sent is removed.
//   packages: up to 3, each { name, price, includes } (includes = one item per line).
const { rowsOf, clean, validPhoto } = require('./common');

const MAX_GALLERY = 7;
const MAX_PACKAGES = 3;

function readPackages(list) {
  if (list === undefined) return { value: undefined };
  if (!Array.isArray(list)) return { value: null };
  const out = [];
  for (const p of list.slice(0, MAX_PACKAGES)) {
    const name = clean(p && p.name, 60);
    const includes = clean(p && p.includes, 600);
    const price = Number(String((p && p.price) || '').replace(/[^\d.]/g, ''));
    if (!name && !includes && !price) continue;
    if (!name) return { error: 'Give each package a name, for example Silver, Gold or Full day.' };
    if (!(price >= 0) || price > 1e10) return { error: 'Please enter a valid price for the package "' + name + '".' };
    out.push({ name, price, includes });
  }
  return { value: out.length ? JSON.stringify(out) : null };
}

function readGallery(list) {
  if (list === undefined) return { value: undefined };
  if (!Array.isArray(list)) return { value: [] };
  if (list.length > MAX_GALLERY) return { error: 'You can add up to ' + MAX_GALLERY + ' extra photos.' };
  const out = [];
  for (const g of list) {
    if (g && g.keep) { out.push({ keep: parseInt(g.keep, 10) }); continue; }
    const data = validPhoto(g && g.data);
    if (!data) return { error: 'One of your gallery photos could not be used. Please try a smaller JPG or PNG.' };
    out.push({ data });
  }
  return { value: out };
}

async function saveGallery(db, listingId, gallery) {
  if (gallery === undefined) return;
  const keepIds = gallery.filter(g => g.keep).map(g => g.keep);
  const existing = rowsOf(await db.sql`SELECT id FROM listing_photos WHERE listing_id = ${listingId}`).map(r => r.id);
  for (const id of existing) if (keepIds.indexOf(id) === -1) await db.sql`DELETE FROM listing_photos WHERE id = ${id}`;
  let pos = 0;
  for (const g of gallery) {
    pos++;
    if (g.keep) { if (existing.indexOf(g.keep) !== -1) await db.sql`UPDATE listing_photos SET position = ${pos} WHERE id = ${g.keep}`; }
    else await db.sql`INSERT INTO listing_photos (listing_id, position, data_url) VALUES (${listingId}, ${pos}, ${g.data})`;
  }
}

async function galleryFor(db, listingId) {
  return rowsOf(await db.sql`SELECT id, created_at FROM listing_photos WHERE listing_id = ${listingId} ORDER BY position, id`)
    .map(p => ({ id: p.id, url: '/.netlify/functions/listing-photo?photo=' + p.id + '&v=' + new Date(p.created_at).getTime() }));
}

function packagesOf(text) {
  try { const v = JSON.parse(text || 'null'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}

module.exports = { readPackages, readGallery, saveGallery, galleryFor, packagesOf, MAX_GALLERY };
