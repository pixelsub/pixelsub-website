// express-session store backed by Postgres, so sign-ins survive deploys and
// restarts (the default MemoryStore forgets everyone whenever the server restarts).
//
// Table: user_sessions (sid TEXT PK, sess TEXT JSON, expire TIMESTAMPTZ).
// Expired rows are removed every hour.

const session = require('express-session');

class PgSessionStore extends session.Store {
  constructor(pool, { ttlMs = 365 * 24 * 60 * 60 * 1000 } = {}) {
    super();
    this.pool = pool;
    this.ttlMs = ttlMs;
    this.ready = pool.query(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        sid VARCHAR(255) PRIMARY KEY,
        sess TEXT NOT NULL,
        expire TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_user_sessions_expire ON user_sessions(expire);
    `).catch(err => console.error('Session table setup failed:', err.message));
    this.cleanup = setInterval(() => {
      this.pool.query('DELETE FROM user_sessions WHERE expire < NOW()').catch(() => {});
    }, 60 * 60 * 1000);
    if (this.cleanup.unref) this.cleanup.unref();
  }

  expiryOf(sess) {
    const ms = sess && sess.cookie && sess.cookie.expires
      ? new Date(sess.cookie.expires).getTime()
      : Date.now() + this.ttlMs;
    return new Date(Number.isFinite(ms) ? ms : Date.now() + this.ttlMs);
  }

  get(sid, cb) {
    this.ready
      .then(() => this.pool.query('SELECT sess, expire FROM user_sessions WHERE sid = $1', [sid]))
      .then(r => {
        const row = r.rows[0];
        if (!row || new Date(row.expire).getTime() < Date.now()) return cb(null, null);
        let data = null;
        try { data = JSON.parse(row.sess); } catch (e) { /* corrupt row — treat as signed out */ }
        cb(null, data);
      })
      .catch(err => cb(err));
  }

  set(sid, sess, cb = () => {}) {
    const expire = this.expiryOf(sess);
    const json = JSON.stringify(sess);
    // Delete + insert instead of an upsert so the in-memory dev database handles it too.
    this.ready
      .then(() => this.pool.query('DELETE FROM user_sessions WHERE sid = $1', [sid]))
      .then(() => this.pool.query('INSERT INTO user_sessions (sid, sess, expire) VALUES ($1, $2, $3)', [sid, json, expire]))
      .then(() => cb(null))
      .catch(err => cb(err));
  }

  touch(sid, sess, cb = () => {}) {
    this.ready
      .then(() => this.pool.query('UPDATE user_sessions SET expire = $1 WHERE sid = $2', [this.expiryOf(sess), sid]))
      .then(() => cb(null))
      .catch(err => cb(err));
  }

  destroy(sid, cb = () => {}) {
    this.ready
      .then(() => this.pool.query('DELETE FROM user_sessions WHERE sid = $1', [sid]))
      .then(() => cb(null))
      .catch(err => cb(err));
  }
}

// The cookie-signing secret. SESSION_SECRET wins; without it a random secret is
// made once and kept in the database, so a restart doesn't sign everyone out.
async function loadSessionSecret(pool) {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (!pool) return require('crypto').randomBytes(48).toString('base64url');
  await pool.query('CREATE TABLE IF NOT EXISTS app_secrets (key VARCHAR(100) PRIMARY KEY, value TEXT NOT NULL)');
  const found = await pool.query("SELECT value FROM app_secrets WHERE key = 'session_secret'");
  if (found.rows[0]) return found.rows[0].value;
  const secret = require('crypto').randomBytes(48).toString('base64url');
  await pool.query("INSERT INTO app_secrets (key, value) VALUES ('session_secret', $1)", [secret]);
  // Another instance may have written one at the same moment: use whatever is stored.
  const again = await pool.query("SELECT value FROM app_secrets WHERE key = 'session_secret'");
  return (again.rows[0] && again.rows[0].value) || secret;
}

module.exports = { PgSessionStore, loadSessionSecret };
