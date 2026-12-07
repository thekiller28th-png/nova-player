'use strict';
/* The billboard, after the arch came out.

   Run with:  node test/hero-billboard.test.js

   What it pins down, because this is the one screen he judges the build on:
   the hero is a flex column with the copy and the facts rail in normal flow, so
   the rail cannot land on the synopsis at any width; the arch and its clip-path
   are gone; and the copy is visible without an animation, because the entrance
   fade that used to live in hero-arch-motion.css started the copy at opacity 0
   and any capture before it ran showed an empty hero.

   A source invariant: all three failure modes are CSS cascade and markup facts
   that no unit of the app's own logic would notice. */

const fs = require('fs');
const path = require('path');

const checks = [];
let failures = 0;
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'renderer/css/hero-nocturne.css'), 'utf8');
const index = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
const views = fs.readFileSync(path.join(root, 'renderer/js/views.js'), 'utf8');
const all = fs.readdirSync(path.join(root, 'renderer/css'))
  .filter(f => f.endsWith('.css'))
  .map(f => fs.readFileSync(path.join(root, 'renderer/css', f), 'utf8'))
  .join('\n');

check('the drop-in sheet is linked and the arch sheets are gone',
  /hero-nocturne\.css/.test(index) && !/hero-arch/.test(index));
check('the arch sheets are deleted from the tree',
  !fs.existsSync(path.join(root, 'renderer/css/hero-arch.css')) &&
  !fs.existsSync(path.join(root, 'renderer/css/hero-arch-motion.css')));
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
check('no clip-path or arch left in the hero sheet', !/clip-path/.test(bare) && !/\.arch\b/.test(bare));

const hero = /\.hero\{([^}]*)\}/.exec(css);
check('the hero is a flex column that ends at its content',
  !!hero && /display:flex/.test(hero[1]) && /flex-direction:column/.test(hero[1]) && /justify-content:flex-end/.test(hero[1]) && /height:auto/.test(hero[1]));
check('the rail is in normal flow, not absolutely positioned',
  /\.hero \.rail\{[^}]*position:relative/.test(css) && !/\.hero \.rail\{[^}]*position:absolute/.test(css));
check('the rail is scoped, so the shelves keep their own .rail',
  !/^\.rail\{/m.test(css) && /\.hero \.rail\{/.test(css));

/* the copy must not need an animation to become visible */
check('nothing gates the hero copy behind an entrance animation',
  !/\.hero[^{]*\.hero-body[^{]*\{[^}]*animation/.test(all) && !/\.hero[^{]*\.hero-body>\*[^{]*\{[^}]*animation/.test(all));
check('the copy has no opacity:0 start state', !/\.hero (h1|\.syn|\.meta|\.eyebrow)[^{]*\{[^}]*opacity:\s*0/.test(all));

/* the rail's facts, in the markup */
check('views.js appends the rail after the copy', /body\.after\(rail\)/.test(views));
check('the rail never ships an empty label',
  /if \(director\) facts\.push/.test(views) && /if \(durTxt\) facts\.push/.test(views) && !/facts\.push\([^)]*\|\| *'[^']/.test(views));
check('the director comes from the detail payload', /info && info\.director/.test(views));
check('the rail draws from the row before the detail call answers', /\(info && info\.duration\) \|\| item\.duration/.test(views));

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
