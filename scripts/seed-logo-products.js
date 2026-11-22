// Manual re-run of the logo-product seed. The server already does this once on
// startup; use this only if you want to run it again.   npm run seed:logos
require('dotenv').config();
const { Pool } = require('pg');
const { seedLogoProducts } = require('../lib/logo-products');

(async () => {
  if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is not set.'); process.exit(1); }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  const added = await seedLogoProducts(pool);
  console.log(`Done. ${added} product(s) added.`);
  await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });