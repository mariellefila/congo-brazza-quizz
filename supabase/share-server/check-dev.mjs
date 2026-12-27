import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const origin = 'https://share-dev.congobrazza-quiz.com';
const quiz = 'https://dev.congobrazza-quiz.com';
const page = new URL(process.argv[2]);
assert.equal(page.origin, origin);
assert.match(page.pathname, /^\/r\/[0-9a-f-]{36}$/);

let expectedImage;
for (const agent of ['Mozilla/5.0', 'facebookexternalhit/1.1', 'WhatsApp/2.2236.3 N']) {
  const options = { headers: { 'User-Agent': agent }, redirect: 'error' };
  const response = await fetch(page, options);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  const html = await response.text();
  const property = (name) => [...html.matchAll(/<meta property="([^"]+)" content="([^"]*)">/g)]
    .find(([, key]) => key === name)?.[2];

  assert.equal(property('og:url'), page.href);
  assert.ok(html.includes(`href="${quiz}/"`));
  assert.match(property('og:title'), / a obtenu \d+\/\d+/);
  assert.match(property('og:description'), /Temps moyen par question \d+,\d s\. Feras-tu mieux/);
  const imageURL = property('og:image');
  const imagePath = new URL(imageURL);
  assert.equal(imagePath.origin, page.origin);
  assert.equal(imagePath.pathname.slice(0, page.pathname.length + 1), page.pathname + '/');
  assert.match(imagePath.pathname.split('/').at(-1), /^score-v[1-9]\d*\.png$/);
  assert.equal(property('og:image:secure_url'), imageURL);
  assert.equal(property('og:image:type'), 'image/png');
  assert.equal(property('og:image:width'), '1200');
  assert.equal(property('og:image:height'), '1200');
  const alt = property('og:image:alt');
  assert.match(alt, /^Score de .+ à Congo Brazza Quiz\s*:\s*\d+\/\d+$/);
  assert.ok(html.includes(`<img src="${imageURL}" alt="${alt}" width="1200" height="1200">`));

  const responsePNG = await fetch(imageURL, options);
  assert.equal(responsePNG.status, 200);
  assert.equal(responsePNG.headers.get('content-type'), 'image/png');
  const png = Buffer.from(await responsePNG.arrayBuffer());
  assert.ok(png.length < 600_000, `PNG trop lourd pour WhatsApp : ${png.length} octets`);
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 1200);
  expectedImage ??= png;
  assert.ok(expectedImage.equals(png), `PNG différent pour ${agent}`);
  console.log(`${agent} | ${imageURL} | SHA-256 ${createHash('sha256').update(png).digest('hex')}`);
}

for (const filename of ['score.png', 'score-portrait.png']) {
  const legacy = await fetch(`${page.href}/${filename}`, { redirect: 'error' });
  assert.equal(legacy.status, 200);
  assert.ok(expectedImage.equals(Buffer.from(await legacy.arrayBuffer())), `Le PNG historique diffère : ${filename}`);
}
