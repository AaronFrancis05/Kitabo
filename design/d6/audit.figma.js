// D6 screen audit. Paste into use_figma: set PAGES, run, expect every count to be 0. It returns one result per page.
// It only reads. It audits the frames inside the page's sections ("Home / P Busy" and so on).
// It also returns `figures`: save it as figures.json, then run check-figures.mjs, which compares every
// figure with the two strings.json files. A figure's key is the part of its layer name after " · "
// ("Stat group · home", "Line · home.waiting.line", "Transaction row · t48", "Proof viewer · t43", "Question card · t42",
// "Choices · t45.change", "Report line · reports.cost.0", "Connect-code card · waiting", "Block · tax.answer"). For the last six, the live text is every
// visible text in order. "Bar · sales.November" is compared by its height, not by text. ONLY audits one frame (break test).
const ONLY = null;
// 10 Core, 11 Account, 12 Reports, 13 Manage, 14 Lender, 15 Admin, 16 Landing, 17 Prototypes. With ONLY, list just that frame's page.
const PAGES = ['78:42', '103:42', '105:42', '123:42', '125:42', '125:741', '138:42', '172:42'];

const TAPPABLE = ['Button', 'Icon button', 'Category chip', 'Account chip', 'List row', 'Transaction row', 'Google button'];
const STAFF_SENT = ['t48']; // the only waiting item the sample staff member sent; the owner answers the rest (Q64)
const LARGE = /Large text/; // text at 200%: sizes are doubled by hand, so no text style; an amount may break after UGX, never be cut (DESIGN.md)
const EXEMPT = ['Google button', 'Continue with Google']; // V131: keeps Google's own raw values
let faults = [];
const add = (kind, frame, node, note) => faults.push([kind, frame.name, node.id, node.name, note || '']);
const setName = async (i) => {
  const m = await i.getMainComponentAsync();
  return !m ? null : m.parent && m.parent.type === 'COMPONENT_SET' ? m.parent.name : m.name;
};
const box = (n) => n.absoluteBoundingBox;
const covers = (a, b) => a.x <= b.x + 0.5 && a.y <= b.y + 0.5 && a.x + a.width >= b.x + b.width - 0.5 && a.y + a.height >= b.y + b.height - 0.5;
const solid = (n) => ('fills' in n && Array.isArray(n.fills) ? n.fills.find((f) => f.visible !== false && f.type === 'SOLID') : null);
const lum = (c) => {
  const f = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
// The paint behind a text: an earlier sibling that covers it (Row surface), or an ancestor's own fill.
const behind = (t, top) => {
  let n = t;
  while (n !== top) {
    const p = n.parent;
    const at = p.children.indexOf(n);
    for (let k = at - 1; k >= 0; k--) {
      const s = p.children[k];
      if (s.visible && box(s) && solid(s) && covers(box(s), box(t))) return solid(s).color;
    }
    if (solid(p)) return solid(p).color;
    n = p;
  }
  return null;
};

const audit = async (page) => {
faults = [];
const frames = ONLY ? [await figma.getNodeByIdAsync(ONLY)] : page.children.filter((n) => n.type === 'SECTION').flatMap((s) => s.children.filter((n) => n.type === 'FRAME'));
const figures = {}, money = new Set();
const print = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h.toString(36); };
let nodes = 0, texts = 0, lowest = 99;
const addresses = [];

for (const frame of frames) {
  const sheet = frame.children.find((n) => ['Sheet', 'Dialog', 'Menu'].includes(n.name)); // what floats over the screen
  const all = [frame];
  const walk = (n, exempt, under) => {
    for (const c of n.children || []) {
      if (!c.visible || c.opacity === 0) continue; // at opacity 0 only under page 17's moving amount
      if (n === frame && c.name === 'Sheet' && box(c).y >= box(frame).y + frame.height) continue; // page 17: waits below the screen
      const u = under || (sheet && c !== sheet && n === frame);
      all.push(c);
      const ex = exempt || EXEMPT.includes(c.name);
      meta.set(c, { exempt: ex, under: u });
      walk(c, ex, u);
    }
  };
  const meta = new Map([[frame, {}]]);
  walk(frame, false, false);
  nodes += all.length;
  const shown = [];

  for (const n of all) {
    const m = meta.get(n);
    if (n.placeholder) add('placeholder', frame, n);
    if (n.type === 'FRAME' && n.detachedInfo) add('detached', frame, n);
    if (!m.exempt) {
      const bv = n.boundVariables || {};
      for (const key of ['fills', 'strokes']) {
        if (!(key in n) || !Array.isArray(n[key])) continue;
        n[key].forEach((p) => {
          if (p.visible !== false && !(p.boundVariables && p.boundVariables.color)) add('unbound ' + key, frame, n, p.type);
        });
      }
      if (n.layoutMode && n.layoutMode !== 'NONE') {
        for (const key of ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'itemSpacing']) {
          if (key === 'itemSpacing' && (n.primaryAxisAlignItems === 'SPACE_BETWEEN' || n.children.length < 2)) continue;
          if (n[key] && !bv[key]) add('unbound space', frame, n, key + ' ' + n[key]);
        }
      }
      for (const key of ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius']) {
        if (n[key] && !bv[key]) add('unbound radius', frame, n, key + ' ' + n[key]);
      }
    }
    if (n.type === 'INSTANCE') {
      const nm = await setName(n);
      if (!nm) add('detached', frame, n, 'no main component');
      if (TAPPABLE.includes(nm) && (n.width < 44 || n.height < 44)) add('target', frame, n, n.width + 'x' + n.height);
    }
    if (/^Place: /.test(n.name) && (n.width < 44 || n.height < 44)) add('target', frame, n, n.width + 'x' + n.height);

    // Consent is never ticked in advance (domain.md §11, ADR-0023).
    if (frame.name !== 'Web / Set up your shop, filled in' && n.type === 'INSTANCE' && n.variantProperties && n.variantProperties.Checked === 'Yes' && n.findOne((x) => x.type === 'TEXT' && /^I agree/.test(x.characters))) add('consent ticked', frame, n);

    if (n.type !== 'TEXT') continue;
    texts++;
    const s = n.characters;
    if (/https?:\/\//.test(s)) addresses.push(frame.name + ': ' + s); // a share link is shown once, on "Link ready" only
    if (!m.exempt && !LARGE.test(frame.name) && (n.textStyleId === '' || typeof n.textStyleId !== 'string')) add('unstyled', frame, n, s);
    if (/lorem|last week|^Title$|^Label$|TODO/i.test(s)) add('leftover', frame, n, s);
    if (/(^|\D)(\+?256|0)7\d{8}(\D|$)/.test(s)) add('phone', frame, n, s);
    if (/%/.test(s) && /sure|confiden|certain/i.test(s)) add('percent confidence', frame, n, s);
    if (m.under) continue; // behind the scrim: seen in the frame without the sheet
    if (/^Proof.* \/ List$/.test(frame.name) && !/^Nav$/.test(n.parent.parent.name) && box(n).y + n.height > box(frame).y + frame.height - 64) continue; // page 17: one screen of a longer list, which runs on behind the 64 px Nav
    // Clipping. A row that scrolls sideways may cut a label; money may never be cut.
    const b = box(n);
    const money = /UGX/.test(s);
    if (money && n.textTruncation === 'ENDING' && n.textAutoResize === 'NONE') add('money can be cut', frame, n, s);
    for (let p = n.parent; ; p = p.parent) {
      // A Sheet's panel stops at 796 px and scrolls (its description says so), so words below may be cut; money may not.
      const scrolls = ('overflowDirection' in p && p.overflowDirection !== 'NONE') || (p.name === 'Panel' && p.parent.name === 'Sheet');
      if (p.clipsContent && !covers(box(p), b)) {
        if (!scrolls || money) add('clipped', frame, n, s);
        break;
      }
      if (p === frame) break;
    }
    const inScroller = (() => { for (let p = n.parent; p !== frame; p = p.parent) if ((('overflowDirection' in p && p.overflowDirection !== 'NONE') || (p.name === 'Panel' && p.parent.name === 'Sheet')) && !covers(box(p), b)) return true; return false; })();
    if (!inScroller) shown.push([n, b]);
    const fg = solid(n), bg = behind(n, frame) || (solid(frame) && solid(frame).color);
    if (fg && bg) {
      const r = ratio(fg.color, bg);
      lowest = Math.min(lowest, r);
      if (r < 4.5) add('contrast', frame, n, r.toFixed(2) + ' ' + s);
    }
  }
  for (let i = 0; i < shown.length; i++) {
    for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i][1], b = shown[j][1];
      const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (w > 1 && h > 1) add('overlap', frame, shown[i][0], shown[i][0].characters + ' × ' + shown[j][0].characters);
    }
  }
  const words = all.filter((n) => n.type === 'TEXT').map((n) => n.characters);
  if (words.some((w) => /\btax\b/i.test(w) && !/^Estimate, not tax advice$/.test(w)) && words.some((w) => /UGX/.test(w)) && !words.includes('Estimate, not tax advice')) add('tax label', frame, frame);
  if (/Staff/.test(frame.name) && all.some((n) => n.type === 'TEXT' && !meta.get(n).under && /^(Team|Billing)$/.test(n.characters))) add('staff sees team or billing', frame, frame);
  if (/Staff/.test(frame.name) && words.some((w) => /you earned|profit|went out than came in/i.test(w))) add('staff sees profit', frame, frame);

  // A staff member is asked only about what they sent. On anything else the row says "Waiting for the owner" (Q64).
  if (/Staff/.test(frame.name)) for (const r of all.filter((n) => /^Transaction row · /.test(n.name) && !STAFF_SENT.includes(n.name.split(' · ')[1]))) if (r.findOne((x) => x.type === 'TEXT' && x.characters === 'Needs your help')) add('staff badge', frame, r);
  // Staff and accountants see their own settings, never the shop's (domain.md §2). An accountant can't connect WhatsApp (ADR-0023 §4).
  if (/^Settings \/ . (Staff|Accountant)/.test(frame.name)) for (const w of words) if (/Delete my data|Download|Wallets|agreed|opens your files/.test(w) || (/Accountant/.test(frame.name) && /WhatsApp/.test(w))) add('not their setting', frame, frame, w);

  // Manage names no price, trial length or grace length (Q12, Q18).
  if (/^(Team|Settings|Billing) /.test(frame.name)) for (const w of words) if (/UGX|USD|\d+[- ]days? (free|trial)|(free|trial|grace)[^.]{0,20}\d+ (days|weeks|months)/i.test(w)) add('price or trial length', frame, frame, w);
  // Page 17: templates state facts. No price, trial length or word that asks to renew (V144, Q12, Q18).
  if (/^Payment /.test(frame.name)) for (const w of words) if (/UGX|USD|renew|upgrade|discount|\d+[- ](days?|weeks?|months?)\b/i.test(w)) add('payment promise', frame, frame, w);
  if (/^(Connect|Statement|Question|Monday|Payment) \//.test(frame.name)) for (const w of words) if (/[\w.+-]{2,}@/.test(w)) add('email', frame, frame, w);
  // The lender is outside the app, and a dead link never says why (SEC-37).
  if (/^Shared loan pack/.test(frame.name)) for (const i of all.filter((n) => n.type === 'INSTANCE')) if (['Nav', 'App bar'].includes(await setName(i))) add('lender sees app navigation', frame, i);
  if (/No longer active/.test(frame.name)) for (const w of words) if (/expire|stopp|revok|wrong|unknown|ended|Sample/i.test(w)) add('dead link says why', frame, frame, w);
  // Admin sees masked emails only.
  if (/^Admin /.test(frame.name)) for (const w of words) if (/[\w.+-]{2,}@/.test(w)) add('email', frame, frame, w);
  // Landing: a headline is two lines at most, no price or trial length, no invented proof, and no dark area (user, s115). The button is the one deep colour.
  if (/^Landing/.test(frame.name)) {
    for (const n of all) if (n.type === 'TEXT' && /^Heading \d$/.test(n.name) && n.lineHeight.unit === 'PIXELS' && n.height / n.lineHeight.value > 2.1) add('headline over 2 lines', frame, n, n.characters);
    for (const n of all) if (['FRAME', 'INSTANCE', 'RECTANGLE', 'ELLIPSE'].includes(n.type) && n.name !== 'Button' && n.width > 8 && n.height > 8 && solid(n) && lum(solid(n).color) < 0.18) add('dark area', frame, n, lum(solid(n).color).toFixed(2));
    for (const w of words) if (/USD|\/ ?month|per month|(free|trial)[^.]{0,20}\d+ (days|weeks|months)|\d+[- ]days? (free|trial)|trusted by|\b(our|happy|\d[\d,]*\+?|thousands of|hundreds of) customers|testimonial|approved by|records save you/i.test(w)) add('landing promise', frame, frame, w);
  }
  // A long value beside a label can squeeze the label to nothing.
  for (const n of all) if (n.type === 'TEXT' && n.width < 24 && n.characters.length > 6) add('crushed', frame, n, n.characters);

  // Figures: [node id, key, wide, fingerprint of the live text]. Hidden texts are skipped.
  for (const k of all.filter((n) => ['INSTANCE', 'TEXT', 'FRAME'].includes(n.type) && /^(Stat group|Line|Transaction row|Proof viewer|Question card|Choices|Report line|Bar|Connect-code card|Block) · /.test(n.name))) {
    const key = k.name.split(' · ')[1];
    if (key.startsWith('stress')) continue;
    const seen = (t) => { for (let p = t; p !== k.parent; p = p.parent) if (!p.visible) return false; return true; };
    const ts = k.type === 'TEXT' ? [k] : k.findAll((x) => x.type === 'TEXT' && seen(x));
    const of = (root, name) => { const t = root.findAll((x) => x.type === 'TEXT' && x.name === name && seen(x) && x.parent.name !== 'Charge money')[0]; return t ? t.characters : ''; };
    const wide = k.width > 900 ? 1 : 0;
    let live;
    if (k.name.startsWith('Bar')) { (figures[frame.name] = figures[frame.name] || []).push([k.id, 'bar:' + key, 0, Math.round(k.height * 100) / 100]); continue; }
    if (k.type === 'TEXT') live = k.characters;
    else if (/^(Proof|Question|Choices|Report|Connect|Block)/.test(k.name)) live = ts.map((t) => t.characters).join('~');
    else if (k.name.startsWith('Line')) live = of(k, 'Title') || of(k, 'Error') || of(k, 'Label'); // a list row, a field with its error, a checkbox
    else if (k.name.startsWith('Stat')) live = ['You earned', 'Money in', 'Money out'].map((t) => { const r = k.findOne((x) => x.name === t && x.type === 'INSTANCE'); return [of(r, 'Label'), of(r, 'Amount'), (of(r, 'Figure') + ' ' + of(r, 'Words')).trim()].join('~'); }).join('/');
    else { const c = ts.find((x) => x.parent.name === 'Charge money'); live = [of(k, 'Who'), wide ? [of(k, 'Date'), of(k, 'Category'), of(k, 'Account')].join('|') : of(k, 'Details'), of(k, 'Amount'), c ? c.characters : ''].join('~'); }
    (figures[frame.name] = figures[frame.name] || []).push([k.id, ({ 'Proof viewer': 'proof:', 'Question card': 'question:', Choices: 'choices:', 'Report line': 'report:', 'Connect-code card': 'connect:', Block: 'block:' }[k.name.split(' · ')[0]] || '') + key, wide, print(live.replace(/UGX\n/g, "UGX\u00A0"))]);
  }
  for (const w of words) for (const m of w.match(/[+-]?UGX\u00A0[\d,]+/g) || []) money.add(m.replace(/,$/, ''));
  for (const w of words) if (/UGX [\d]/.test(w)) add('plain space after UGX', frame, frame, w);
}

const byKind = {};
for (const f of faults) byKind[f[0]] = (byKind[f[0]] || 0) + 1;
return { page: page.name, frames: frames.length, nodes, texts, lowest: +lowest.toFixed(2), addresses, faults: faults.length, byKind, first: faults.slice(0, 25), figures: { frames: figures, money: [...money].sort() } };
};

const results = [];
for (const id of PAGES) {
  const page = await figma.getNodeByIdAsync(id);
  await page.loadAsync();
  results.push(await audit(page));
}
return results;
