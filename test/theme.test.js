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

/* no amber hue survives: the sweep that killed the gold has to hold for new
   work too, so any hex or rgba whose hue sits between 15 and 80 degrees fails */
{
  const hex = /#([0-9a-fA-F]{6})\b/g;
  const rgb = /rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/g;
  const isWarm = (r, g, b) => {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max === min) return false;
    const l = (max + min) / 510;
    const d = max - min;
    const sat = l > 0.5 ? d / (510 - max - min) : d / (max + min);
    let h;
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
    return h >= 15 && h <= 80 && sat > 0.06 && l > 0.02;
  };
  const warm = [];
  for (const [name, text] of Object.entries(css)) {
    let m;
    while ((m = hex.exec(text))) {
      const v = m[1];
      if (isWarm(parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16))) warm.push(name + ' ' + m[0]);
    }
    while ((m = rgb.exec(text))) {
      if (isWarm(+m[1], +m[2], +m[3])) warm.push(name + ' ' + m[0]);
    }
  }
  check('no amber or gold hue survives in any stylesheet', warm.length === 0, warm.slice(0, 4).join(', '));
}

/* the player transport row needs its own surface, not the frame gradient */
check('the player transport row carries its own bed',
  /body\.nocturne \.player \.pl-bottom\{[\s\S]{0,200}padding-top:34px[\s\S]{0,200}linear-gradient\(to top,rgba\(20,22,26,\.95\)/.test(noct));

/* the floating bar has to sit above the sheet (40) and the player (60): its
   backdrop-filter makes a stacking context, so the window controls' own
   z-index only counts if the bar itself is positioned and layered */
check('the floating bar is positioned and above the sheet and the player',
  /body\.nocturne \.topbar\{position:relative;z-index:2147482000\}/.test(noct));
check('the transport row cannot be squeezed below its controls',
  /\.pl-bottom\{[\s\S]{0,200}min-height:calc\(34px \+ 56px\)/.test(noct) &&
  /\.pl-controls\{[\s\S]{0,120}min-height:54px/.test(noct));

/* the row's frame has to stay taller than what it holds, or it scrolls itself:
   54px of frame around a 46px content row leaves 4px of air at every size */
check('the transport row keeps room around its content',
  /\.pl-controls\{[\s\S]{0,140}min-height:54px[\s\S]{0,80}overflow:visible/.test(noct));

/* the shelf's "See all" is a text link; the button audit walks .ctl, so it
   must not carry that class, and its look is drawn by .shelf-link instead */
const views = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'views.js'), 'utf8');
check('the shelf See all is a link, not a control',
  !/class="ctl quiet"/.test(views) && /class="shelf-link" data-goto=/.test(views));
check('the shelf link keeps the look it had as a quiet control',
  /\.shelf-link\{[\s\S]{0,600}letter-spacing:\.22em/.test(noct) &&
  /\.shelf-link\{[\s\S]{0,600}border:1px solid transparent/.test(noct) &&
  /\.shelf-link\{[\s\S]{0,600}border-radius:2px/.test(noct));

/* the floating bar overlays the top of the window, so the pinned surfaces have
   to start below it, and the player's own copy has to be light on video */
check('the sheet clears the floating bar', /body\.nocturne \.detail\{padding-top:82px\}/.test(noct));
check('the player top row clears the floating bar', /body\.nocturne \.player \.pl-top\{top:82px\}/.test(noct));
check('the pages clear the floating bar', /body\.nocturne \.view\{padding-top:10px\}/.test(noct));
check('the player draws its copy in light ink',
  /body\.nocturne \.player \.pl-title b\{color:#E9EEF5\}/.test(noct) &&
  /body\.nocturne \.player \.pl-time\{color:rgba\(233,238,245,\.86\)\}/.test(noct));

/* the sheet's last row keeps air under it, so its next arrow can be reached */
check('the sheet last row keeps room under it',
  /body\.nocturne #detail \.more-row\{margin-bottom:120px\}/.test(noct));

/* the three controls that were drawing their own chrome wear the sheet's */
const btns = css['buttons-nocturne.css'] || '';
check('the player aspect pill wears the sheet surface',
  /#pl-ar,[\s\S]{0,120}\.viewer \.vtop \.expand,[\s\S]{0,120}\.viewer \.vctl \.vicons button\{/.test(btns) &&
  /#pl-ar,[\s\S]{0,600}border-radius:10px !important/.test(btns));
check('the live viewer icons draw their glyphs in the sheet ink',
  /#pl-ar svg,[\s\S]{0,160}\.viewer \.vctl \.vicons button svg\{[\s\S]{0,120}var\(--btn-ink\)/.test(btns));

/* fonts: nothing new is fetched */
check('no new font family is introduced', !/font-family:[^;{}]*Space Grotesk/i.test(all));
check('no webfont is imported by the theme', !/@import\s+url/.test(noct));

for (const c of checks) if (!c.pass) console.log('FAIL  ' + c.name + (c.detail ? '  [' + c.detail + ']' : ''));
const bad = checks.filter(c => !c.pass).length;
console.log(`${checks.length - bad}/${checks.length} checks passed`);
process.exit(bad ? 1 : 0);
