const express = require('express');
const path = require('node:path');
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { canWrite, readSection, saveSection, regions, sections } = require('./site-content');

const router = express.Router();
const uiPath = path.join(__dirname, 'admin-ui');
const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN;
const adminOrigin = railwayDomain ? 'https://' + railwayDomain : null;
const onRailway = Boolean(process.env.RAILWAY_ENVIRONMENT_ID || railwayDomain);
const localPort = process.env.PORT || 3000;
const localOrigins = new Set([`http://localhost:${localPort}`, `http://127.0.0.1:${localPort}`]);
const cookieName = onRailway ? '__Host-site-admin' : 'site-admin';
const cookieOptions = { path: '/', httpOnly: true, secure: onRailway, sameSite: 'strict' };
const sessionLifetime = 8 * 60 * 60 * 1000;
const maxAttempts = 20;
const attemptWindow = 60 * 1000;
const sessions = new Map();
const attempts = new Map();
const password = (process.env.ADMIN_PASSWORD || '').trim();
const digest = (value) => createHash('sha256').update(value).digest();
const passwordHash = /^[0-9a-f]{48}$/i.test(password) ? digest(password) : null;
const setupIssues = [];
if (!password) {
  setupIssues.push('Set ADMIN_PASSWORD in the service’s Variables tab.');
} else if (!passwordHash) {
  setupIssues.push('ADMIN_PASSWORD must be the 48-character hex output of openssl rand -hex 24.');
}
if (!canWrite) setupIssues.push('Attach a persistent Railway volume to this service.');
if (onRailway && !adminOrigin) setupIssues.push('Add a Railway public domain for this service.');

function sessionKey(req) {
  const cookie = req.headers.cookie?.split(';').map((entry) => entry.trim())
    .find((entry) => entry.startsWith(cookieName + '='));
  const token = cookie?.slice(cookieName.length + 1);
  return token && /^[0-9a-f]{64}$/.test(token) ? digest(token).toString('hex') : null;
}

function requireSession(req, res, next) {
  const key = sessionKey(req);
  const expiresAt = sessions.get(key);
  if (expiresAt > Date.now()) return next();
  sessions.delete(key);
  res.status(401).json({ error: 'Sign in to continue.' });
}

function requireSameOrigin(req, res, next) {
  const origin = req.get('Origin');
  if (onRailway ? origin === adminOrigin : localOrigins.has(origin)) return next();
  res.status(403).json({ error: 'This request must come from the admin page.' });
}

function pruneExpired(entries, now) {
  for (const [key, expiresAt] of entries) {
    if (expiresAt <= now) entries.delete(key);
  }
}

router.use((req, res, next) => {
  res.set({
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
  });
  next();
});

router.use('/assets', express.static(uiPath, { index: false }));
router.get('/', (req, res) => res.sendFile('index.html', { root: uiPath }));
router.use((req, res, next) => {
  if (setupIssues.length === 0) return next();
  res.status(503).json({ error: setupIssues.join(' ') + (onRailway ? ' Deploy the changes to apply them.' : '') });
});

router.post('/login', requireSameOrigin, express.json({ limit: '2kb' }), (req, res) => {
  const now = Date.now();
  for (const [key, entry] of attempts) {
    if (entry.until <= now) attempts.delete(key);
  }
  const entry = attempts.get(req.ip) || { count: 0, until: now + attemptWindow };
  if (entry.count >= maxAttempts) {
    res.set('Retry-After', Math.ceil((entry.until - now) / 1000).toString());
    return res.status(429).json({ error: 'Too many attempts. Try again in a minute.' });
  }

  if (typeof req.body?.password !== 'string' || !timingSafeEqual(digest(req.body.password.trim()), passwordHash)) {
    entry.count++;
    attempts.set(req.ip, entry);
    return res.status(401).json({ error: 'Incorrect password.' });
  }

  attempts.delete(req.ip);
  sessions.delete(sessionKey(req));
  pruneExpired(sessions, now);
  const token = randomBytes(32).toString('hex');
  sessions.set(digest(token).toString('hex'), now + sessionLifetime);
  res.cookie(cookieName, token, { ...cookieOptions, maxAge: sessionLifetime });
  res.sendStatus(204);
});

router.post('/logout', requireSameOrigin, (req, res) => {
  sessions.delete(sessionKey(req));
  res.clearCookie(cookieName, cookieOptions);
  res.sendStatus(204);
});

router.get('/content', requireSession, (req, res) => {
  res.json({ travel: readSection('travel'), reads: readSection('reads'), regions });
});

router.put('/content/:section', requireSameOrigin, requireSession, express.json({ limit: '512kb' }), (req, res) => {
  const { section } = req.params;
  if (!sections.includes(section)) return res.sendStatus(404);
  if (req.body?.version !== readSection(section).version) {
    return res.status(409).json({ error: 'This section changed in another tab. Reload before saving again.' });
  }

  try {
    res.json(saveSection(section, req.body.value));
  } catch (error) {
    if (!error.code) return res.status(400).json({ error: error.message });
    console.error('Could not save site content:', error.code);
    res.status(500).json({ error: 'The update could not be saved. Please try again.' });
  }
});

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  res.status(error.status === 413 ? 413 : 400).json({ error: 'The request could not be read.' });
});

module.exports = router;
