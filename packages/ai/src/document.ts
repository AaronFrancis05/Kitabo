// Wraps untrusted document text for the user turn (aip §5.3, SEC-33). The 128-bit random id
// means text inside the document can't forge a closing tag that ends the element early.

export type RandomBytes = (n: number) => Uint8Array;

const cryptoBytes: RandomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

export function documentNonce(bytes: RandomBytes = cryptoBytes): string {
  const b = bytes(16);
  if (b.length !== 16) throw new RangeError("need 16 random bytes");
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function wrapDocument(text: string, bytes: RandomBytes = cryptoBytes): string {
  return `<document id="${documentNonce(bytes)}">\n${text}\n</document>`;
}
