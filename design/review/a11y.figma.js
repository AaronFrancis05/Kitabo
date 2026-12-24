// D-review measurements. Paste into use_figma, set MODE and PAGES. It covers what design/d6/audit.figma.js doesn't:
// contrast of what isn't text, every tappable part, focus versions, reading order, headings, names, colour alone, text size, reflow.
// 'screens' and 'library' only read. 'reflow' and 'break' draw temporary copies named "TEMP a11y" and always delete them.
// Faults that repeat are grouped: [kind, part, detail, how many, first frame, first node id].
const MODE = 'screens'; // screens | library | reflow | break
const PAGES = ['78:42']; // 'screens' takes several, the other modes one: 78:42 103:42 105:42 123:42 125:42 125:741 138:42 172:42
const REFLOW = [['78:42', '78:44', 320, 1], ['78:42', '80:1236', 320, 1], ['105:42', '112:1446', 320, 1], ['123:42', '124:556', 320, 1], ['78:42', '78:44', 390, 2]]; // page, frame, width, text scale

const CONTROLS = ['Button', 'Icon button', 'Text field', 'Checkbox', 'Radio', 'Code field', 'Segment', 'Category chip', 'Account chip', 'Google button', 'Transaction row', 'List row'];
const NEEDS_EDGE = ['Text field', 'Checkbox', 'Radio', 'Code field']; // nothing but the edge shows where these are
const LINKS = /^(Forgot (your )?password\??|Terms|Privacy|Privacy notice|Sign in|Create an account|See the proof|See these payments|Technical details|See all.*|Send it again|Back to.*)$/i;
const group = new Map(), notes = new Map();
const put = (map, kind, part, detail, frame, n) => { const k = [kind, part, detail].join('|'); const v = map.get(k) || [kind, part, detail, 0, frame.name, n.id]; v[3]++; map.set(k, v); };
const mains = new Map();
const setOf = async (i) => { const m = await i.getMainComponentAsync(); if (!m) return '?'; if (!mains.has(m.id)) mains.set(m.id, m.parent && m.parent.type === 'COMPONENT_SET' ? m.parent.name : m.name); return mains.get(m.id); };
const box = (n) => n.absoluteBoundingBox;
const covers = (a, b) => a.x <= b.x + 0.5 && a.y <= b.y + 0.5 && a.x + a.width >= b.x + b.width - 0.5 && a.y + a.height >= b.y + b.height - 0.5;
const paint = (list) => (Array.isArray(list) ? list.find((f) => f.visible !== false && f.type === 'SOLID') : null) || null;
const lum = (c) => { const f = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (p, under) => { const o = p.opacity === undefined ? 1 : p.opacity; return o >= 1 ? p.color : { r: p.color.r * o + under.r * (1 - o), g: p.color.g * o + under.g * (1 - o), b: p.color.b * o + under.b * (1 - o) }; };
const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
const ground = (t, top) => {
  for (let n = t; n !== top; n = n.parent) {
    const p = n.parent, at = p.children.findIndex((c) => c.id === n.id);
    for (let k = at - 1; k >= 0; k--) { const s = p.children[k]; if (s.visible && box(s) && paint(s.fills) && covers(box(s), box(t))) return paint(s.fills).color; }
    if (paint(p.fills)) return paint(p.fills).color;
    if (p.id === top.id) break; // two reads of one layer are not always ===
  }
  return paint(top.fills) ? paint(top.fills).color : { r: 1, g: 1, b: 1 };
};
const texts = (n) => { const out = []; const w = (x) => { if (!x.visible || x.opacity === 0) return; if (x.type === 'TEXT') out.push(x); (x.children || []).forEach(w); }; w(n); return out; };
const styleNames = new Map();
const styleOf = async (t) => { const id = typeof t.textStyleId === 'string' ? t.textStyleId : ''; if (!id) return ''; if (!styleNames.has(id)) { const s = await figma.getStyleByIdAsync(id); styleNames.set(id, s ? s.name : ''); } return styleNames.get(id); };
// The best contrast between a control's own edge or fill and what is behind it.
const edge = (inst, set, top) => {
  const own = (n) => paint(n.strokes) || (paint(n.fills) && n.type !== 'TEXT');
  const find = (n) => { if (own(n) && n.name !== 'Focus ring') return n; for (const c of n.children || []) if (c.visible && c.type !== 'TEXT' && c.name !== 'Focus ring') { const f = find(c); if (f) return f; } return null; };
  const n = set === 'Text field' ? inst.findOne((c) => c.name === 'Control') : find(inst);
  if (!n) return null;
  const g = ground(n, top), r = [n.strokes, n.fills].map(paint).filter(Boolean).map((p) => ratio(mix(p, g), g));
  return Math.max(...r);
};

const screen = async (frame, info) => {
  const taps = [], heads = [], floats = ['Sheet', 'Dialog', 'Menu'], floating = frame.children.find((c) => floats.includes(c.name));
  let title = 0, titleSize = 0, moneySize = 0, small = 99;
  const walk = async (n, ctx) => {
    const kids = (n.children || []).filter((c) => c.visible && c.opacity !== 0 && box(c));
    // 4. Layer order is the order a screen reader and the Tab key will meet things.
    if (n.type !== 'INSTANCE' || !ctx.control) for (let i = 1; i < kids.length; i++) {
      const a = kids[i - 1], b = kids[i], A = box(a), B = box(b);
      if ([a, b].some((c) => floats.includes(c.name) || ['Row surface', 'Focus ring', 'Scrim', 'Media slot'].includes(c.name) || c.layoutPositioning === 'ABSOLUTE') || (!texts(a).length || !texts(b).length)) continue;
      const above = B.y + B.height <= A.y + 1, sameRow = Math.min(A.y + A.height, B.y + B.height) - Math.max(A.y, B.y) > 4, left = B.x + B.width <= A.x + 1;
      if (above || (sameRow && left)) put(group, 'reading order', n.name, a.name + ' comes before ' + b.name, frame, b);
    }
    for (const c of kids) {
      const under = ctx.under || (floating && n === frame && c !== floating);
      const next = { ...ctx, under };
      if (c.type === 'INSTANCE') {
        const set = await setOf(c);
        if (/^Icon\//.test(set)) { // 1. icons
          const v = c.findOne((x) => x.visible && (paint(x.strokes) || paint(x.fills)));
          if (v && !under) { const p = paint(v.strokes) || paint(v.fills), g = ground(c, frame), r = ratio(mix(p, g), g), alone = !ctx.words; if (r < 3) put(alone ? group : notes, alone ? 'icon contrast' : 'icon beside words', set, r.toFixed(2) + ' ' + hex(p.color) + ' on ' + hex(g), frame, c); }
          continue;
        }
        const state = c.variantProperties || {}, off = state.State === 'Disabled' || state.State === 'Loading';
        if (NEEDS_EDGE.includes(set) && !off && !under) { const r = edge(c, set, frame); if (r === null || r < 3) put(group, 'edge contrast', set, r === null ? 'no edge' : r.toFixed(2), frame, c); }
        if (['Button', 'Segment', 'Category chip', 'Account chip'].includes(set) && !off && !under) { const r = edge(c, set, frame); if (r !== null && r < 3) put(notes, 'edge under 3, has words', set, r.toFixed(2) + ' ' + (state.Style || state.State || state.Selected || ''), frame, c); }
        const opens = set !== 'List row' || c.children.some((x) => x.name === 'Opens' && x.visible);
        if (CONTROLS.includes(set) && opens) { const hit = set === 'Text field' ? c.findOne((x) => x.name === 'Control') : c; taps.push([c, set, box(hit), under, hit]); next.control = true; }
        // 6. names and labels
        if (set === 'Icon button' && (/^(Icon button|Frame|Instance|Button)?$/i.test(c.name.trim()))) put(group, 'icon button without a name', set, c.name, frame, c);
        if (set === 'Text field') { const l = texts(c).find((t) => t.name === 'Label'); if (!l || !l.characters.trim()) put(group, 'field without a label', set, '', frame, c); }
        if (/field/.test(set) && state.State === 'Error' && !texts(c).some((t) => t.name === 'Error' && t.characters.trim())) put(group, 'error without words', set, '', frame, c);
        // 7. colour alone
        if (set === 'State badge') { if (!texts(c).length) put(group, 'badge without words', set, '', frame, c); if (!c.findOne((x) => x.type === 'INSTANCE' && x.visible)) put(notes, 'badge without an icon', set, String(state.State), frame, c); }
        if (set === 'Money' && /^(In|Out)$/.test(state.Kind) && !/^[+\-−]/.test((texts(c)[0] || { characters: '' }).characters)) put(group, 'direction by colour alone', set, (texts(c)[0] || {}).characters, frame, c);
        if (/chip$/.test(set) && state.State === 'Selected' && !c.findOne((x) => x.type === 'INSTANCE' && x.visible)) put(group, 'selected by colour alone', set, '', frame, c);
        if (/chip$/.test(set) || set === 'Segment') next.words = texts(c).length > 0;
        if (set === 'Bar' && !under) { const r = edge(c, set, frame); put(r < 3 ? group : notes, r < 3 ? 'chart bar contrast' : 'chart bar', set, state.Series + ' ' + r.toFixed(2) + ', ' + Math.round(c.width) + ' px wide', frame, c); }
        if (set === 'Gridline' && !under) { const v = c.findOne((x) => paint(x.fills) || paint(x.strokes)) || c, p = paint(v.fills) || paint(v.strokes), g = ground(c, frame); if (p) put(state.Kind === 'Axis' && ratio(p.color, g) < 3 ? group : notes, 'chart line', String(state.Kind), ratio(p.color, g).toFixed(2), frame, c); }
        if (set === 'App bar' && state.Kind === 'Child' && !under) { title++; titleSize = Math.max(titleSize, texts(c)[0] ? texts(c)[0].fontSize : 0); }
        next.words = next.words || (CONTROLS.includes(set) && set !== 'Icon button' && texts(c).length > 0) || ['State badge', 'Banner', 'Transaction row', 'List row', 'Empty state', 'Error panel', 'Connect-code card', 'Toast'].includes(set);
        await walk(c, next);
        continue;
      }
      if (/^Place: /.test(c.name)) { taps.push([c, 'Nav place', box(c), under, c]); next.control = true; next.words = true; }
      if (c.name === 'Shop menu') { taps.push([c, 'Shop menu', box(c), under, c]); next.control = true; next.words = true; }
      if (c.type === 'FRAME' && paint(c.strokes) && !under && !next.control) { const g = ground(c, frame); put(notes, 'frame edge (decoration)', hex(paint(c.strokes).color), ratio(paint(c.strokes).color, g).toFixed(2) + ' on ' + hex(g), frame, c); }
      if (c.type === 'TEXT') {
        const s = await styleOf(c), size = typeof c.fontSize === 'number' ? c.fontSize : 0;
        if (size) { small = Math.min(small, size); info.sizes[size] = (info.sizes[size] || 0) + 1; }
        if (/^(Heading|Display)/.test(s) && !under) { heads.push([size, c.characters.slice(0, 40)]); if (s === 'Heading/L' || /^Display\/XL/.test(s)) { title++; titleSize = Math.max(titleSize, size); } }
        if (/^Money\//.test(s) && !under) moneySize = Math.max(moneySize, size);
        if (LINKS.test(c.characters) && !ctx.control && !under) put(group, 'link is not a control', c.characters, Math.round(c.width) + 'x' + Math.round(c.height), frame, c);
      }
      await walk(c, next);
    }
  };
  await walk(frame, {});
  // 2. Targets and the gaps between them.
  const live = taps.filter((t) => !t[3]);
  for (const [c, set, b] of live) if (b.width < 44 || b.height < 44) put(group, 'target under 44', set, Math.round(b.width) + 'x' + Math.round(b.height), frame, c);
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const [a, sa, A] = live[i], [b, sb, B] = live[j];
    let nested = false; for (let p = b.parent; p && p.id !== frame.id; p = p.parent) if (p.id === a.id) nested = true;
    if (nested) continue;
    const gx = Math.max(A.x, B.x) - Math.min(A.x + A.width, B.x + B.width), gy = Math.max(A.y, B.y) - Math.min(A.y + A.height, B.y + B.height);
    if (gx < -1 && gy < -1) put(group, 'targets overlap', sa + ' × ' + sb, Math.round(-gx) + 'x' + Math.round(-gy), frame, b);
    else if (Math.max(gx, gy) < 8 && !(/row$/i.test(sa) && /row$/i.test(sb)) && sa !== 'Nav place' && sb !== 'Nav place') put(notes, 'gap under 8', sa + ' × ' + sb, String(Math.round(Math.max(gx, gy))), frame, b);
  }
  // 5. One title; the answer against the title.
  if (title !== 1) info.titles.push([frame.name, title, heads.slice(0, 4).map((h) => h.join(' ')).join(' | ')]);
  if (moneySize && titleSize > moneySize) info.titleOverAnswer.push([frame.name, titleSize, moneySize]);
  info.smallest[small] = (info.smallest[small] || 0) + 1;
};

const fits = (f, scale) => { // 9. what breaks when the page gets narrow or the text gets big
  const F = box(f), bad = [], seen = [];
  const w = (n) => { for (const c of n.children || []) { if (!c.visible || c.opacity === 0 || !box(c)) continue; if (c.type === 'TEXT') {
    const b = box(c); if (b.x + b.width > F.x + F.width + 1) bad.push(['past the right edge', c.characters.slice(0, 40), Math.round(b.x + b.width - F.x - F.width)]);
    for (let p = c.parent; p && p.id !== f.parent.id; p = p.parent) { const scrolls = 'overflowDirection' in p && p.overflowDirection !== 'NONE'; if (p.clipsContent && !scrolls && !covers(box(p), b)) { bad.push(['cut off', c.characters.slice(0, 40), p.name]); break; } }
    if (c.width < 24 && c.characters.length > 6) bad.push(['squeezed', c.characters.slice(0, 40), Math.round(c.width)]);
    seen.push([c, b]); } w(c); } };
  w(f);
  for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) { const a = seen[i][1], b = seen[j][1]; if (Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1) bad.push(['overlap', seen[i][0].characters.slice(0, 24) + ' × ' + seen[j][0].characters.slice(0, 24), '']); }
  return bad;
};
const temp = async (page, src) => { for (const t of src.findAllWithCriteria({ types: ['TEXT'] })) for (const s of t.getStyledTextSegments(['fontName'])) await figma.loadFontAsync(s.fontName); // appendChild throws on an unloaded font
  const c = src.clone(); c.name = 'TEMP a11y ' + src.name; page.appendChild(c); c.x = Math.max(...page.children.filter((n) => n.id !== c.id).map((n) => n.x + n.width)) + 400; c.y = 0; return c; };
const fresh = () => ({ frames: 0, sizes: {}, smallest: {}, titles: [], titleOverAnswer: [] });
const result = (info) => ({ ...info, faults: [...group.values()].sort((a, b) => b[3] - a[3]), notes: [...notes.values()].sort((a, b) => b[3] - a[3]) });

if (MODE === 'screens') {
  const out = [];
  for (const id of PAGES) { const page = await figma.getNodeByIdAsync(id); await page.loadAsync(); const info = fresh(); group.clear(); notes.clear();
    for (const f of page.children.filter((n) => n.type === 'SECTION').flatMap((s) => s.children.filter((n) => n.type === 'FRAME'))) { info.frames++; await screen(f, info); }
    out.push({ page: page.name, ...result(info) }); }
  return out;
}
if (MODE === 'library') { // 3. every control has a focus version, and its ring shows on every ground
  const grounds = { page: 'EEECEA', card: 'F7F6F4', tile: 'E4E1DD', field: 'CDC3B6', review: 'F6E4BC', match: 'DAE9DC', error: 'F6DCD4', white: 'FFFFFF' };
  const rgb = (h) => ({ r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4), 16) / 255 });
  const focus = [], without = [];
  for (const id of ['36:32', '36:33', '36:34', '36:35', '69:1100']) { const page = await figma.getNodeByIdAsync(id); await page.loadAsync();
    for (const s of page.findAllWithCriteria({ types: ['COMPONENT_SET', 'COMPONENT'] })) { if (s.type === 'COMPONENT' && s.parent.type === 'COMPONENT_SET') continue;
      const v = s.type === 'COMPONENT_SET' ? s.children.filter((c) => /State=.*[Ff]ocus|Focus=Yes/.test(c.name)) : [];
      if (!v.length) { const inner = []; for (const i of s.findAllWithCriteria({ types: ['INSTANCE'] })) { const k = await setOf(i); if ([...CONTROLS, 'Row surface'].includes(k)) inner.push(k); } without.push([s.name, [...new Set(inner)].join(', ')]); continue; }
      for (const c of v) { const ring = c.findOne((x) => x.name === 'Focus ring') || c.findOne((x) => x.name === 'Control') || c, p = paint(ring.strokes); focus.push([s.name, c.name, ring.name, ring.strokeWeight, p ? hex(p.color) : 'none', p ? Object.fromEntries(Object.entries(grounds).map(([k, h]) => [k, +ratio(p.color, rgb(h)).toFixed(1)])) : null]); } } }
  return { focus: focus.map((f) => f.slice(0, 5).join(' / ') + ' min ' + (f[5] ? Math.min(...Object.values(f[5])) : 0)), without };
}
if (MODE === 'reflow') {
  const out = [], page = await figma.getNodeByIdAsync(PAGES[0]); await figma.setCurrentPageAsync(page);
  for (const [pid, id, width, scale] of REFLOW.filter((r) => r[0] === PAGES[0])) { const src = await figma.getNodeByIdAsync(id), c = await temp(page, src);
    try { if (width !== src.width) c.resize(width, c.height);
      if (scale !== 1) for (const t of texts(c)) { for (const s of t.getStyledTextSegments(['fontName'])) await figma.loadFontAsync(s.fontName); const size = t.fontSize, lh = t.lineHeight; t.fontSize = size * scale; if (lh.unit === 'PIXELS') t.lineHeight = { unit: 'PIXELS', value: lh.value * scale }; }
      const bad = fits(c, scale), kinds = {}; for (const b of bad) kinds[b[0]] = (kinds[b[0]] || 0) + 1;
      await c.screenshot({ scale: scale === 1 ? 0.7 : 0.5 });
      out.push({ frame: src.name, width, scale, kinds, first: bad.slice(0, 14) });
    } finally { c.remove(); } }
  return { out, left: page.children.filter((n) => /^TEMP a11y/.test(n.name)).length };
}
if (MODE === 'break') { // proves the script sees a faint edge, a small button and an icon button without a name
  const page = await figma.getNodeByIdAsync('103:42'); await figma.setCurrentPageAsync(page);
  const src = await figma.getNodeByIdAsync('103:44'), kinds = () => [...group.values()].filter((g) => ['edge contrast', 'target under 44', 'icon button without a name'].includes(g[0]));
  await screen(src, fresh()); const before = kinds(); group.clear();
  const c = await temp(page, src); let after;
  try { const field = []; for (const i of c.findAllWithCriteria({ types: ['INSTANCE'] })) { const s = await setOf(i); if (s === 'Text field' && !field[0]) field[0] = i; if (s === 'Button' && !field[1]) field[1] = i; }
    field[0].findOne((x) => x.name === 'Control').strokes = [{ type: 'SOLID', color: { r: 0.894, g: 0.882, b: 0.867 } }];
    field[1].resize(field[1].width, 30);
    const set = await figma.getNodeByIdAsync('37:215'), icon = set.defaultVariant.createInstance(); field[1].parent.appendChild(icon);
    await screen(c, fresh()); after = kinds();
  } finally { c.remove(); }
  return { before, after, left: page.children.filter((n) => /^TEMP a11y/.test(n.name)).length };
}
