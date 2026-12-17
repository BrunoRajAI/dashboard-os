// Build step (Vercel runs `npm run build`): one source of truth for the shared report core.
// 1. public/rcore.js is generated from api/_rcore.js (the only file to edit). If a committed copy exists and differs,
//    the build fails instead of silently overwriting it, so a stale browser copy can never ship.
// 2. The loader (public/evreport.js), the gzipped module (public/a/evrm1-3.bin) and its source (src/evreport-main.js,
//    when present) must name the same MAPPING_VERSION as the core, or the build fails.
'use strict';
const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '..');
const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const ex = (p) => fs.existsSync(path.join(root, p));
const fail = (m) => { console.error('build: ' + m); process.exit(1); };
const core = rd('api/_rcore.js');
const ver = (core.match(/const MAPPING_VERSION = '([^']+)'/) || [])[1]; if (!ver) fail('MAPPING_VERSION not found in api/_rcore.js');
if (ex('public/rcore.js') && rd('public/rcore.js') !== core) fail('public/rcore.js differs from api/_rcore.js. Edit only api/_rcore.js and delete the committed copy; the build generates it.');
fs.writeFileSync(path.join(root, 'public/rcore.js'), core);
if (rd('public/rcore.js') !== core) fail('could not write public/rcore.js');
const need = (file, re) => { if (!ex(file)) return file === 'src/evreport-main.js' ? null : fail(file + ' is missing'); const m = rd(file).match(re); if (!m) fail('no version in ' + file); if (m[1] !== ver) fail(file + ' expects core ' + m[1] + ' but api/_rcore.js is ' + ver); return m[1]; };
need('public/evreport.js', /var VERSION = '([^']+)'/);
const zlib = require('zlib');
const parts = ['public/a/evrm1.bin', 'public/a/evrm2.bin', 'public/a/evrm3.bin', 'public/a/evrm4.bin']; parts.forEach((f) => { if (!ex(f)) fail(f + ' is missing'); });
let mod = ''; try { mod = zlib.gunzipSync(Buffer.concat(parts.map((f) => fs.readFileSync(path.join(root, f))))).toString('utf8'); } catch (e) { fail('public/a/evrm1-3.bin do not form a valid gzip file: ' + e.message); }
const mv = (mod.match(/NEED_CORE\s*=\s*["']([^"']+)["']/) || [])[1]; if (mv !== ver) fail('public/a/evrm*.bin expects core ' + mv + ' but api/_rcore.js is ' + ver);
const lv = (rd('public/evreport.js').match(/var PARTS = \[([^\]]+)\]/) || [])[1] || ''; if (parts.some((f) => !lv.includes(f.replace('public', '')))) fail('public/evreport.js does not load ' + parts.join(', '));
need('src/evreport-main.js', /const NEED_CORE = '([^']+)'/);
// shortcut: large browser files ship gzipped as public/a/<name>.gz (upload size limit); the build unpacks each to public/<name>.js.
fs.readdirSync(path.join(root, 'public/a')).filter((f) => /^[a-z0-9_-]+\.gz$/i.test(f)).forEach((f) => { try { fs.writeFileSync(path.join(root, 'public', f.replace(/\.gz$/, '.js')), zlib.gunzipSync(fs.readFileSync(path.join(root, 'public/a', f)))); } catch (e) { fail('public/a/' + f + ' is not valid gzip: ' + e.message); } });
const html = rd('public/index.html'); const a = html.indexOf('/rcore.js'), b = html.indexOf('/evreport.js'); if (a < 0 || b < 0 || a > b) fail('index.html must load /rcore.js before /evreport.js');
console.log('build: public/rcore.js generated from api/_rcore.js (' + ver + '); loader, module and core versions match.');
