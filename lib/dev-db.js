// In-memory Postgres for local development, used only when DATABASE_URL is
// empty and NODE_ENV is not "production". Data lives in RAM and is gone when the
// server stops — it exists so localhost shows products and the admin panel works
// without connecting to the live Railway database.
//
// pg-mem lacks a few Postgres features this app uses, so queries are adjusted:
//   * DECIMAL(10,2) columns become float
//   * `col = ANY($n::int[])` becomes `col IN (...)` with the array inlined
function createDevPool() {
  const { newDb } = require('pg-mem'); // devDependency: never loaded in production
  const db = newDb();
  const { Pool: MemPool } = db.adapters.createPg();

  function adapt(text, params) {
    if (typeof text !== 'string') return [text, params];
    let sql = text.replace(/DECIMAL\(\d+,\s*\d+\)/gi, 'float');
    const m = sql.match(/=\s*ANY\(\$(\d+)::int\[\]\)/);
    if (m && Array.isArray(params)) {
      const idx = Number(m[1]) - 1;
      const list = (params[idx] || []).map(Number).filter(Number.isFinite);
      sql = sql.replace(m[0], `IN (${list.length ? list.join(',') : 'NULL'})`);
      params = params.filter((_, i) => i !== idx);
      // Renumber the placeholders after the one that was removed.
      sql = sql.replace(/\$(\d+)/g, (s, n) => (Number(n) > idx + 1 ? `$${Number(n) - 1}` : s));
    }
    return [sql, params];
  }

  function wrap(client) {
    const query = client.query.bind(client);
    client.query = (text, params, ...rest) => {
      const [sql, p] = adapt(text, params);
      return p === undefined ? query(sql, ...rest) : query(sql, p, ...rest);
    };
    return client;
  }

  class DevPool extends MemPool {
    constructor(...args) { super(...args); wrap(this); }
    async connect() { return wrap(await super.connect()); }
  }
  return new DevPool();
}

module.exports = { createDevPool };
