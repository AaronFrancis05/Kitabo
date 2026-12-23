// D7: reads page 17 Prototypes back out of Figma. Paste into use_figma, save what it returns as read-back.json, then run
// check-figma.mjs, which compares it with strings.json and links.json. It only reads.
// chats: a fingerprint of each chat's messages in order. links: every link, however deep it sits.
// copies: texts that differ between a copied web screen and its original. extra: links on frames the table doesn't name.
const PAGE = '172:42';
const COPIES = { 'Web / Create account': '103:326', 'Web / Set up your shop': '104:219', 'Web / Set up your shop, filled in': '104:219', 'Web / Connect, code waiting': '104:472', 'Web / Connect, connected': '104:615', 'Web / Billing, free time': '124:1363', 'Web / Billing, payment late': '124:1647', 'Web / Billing, checking the payment': '124:1569', 'Proof / List': '91:3429', 'Proof / Opening': '91:3429', 'Proof / Open': '91:3429', 'Proof, reduced motion / List': '91:3429', 'Proof, reduced motion / Open': '91:3429' };
const g = (id) => figma.getNodeByIdAsync(id);
for (const id of ['103:42', '78:42', '123:42', PAGE]) await (await g(id)).loadAsync();
const page = await g(PAGE);
const print = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h.toString(36); };
// Walks children by hand: findAll leaves out some texts inside instances. Two reads of one node aren't ===, so compare ids.
const words = (n) => (n.children || []).filter((c) => c.visible).flatMap((c) => (c.type === 'TEXT' ? [c.characters] : words(c)));
const all = page.children.filter((s) => s.type === 'SECTION').flatMap((s) => s.children.filter((n) => n.type === 'FRAME').map((f) => [s.name, f]));
const nameOf = Object.fromEntries(all.map(([, f]) => [f.id, f.name]));
const flows = {}, chats = {}, links = [], copies = {};
for (const [s, f] of all) {
  (flows[s] = flows[s] || []).push(f.name);
  const chat = f.children[0]?.name === 'Chat frame' ? f.children[0] : null;
  const last = chat && f.findAll((n) => n.type === 'INSTANCE' && n.name === 'Reply buttons').at(-1);
  if (chat) {
    const slot = chat.children.find((n) => n.type === 'SLOT');
    const lines = slot.children.map((l) => {
      const i = l.children[0], p = i.componentProperties;
      if (i.name === 'Date divider') return 'D:' + i.findOne((x) => x.type === 'TEXT').characters;
      if (i.name === 'Reply buttons') return 'B:' + words(i).join('|');
      return p.From.value[0] + ':' + words(i).join('~');
    });
    const hint = chat.findOne((n) => n.name === 'Hint').characters;
    chats[f.name] = [print(lines.join('\n') + '\n' + hint), f.id];
  }
  if (COPIES[f.name]) { const a = words(await g(COPIES[f.name])), b = words(f); copies[f.name] = { gone: a.filter((x) => !b.includes(x)), added: b.filter((x) => !a.includes(x)) }; }
  for (const n of [f, ...f.findAll((x) => 'getInteractionsAsync' in x)]) for (const i of await n.getInteractionsAsync()) {
    const a = i.actions[0], t = a.transition || {}, c = t.easing?.easingFunctionCubicBezier;
    const on = i.trigger.type === 'AFTER_DELAY' ? 'after:' + +i.trigger.delay.toFixed(3) : i.trigger.type !== 'ON_CLICK' ? i.trigger.type
      : last && n.parent.id === last.id ? 'button:' + n.findOne((x) => x.type === 'TEXT').characters : chat && n.name === 'Message box' ? 'box' : chat && n.name === 'Header' ? 'back' : chat && n.name === 'Bubble' ? 'message' : 'layer:' + n.name;
    links.push([f.name, on, a.type === 'NAVIGATE_TO' ? nameOf[a.destinationId] || a.destinationId : a.type, t.type, t.duration ? +t.duration.toFixed(3) : 0, c ? [c.x1, c.y1, c.x2, c.y2].map((v) => +v.toFixed(2)).join() : '', i.actions.length]);
  }
}
const box = (f, n) => { const a = f.findOne((x) => x.name === n && x.parent.id === f.id)?.absoluteBoundingBox, b = f.absoluteBoundingBox; return a && [a.x - b.x, a.y - b.y, a.width, a.height].map(Math.round); };
const proof = {}; for (const [, f] of all) if (/^Proof \//.test(f.name)) { const m = f.children.find((n) => n.name === 'Moving amount'); proof[f.name] = { amount: box(f, 'Moving amount'), words: m.findOne((x) => x.type === 'TEXT').characters, sheet: box(f, 'Sheet'), band: Math.round(f.findOne((x) => x.name === 'Band').width), scrim: !!box(f, 'Scrim') }; }
return { flows, chats, links, copies, proof, starts: page.flowStartingPoints.map((s) => nameOf[s.nodeId]) };
