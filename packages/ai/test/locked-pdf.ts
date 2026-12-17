// Test fixture (B20 step 9): a one-page PDF locked with a user password, built here so no sample or
// tool is needed. PDF standard security handler, revision 2 (40-bit RC4; ISO 32000-1 §7.6.3,
// algorithms 2, 3 and 4), which every reader opens. Weak by design and for tests only.
import { createHash, randomBytes } from "node:crypto";

const PAD = Uint8Array.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 0xff;
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]!) & 0xff;
    [s[i], s[j]] = [s[j]!, s[i]!];
    out[n] = data[n]! ^ s[(s[i]! + s[j]!) & 0xff]!;
  }
  return out;
}

const md5 = (...parts: Uint8Array[]) => {
  const h = createHash("md5");
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const padded = (pw: string) => {
  const b = latin1(pw).slice(0, 32);
  const out = new Uint8Array(32);
  out.set(b);
  out.set(PAD.slice(0, 32 - b.length), b.length);
  return out;
};
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** A one-page PDF with the given lines of Helvetica text at (x, yFromBottom), locked with `userPassword`. */
export function lockedPdf(userPassword: string, lines: Array<[number, number, string]>, ownerPassword = `${userPassword}-owner`): Uint8Array {
  const P = -4; // all permissions
  const p4 = new Uint8Array(4);
  new DataView(p4.buffer).setInt32(0, P, true);
  const id = new Uint8Array(randomBytes(16));
  const O = rc4(md5(padded(ownerPassword)).slice(0, 5), padded(userPassword)); // algorithm 3
  const key = md5(padded(userPassword), O, p4, id).slice(0, 5); // algorithm 2
  const U = rc4(key, PAD); // algorithm 4
  const objKey = (num: number) => md5(key, Uint8Array.from([num & 0xff, (num >> 8) & 0xff, (num >> 16) & 0xff, 0, 0])).slice(0, 10);

  const content = latin1(lines.map(([x, y, t]) => `BT /F1 10 Tf ${x} ${y} Td (${t}) Tj ET`).join("\n"));
  const stream = rc4(objKey(5), content);
  const objs: Uint8Array[] = [
    latin1("<< /Type /Catalog /Pages 2 0 R >>"),
    latin1("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    latin1("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>"),
    latin1("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
    Buffer.concat([latin1(`<< /Length ${stream.length} >>\nstream\n`), stream, latin1("\nendstream")]),
    latin1(`<< /Filter /Standard /V 1 /R 2 /O <${hex(O)}> /U <${hex(U)}> /P ${P} >>`), // never encrypted itself
  ];
  const chunks: Uint8Array[] = [latin1("%PDF-1.4\n")];
  let len = chunks[0]!.length;
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(len);
    for (const c of [latin1(`${i + 1} 0 obj\n`), body, latin1("\nendobj\n")]) {
      chunks.push(c);
      len += c.length;
    }
  });
  let tail = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) tail += `${String(o).padStart(10, "0")} 00000 n \n`;
  tail += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Encrypt 6 0 R /ID [<${hex(id)}> <${hex(id)}>] >>\nstartxref\n${len}\n%%EOF\n`;
  chunks.push(latin1(tail));
  return new Uint8Array(Buffer.concat(chunks));
}
