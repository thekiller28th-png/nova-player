/* NOCTURNE theme contract.
   The palette is one scheme (platinum silver on charcoal) and it lives in
   theme.css tokens plus nocturne.css rules. These checks fail if a warm gold
   literal creeps back into a stylesheet, if the contrast ladder is loosened,
   or if a second font gets pulled in. */
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'renderer', 'css');
const css = {};
for (const f of fs.readdirSync(dir)) if (f.endsWith('.css')) css[f] = fs.readFileSync(path.join(dir, f), 'utf8');
const theme = css['theme.css'] || '';
const noct = css['nocturne.css'] || '';
const all = Object.values(css).join('\n');

const checks = [];
const check = (name, pass, detail) => checks.push({ name, pass, detail });

/* tokens */
check('the ground is the scheme-1 charcoal', /--bg:#14161A/i.test(theme));
check('the ink is the scheme-1 platinum', /--text:#E9EEF5/i.test(theme));
check('the contrast ladder keeps .86 / .74', /--g2:rgba\(233,238,245,\.86\)/.test(theme) && /--g3:rgba\(233,238,245,\.74\)/.test(theme));
check('the poster is 150x225', /--poster-w:150px/.test(theme) && /--poster-h:225px/.test(theme));

/* no gold literals left anywhere in the sheets (the warm hues this app shipped
   with, and the red used for close buttons is not one of them) */
const golds = ['210,166,43', '255,232,186', '255,226,170', '233,206,126', '226,162,90',
  '247,215,156', '194,150,31', '199,154,46', 'D2A62B', 'E2A25A', 'C2961F', 'F0B776',
  'F9CB90', 'C68943', 'B47A39', 'FFD8A4', 'CD9154'];
const found = golds.filter(g => all.includes(g));
check('no warm gold literals remain in any stylesheet', found.length === 0, found.join(', '));

/* the glass utility is declared once, so its blur cannot drift */
check('the .glass utility is declared exactly once',
  (all.match(/^\.glass\{/gm) || []).length === 1);
check('the floating bar is a glass surface', /\.topbar\s*\{[\s\S]{0,300}backdrop-filter/.test(noct) || /\.glass/.test(noct));
check('a browser without backdrop-filter still gets an opaque bar',
  /@supports not \(backdrop-filter/.test(noct));

/* the viewer bottom block needs its scrim for the caption to clear contrast */
check('the viewer bottom block carries the scrim',
  /viewer \.vbottom[\s\S]{0,600}linear-gradient\(to top/.test(noct));

/* fonts: nothing new is fetched */
check('no new font family is introduced', !/font-family:[^;{}]*Space Grotesk/i.test(all));
check('no webfont is imported by the theme', !/@import\s+url/.test(noct));

for (const c of checks) if (!c.pass) console.log('FAIL  ' + c.name + (c.detail ? '  [' + c.detail + ']' : ''));
const bad = checks.filter(c => !c.pass).length;
console.log(`${checks.length - bad}/${checks.length} checks passed`);
process.exit(bad ? 1 : 0);
