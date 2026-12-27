import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { formatAverageTime, scoreImage, width, height } from './score-image.mjs';

const legacyQuizOrigin = 'https://dev.congobrazza-quiz.com';
const allowedQuizOrigins = new Set([legacyQuizOrigin, 'https://www.congobrazza-quiz.com']);
const { CBQ_SHARE_ORIGIN, CBQ_SHARE_DB = 'shares.sqlite', PORT = '8080' } = process.env;
// Bump this filename when the artwork changes to give social caches a new URL.
const imageVersion = 7;
const currentImageFile = `score-v${imageVersion}.png`;
const shareOrigin = new URL(CBQ_SHARE_ORIGIN);
if (CBQ_SHARE_ORIGIN !== shareOrigin.origin || shareOrigin.protocol !== 'https:') {
  throw new Error('Configurer une origine HTTPS de partage.');
}

const db = new DatabaseSync(CBQ_SHARE_DB);
db.exec(`
  CREATE TABLE IF NOT EXISTS shares (
    token TEXT PRIMARY KEY, first_name TEXT NOT NULL, category TEXT NOT NULL,
    correct INTEGER NOT NULL, total INTEGER NOT NULL, average_seconds REAL NOT NULL
  )
`);
if (!db.prepare('PRAGMA table_info(shares)').all().some(column => column.name === 'quiz_origin')) {
  db.exec("ALTER TABLE shares ADD COLUMN quiz_origin TEXT NOT NULL DEFAULT 'https://dev.congobrazza-quiz.com'");
}
const insert = db.prepare('INSERT INTO shares (token, first_name, category, correct, total, average_seconds, quiz_origin) VALUES (?, ?, ?, ?, ?, ?, ?)');
const lookup = db.prepare('SELECT first_name, category, correct, total, average_seconds, quiz_origin FROM shares WHERE token = ?');

const invitationsTtl = 60 * 60 * 1000;
db.exec(`
  CREATE TABLE IF NOT EXISTS invitations (
    token TEXT PRIMARY KEY, code TEXT NOT NULL, category TEXT NOT NULL,
    mode TEXT NOT NULL, host_name TEXT, expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS invitations_expiry ON invitations(expires_at);
`);
if (!db.prepare('PRAGMA table_info(invitations)').all().some(column => column.name === 'quiz_origin')) {
  db.exec("ALTER TABLE invitations ADD COLUMN quiz_origin TEXT NOT NULL DEFAULT 'https://dev.congobrazza-quiz.com'");
}
const insertInvitation = db.prepare('INSERT INTO invitations (token, code, category, mode, host_name, expires_at, quiz_origin) VALUES (?, ?, ?, ?, ?, ?, ?)');
const findInvitation = db.prepare('SELECT code, category, mode, host_name, quiz_origin FROM invitations WHERE token = ? AND expires_at > ?');
const deleteExpiredInvitations = db.prepare('DELETE FROM invitations WHERE expires_at <= ?');
deleteExpiredInvitations.run(Date.now());
setInterval(() => {
  try {
    deleteExpiredInvitations.run(Date.now());
  } catch (error) {
    console.error('Nettoyage des invitations indisponible', error.code);
  }
}, 60_000).unref();

async function readJson(request) {
  let body = '';
  request.setEncoding('utf8');
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > 1024) return null;
  }

  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return null;
  }
  return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
}

function readResult(data) {
  if (!data) return null;
  const { first_name, category, correct, total, average_seconds, consent } = data;
  if (consent !== true || typeof first_name !== 'string' || first_name.length > 40 ||
      !/^\p{L}+(?:['’-]\p{L}+)*$/u.test(first_name) ||
      typeof category !== 'string' || !category.trim() || category.length > 80 ||
      !Number.isInteger(total) || total < 1 || total > 10 ||
      !Number.isInteger(correct) || correct < 0 || correct > total ||
      !Number.isFinite(average_seconds) || average_seconds < 0 || average_seconds > 20) return null;
  return { first_name, category: category.trim(), correct, total, average_seconds };
}

function readInvitation(data) {
  if (!data || Object.keys(data).some((key) => !['code', 'category', 'mode', 'host_name', 'consent'].includes(key))) return null;
  const { code, category, mode, host_name = null, consent } = data;
  const publicText = (value, limit) => typeof value === 'string' &&
    value.length <= limit && value.trim() && !/[\p{Cc}]/u.test(value);
  if (consent !== true || typeof code !== 'string' || !/^[A-F0-9]{10}$/.test(code) ||
      !['room', 'network'].includes(mode) || !publicText(category, 80) ||
      (host_name !== null && (!publicText(host_name, 40) || host_name.includes('@')))) return null;
  return { code, category: category.trim(), mode, host_name: host_name?.trim() ?? null };
}

const pageStyle = `
body{margin:0;background:#071e39;color:#fff;font:1rem system-ui}
main{max-width:75rem;margin:auto;padding:1rem}
.result-card{position:relative;max-width:56.25rem;margin:auto}
.result-card img{display:block;width:100%;height:auto}
.result-card-play{position:absolute;inset:80% 21.5% 10.5%;border-radius:100vmax}
.result-card-play:focus-visible{outline:3px solid white;outline-offset:3px}
a{color:#ffdc62}
`;
const styleHash = createHash('sha256').update(pageStyle).digest('base64');

const headers = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'sha256-${styleHash}'; base-uri 'none'; frame-ancestors 'none'`,
};

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => entities[character]);

function html(result, page, image) {
  const quizUrl = (allowedQuizOrigins.has(result.quiz_origin) ? result.quiz_origin : legacyQuizOrigin) + "/";
  const { first_name, category, correct, total, average_seconds } = result;
  const title = `${first_name} a obtenu ${correct}/${total} à Congo Brazza Quiz !`;
  const time = formatAverageTime(average_seconds);
  const description = `${first_name} · ${correct}/${total} · ${category} · Temps moyen par question ${time}. Feras-tu mieux ?`;
  const alt = `Score de ${first_name} à Congo Brazza Quiz : ${correct}/${total}`;
  return shareHtml({
    title, description, page, image, alt, imageWidth: width, imageHeight: height,
    body: `<div class="result-card">
<img src="${escape(image)}" alt="${escape(alt)}" width="${width}" height="${height}">
<a class="result-card-play" href="${quizUrl}" aria-label="Relève le défi !"></a>
</div>
<p><a href="${quizUrl}">Jouer à Congo Brazza Quiz</a></p>`,
  });
}

function shareHtml({ title, description, page, image, alt, imageWidth, imageHeight, body }) {
  return `<!doctype html>
<html lang="fr" prefix="og: https://ogp.me/ns#">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
<meta name="robots" content="noindex, nofollow, noarchive">
<link rel="canonical" href="${escape(page)}">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
<meta property="og:url" content="${escape(page)}">
<meta property="og:site_name" content="Congo Brazza Quiz">
<meta property="og:type" content="website">
<meta property="og:locale" content="fr_CG">
<meta property="og:image" content="${escape(image)}">
<meta property="og:image:secure_url" content="${escape(image)}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${imageWidth}">
<meta property="og:image:height" content="${imageHeight}">
<meta property="og:image:alt" content="${escape(alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escape(title)}">
<meta name="twitter:description" content="${escape(description)}">
<meta name="twitter:image" content="${escape(image)}">
<meta name="twitter:image:alt" content="${escape(alt)}">
<style>${pageStyle}</style>
</head>
<body>
<main>
<h1>${escape(title)}</h1>
<p>${escape(description)}</p>
${body}
</main>
</body>
</html>`;
}

const invitationImagePath = '/i/congo-brazza-quiz-v1.png';
const invitationImage = readFileSync(new URL('../../og/congo-brazza-quiz.png', import.meta.url));
const invitationWidth = invitationImage.readUInt32BE(16);
const invitationHeight = invitationImage.readUInt32BE(20);
const tokenPattern = '([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})';
const invitationRoute = new RegExp(`^/i/${tokenPattern}$`);
const route = new RegExp(`^/r/${tokenPattern}(?:/(score(?:-portrait)?(?:-v[1-9]\\d*)?\\.png))?$`);

function invitationHtml(token, { code, host_name, category, mode, quiz_origin }) {
  const quizOrigin = allowedQuizOrigins.has(quiz_origin) ? quiz_origin : legacyQuizOrigin;
  const title = 'Invitation à Congo Brazza Quiz';
  const description = `${host_name ? host_name + ' vous invite' : 'Rejoignez une partie'} · ${category} · ${mode === 'room' ? 'Salle' : 'Réseau'}`;
  const join = quizOrigin + '/pages/multijoueur.html?code=' + code;
  return shareHtml({
    title, description,
    page: shareOrigin.origin + '/i/' + token,
    image: shareOrigin.origin + invitationImagePath,
    alt: 'Logo officiel de Congo Brazza Quiz',
    imageWidth: invitationWidth, imageHeight: invitationHeight,
    body: `<p><a href="${escape(join)}">Rejoindre la partie</a></p>`,
  });
}

createServer(async (request, response) => {
  function send(status, body, type = 'text/plain; charset=utf-8', extra = {}) {
    response.writeHead(status, { ...headers, ...extra, 'Content-Type': type });
    response.end(request.method === 'HEAD' ? undefined : body);
  }

  // Match origin-form paths and use configured HTTPS origin for metadata.
  const path = request.url.split('?', 1)[0];
  const requestOrigin = request.headers.origin;
  if (path === '/r' || path === '/i') {
    if (!allowedQuizOrigins.has(requestOrigin)) return send(403, 'Origine refusée.');
    const cors = {
      'Access-Control-Allow-Origin': requestOrigin,
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return send(204, '', undefined, cors);
    if (request.method !== 'POST') return send(405, 'Méthode non autorisée.', undefined, { ...cors, Allow: 'POST, OPTIONS' });
    if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
      return send(415, 'Format non pris en charge.', undefined, cors);
    }
    try {
      const data = await readJson(request);
      if (path === '/i') {
        const invitation = readInvitation(data);
        if (!invitation) return send(400, 'Invitation invalide.', undefined, cors);
        const token = randomUUID();
        const expiresAt = Date.now() + invitationsTtl;
        insertInvitation.run(token, invitation.code, invitation.category, invitation.mode, invitation.host_name, expiresAt, requestOrigin);
        return send(201, JSON.stringify({ token, expires_at: new Date(expiresAt).toISOString() }), 'application/json', cors);
      }
      const result = readResult(data);
      if (!result) return send(400, 'Résultat invalide.', undefined, cors);
      const token = randomUUID();
      insert.run(token, result.first_name, result.category, result.correct, result.total, result.average_seconds, requestOrigin);
      return send(201, JSON.stringify({ token }), 'application/json', cors);
    } catch {
      return send(503, 'Partage temporairement indisponible.', undefined, cors);
    }
  }
  const invitation = invitationRoute.exec(path);
  if (invitation || path === invitationImagePath) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return send(405, 'Méthode non autorisée.', undefined, { Allow: 'GET, HEAD' });
    }
    if (path === invitationImagePath) {
      return send(200, invitationImage, 'image/png', {
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Content-Length': invitationImage.length,
      });
    }
    try {
      const [, token] = invitation;
      const preview = findInvitation.get(token, Date.now());
      if (!preview) return send(404, 'Invitation introuvable.');
      return send(200, invitationHtml(token, preview), 'text/html; charset=utf-8');
    } catch {
      return send(503, 'Invitations temporairement indisponibles.');
    }
  }
  const match = route.exec(path);
  if (!match) return send(404, 'Résultat introuvable.');
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return send(405, 'Méthode non autorisée.', undefined, { Allow: 'GET, HEAD' });
  }

  const [, token, imagePath] = match;
  const page = `${shareOrigin.origin}/r/${token}`;
  const image = `${page}/${currentImageFile}`;

  try {
    const result = lookup.get(token);
    if (!result) return send(404, 'Résultat introuvable.');
    if (imagePath) {
      return send(200, request.method === 'HEAD' ? undefined : await scoreImage(result), 'image/png', {
        ...(allowedQuizOrigins.has(requestOrigin) ? { 'Access-Control-Allow-Origin': requestOrigin } : {}),
        Vary: 'Origin',
      });
    }
    return send(200, html(result, page, image), 'text/html; charset=utf-8');
  } catch {
    return send(503, 'Résultat temporairement indisponible.');
  }
}).listen(Number(PORT), '0.0.0.0');
