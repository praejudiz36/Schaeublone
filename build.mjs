// Baut die eigenständige Datei schaeublone.html aus src/, vendor/ und fonts/.
// Aufruf: node build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

const fonts = {
  stardos: { name: 'Stardos Stencil', file: 'fonts/StardosStencilBold.ttf' },
  allerta: { name: 'Allerta Stencil', file: 'fonts/AllertaStencil.ttf' },
  saira: { name: 'Saira Stencil One', file: 'fonts/SairaStencilOne.ttf' },
};
const fontJs = 'var FONT_DATA = {\n' + Object.entries(fonts).map(([key, f]) =>
  `  ${key}: { name: ${JSON.stringify(f.name)}, data: "${readFileSync(join(root, f.file)).toString('base64')}" }`
).join(',\n') + '\n};';

// Inhalte dürfen kein "</script" enthalten, sonst endet der Script-Block vorzeitig.
const safe = (s) => s.replace(/<\/script/gi, '<\\/script');

const escHtml = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const license = read('LICENSE');
const ofl = ['AllertaStencil', 'StardosStencil', 'SairaStencilOne'].map((n) => read(`fonts/OFL-${n}.txt`));
const marker = 'This Font Software is licensed under the SIL Open Font License';
const oflBody = ofl[0].slice(ofl[0].indexOf(marker));
for (const t of ofl) if (t.slice(t.indexOf(marker)).trim() !== oflBody.trim()) throw new Error('OFL-Texte weichen voneinander ab');
const thirdParty = [
  '=== opentype.js (MIT-Lizenz) ===', '', read('vendor/opentype.LICENSE').trim(), '', '',
  '=== Schriften (SIL Open Font License 1.1) ===', '',
  ...ofl.map((t) => t.slice(0, t.indexOf(marker)).trim()), '', oflBody.trim(),
].join('\n');
if (license.includes('--')) throw new Error('LICENSE darf kein "--" enthalten (HTML-Kommentar)');

let html = read('src/index.html');
const parts = {
  'license-comment': license.trim() + '\n\nDie Lizenztexte der Fremdkomponenten (MIT, SIL OFL 1.1) stehen am Ende der Seite.',
  'license-html': escHtml(license.trim()),
  'thirdparty-html': escHtml(thirdParty),
  'style.css': read('src/style.css'),
  'vendor/opentype.min.js': safe(read('vendor/opentype.min.js').replace(/\/\/# sourceMappingURL=.*$/gm, '')),
  'tracer.js': safe(read('src/tracer.js')),
  'fonts': fontJs,
  'app.js': safe(read('src/app.js')),
};
for (const [name, content] of Object.entries(parts)) {
  const marker = `/*INLINE:${name}*/`;
  if (!html.includes(marker)) throw new Error('Marker fehlt: ' + marker);
  html = html.split(marker).join(content);
}
// Sicherheitsnetz: keine externen URLs zum Laden
const ext = html.match(/(?:src|href)\s*=\s*["']https?:/gi);
if (ext) throw new Error('Externe Referenz gefunden: ' + ext.join(', '));

writeFileSync(join(root, 'schaeublone.html'), html);
console.log('schaeublone.html geschrieben (' + Math.round(html.length / 1024) + ' KB)');
