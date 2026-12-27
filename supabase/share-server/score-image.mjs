import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

sharp.cache(false);
sharp.concurrency(1);

export const width = 1200;
export const height = width;

const local = (file) => readFileSync(new URL(file, import.meta.url));
const data = (type, buffer) => `data:image/${type};base64,${buffer.toString('base64')}`;
const squareBackground = data('jpeg', local('./graphics/square-background.jpg'));
const svgOptions = {
  font: {
    loadSystemFonts: false,
    defaultFontFamily: 'DejaVu Sans',
    fontFiles: ['DejaVuSans', 'DejaVuSans-Bold', 'DejaVuSans-BoldOblique']
      .map((font) => fileURLToPath(new URL(`./graphics/fonts/${font}.ttf`, import.meta.url))),
  },
};
const rasterAsset = (path, size) => data('png', new Resvg(local(path), {
  fitTo: { mode: 'width', value: size },
}).render().asPng());

const asset = (directory, file) => `../../rebuild/${directory}/${file.normalize('NFD')}`;
const categoryFiles = {
  geographie: 'Géographie.svg',
  histoire: 'Histoire.svg',
  gastronomie: 'Gastronomie.svg',
  politique: 'Politique.svg',
  litterature: 'Littérature.svg',
  tourisme: 'Tourisme.svg',
  droitsociete: 'Droit  & société.svg',
  droitetsociete: 'Droit  & société.svg',
  aleatoire: 'Aléatoire.svg',
  culturegenerale: 'Aléatoire.svg',
};
const categoryIcons = new Map();
const normalize = (value) => value.normalize('NFD').toLowerCase().replace(/[^a-z]/g, '');

function categoryIcon(category) {
  const file = categoryFiles[normalize(category)] ?? categoryFiles.aleatoire;
  if (!categoryIcons.has(file)) {
    categoryIcons.set(file, rasterAsset(asset('asette-catégorie', file), 230));
  }
  return categoryIcons.get(file);
}

function escape(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[char]);
}

function image(href, x, y, w, h) {
  return `<image href="${href}" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
}

function text(value, x, y, size, { color = '#fff', anchor = 'middle', italic = false } = {}) {
  const properties = `x="${x}" font-size="${size}" text-anchor="${anchor}" font-weight="700"${italic ? ' font-style="italic"' : ''}`;
  return `<text ${properties} y="${y + 3}" fill="#071328" opacity=".85">${escape(value)}</text>
    <text ${properties} y="${y}" fill="${color}">${escape(value)}</text>`;
}

function fit(value, nominalSize, maxWidth) {
  return Math.min(nominalSize, Math.floor(maxWidth / (Math.max(1, [...value].length) * 0.77)));
}

function playerName(name, { x, y, size, maxWidth, lineHeight }) {
  const options = { italic: true };
  const characters = [...name];
  if (characters.length <= 20) return text(name, x, y, fit(name, size, maxWidth), options);

  const middle = Math.ceil(characters.length / 2);
  const separators = characters.flatMap((character, index) => character === '-' ? [index + 1] : []);
  const split = separators.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0] ?? middle;
  const lines = [
    characters.slice(0, split).join(''),
    characters.slice(split).join(''),
  ];
  const fontSize = Math.min(lineHeight, ...lines.map((line) => fit(line, size, maxWidth)));
  return text(lines[0], x, y - lineHeight, fontSize, options) + text(lines[1], x, y, fontSize, options);
}

function categoryBadge(result, { center, y, iconSize, maxWidth, fontSize }) {
  const labelSize = fit(result.category, fontSize, maxWidth - iconSize);
  const labelWidth = Math.min(maxWidth - iconSize, [...result.category].length * labelSize * .59);
  const start = center - (labelWidth + iconSize) / 2;
  const icon = image(categoryIcon(result.category), start - 8, y - iconSize * .72, iconSize, iconSize);
  return `<g filter="url(#category-ink)">${icon}</g>`
    + text(result.category, start + iconSize, y, labelSize, { anchor: 'start' });
}

const definitions = `<defs>
  <linearGradient id="gold" x2="0" y2="1">
    <stop stop-color="#fffab4"/><stop offset=".48" stop-color="#fff14b"/>
    <stop offset=".6" stop-color="#ffc400"/><stop offset=".93" stop-color="#fff06b"/>
  </linearGradient>
  <filter id="category-ink"><feColorMatrix values="0 0 0 0 1  0 0 0 0 .95  0 0 0 0 .78  0 0 0 3 0"/></filter>
</defs>`;

function scoreText(score, x, y, size) {
  const properties = `x="${x}" text-anchor="middle" font-weight="700" font-size="${size}"`;
  return `<text ${properties} y="${y + 8}" fill="#9c2600" stroke="#572000" stroke-width="5">${score}</text>
    <text ${properties} y="${y}" fill="url(#gold)" stroke="#ffed87" stroke-width="2">${score}</text>`;
}

function resultsLayer(result, score, duration) {
  return playerName(result.first_name, { x: 768, y: 453, size: 123, maxWidth: 630, lineHeight: 49 })
    + scoreText(score, 768, 728, fit(score, 218, 650))
    + categoryBadge(result, { center: 768, y: 857, iconSize: 130, maxWidth: 650, fontSize: 77 })
    + text(score, 408, 994, 65, { anchor: 'start', italic: true })
    + text(duration, 988, 983, 59, { anchor: 'start', italic: true });
}

const numberFormat = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function formatAverageTime(seconds) {
  return `${numberFormat.format(seconds)} s`;
}

export async function scoreImage(result) {
  const score = `${result.correct}/${result.total}`;
  const duration = formatAverageTime(result.average_seconds);
  const artwork = image(squareBackground, 0, 0, 1536, 1536) + resultsLayer(result, score, duration);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 1536 1536" font-family="DejaVu Sans">${definitions}${artwork}</svg>`;
  const rendered = new Resvg(svg, svgOptions).render();

  // Keep the square PNG within WhatsApp's thumbnail size budget.
  return sharp(rendered.pixels, { raw: { width, height, channels: 4 } })
    .removeAlpha()
    .png({ palette: true, colours: 256, dither: 0.25, effort: 2 })
    .toBuffer();
}
