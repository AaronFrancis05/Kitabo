// B22 step 1: measures Sunbird speech-to-text on the notes in evals/samples/voice/ (git-ignored).
//   node --env-file=.env.local packages/ai/scripts/stt-probe.ts                 checks the files, reads the price card
//   node --env-file=.env.local packages/ai/scripts/stt-probe.ts --send          uploads the notes, prints counts only
//   node --env-file=.env.local packages/ai/scripts/stt-probe.ts --send --save   also keeps transcripts in voice/out/
// Each note is <lug|eng>-<name>.ogg plus a .txt of the same name: line 1 is the correct text,
// line 2 is "amounts: 45000 12000" (plain digits, spaces between). Never prints transcripts or audio_url.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const BASE_URL = "https://api.sunbird.ai";
const MAX_CALLS = 40; // the plan's cap
const TIMEOUT_MS = 60_000; // longer than production's 20 s, so slow calls are measured rather than cut off
const VOICE_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../evals/samples/voice");

const Transcript = z.object({
  audio_transcription: z.string().nullish(),
  segments: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })).nullish(),
  duration_seconds: z.number().nullish(),
});

type Note = { name: string; language: string; bytes: Buffer<ArrayBuffer>; seconds: number; amounts: string[] };

/** Seconds of audio in an OGG/Opus file, from the last page's granule position (48 kHz), or null if it isn't one. */
function opusSeconds(bytes: Buffer): number | null {
  const head = bytes.indexOf("OpusHead");
  const last = bytes.lastIndexOf("OggS");
  if (bytes.toString("latin1", 0, 4) !== "OggS" || head < 0 || head > 300 || last + 14 > bytes.length) return null;
  return (Number(bytes.readBigUInt64LE(last + 6)) - bytes.readUInt16LE(head + 10)) / 48_000;
}

/** Whole numbers in the text with their thousands separators removed: "45,000" and "45 000" both give "45000". */
function numbersIn(text: string): string[] {
  return (text.match(/\d{1,3}(?:[,. ]\d{3})+(?!\d)|\d+/g) ?? []).map((n) => n.replace(/\D/g, ""));
}

function loadNotes(): { notes: Note[]; problems: string[] } {
  const notes: Note[] = [];
  const problems: string[] = [];
  let files: string[] = [];
  try {
    files = readdirSync(VOICE_DIR).filter((f) => f.endsWith(".ogg"));
  } catch {
    problems.push("evals/samples/voice/ does not exist");
  }
  for (const file of files) {
    const name = file.slice(0, -".ogg".length);
    const language = /^(lug|eng)-/.exec(name)?.[1];
    const bytes = readFileSync(join(VOICE_DIR, file));
    const seconds = opusSeconds(bytes);
    let amounts: string[] = [];
    try {
      const line = /^amounts:(.*)$/im.exec(readFileSync(join(VOICE_DIR, `${name}.txt`), "utf8"))?.[1];
      amounts = line?.match(/\d+/g) ?? [];
    } catch {
      // reported below as missing amounts
    }
    if (!language) problems.push(`${file}: the name must start with lug- or eng-`);
    if (seconds === null) problems.push(`${file}: not an OGG/Opus file`);
    if (amounts.length === 0) problems.push(`${name}.txt: missing, or has no "amounts:" line`);
    if (language && seconds !== null && amounts.length > 0) notes.push({ name, language, bytes, seconds, amounts });
  }
  if (files.length === 0) problems.push("no .ogg notes found");
  if (files.length > MAX_CALLS) problems.push(`${files.length} notes, over the cap of ${MAX_CALLS} calls`);
  return { notes, problems };
}

async function transcribe(note: Note, key: string) {
  const form = new FormData();
  form.set("audio", new Blob([note.bytes], { type: "audio/ogg" }), "note.ogg");
  form.set("language", note.language);
  form.set("timestamps", "true");
  const started = performance.now();
  const response = await fetch(`${BASE_URL}/tasks/audio/transcriptions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const parsed = response.ok ? Transcript.safeParse(await response.json()) : null;
  const took = ((performance.now() - started) / 1000).toFixed(1);
  return { status: response.status, took, body: parsed?.success ? parsed.data : null };
}

async function main(): Promise<number> {
  const key = process.env.SUNBIRD_API_KEY?.trim();
  const { notes, problems } = loadNotes();
  if (!key) problems.unshift("SUNBIRD_API_KEY is empty or not set");
  const total = notes.reduce((sum, n) => sum + n.seconds, 0);
  console.log(`usable notes: ${notes.length}, audio: ${total.toFixed(0)} s`);
  for (const problem of problems) console.error(`problem: ${problem}`);
  if (!key || problems.length > 0) return 1;

  if (!process.argv.includes("--send")) {
    const rates = await fetch(`${BASE_URL}/api/billing/rates`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    console.log(`price card: HTTP ${rates.status}`, rates.ok ? JSON.stringify(await rates.json()) : "");
    console.log("nothing uploaded; add --send to transcribe");
    return rates.ok ? 0 : 1;
  }

  let ok = 0;
  let expected = 0;
  let found = 0;
  for (const note of notes) {
    expected += note.amounts.length;
    try {
      const { status, took, body } = await transcribe(note, key);
      const text = body?.audio_transcription?.trim() ?? "";
      const heard = numbersIn(text);
      const right = note.amounts.filter((amount) => {
        const at = heard.indexOf(amount);
        if (at >= 0) heard.splice(at, 1); // each number heard can match one amount only
        return at >= 0;
      }).length;
      if (text) ok += 1;
      found += right;
      console.log(
        `${note.name}: HTTP ${status}, ${took} s for ${note.seconds.toFixed(1)} s (reported ${body?.duration_seconds ?? "none"}), ` +
          `${text.length} chars, ${body?.segments?.length ?? "no"} segments, digits ${/\d/.test(text) ? "yes" : "no"}, ` +
          `amounts ${right}/${note.amounts.length}`,
      );
      if (process.argv.includes("--save") && text) {
        mkdirSync(join(VOICE_DIR, "out"), { recursive: true });
        writeFileSync(join(VOICE_DIR, "out", `${note.name}.txt`), `${text}\n`);
      }
    } catch (error) {
      console.log(`${note.name}: failed (${error instanceof Error ? error.name : "unknown"})`);
    }
  }
  const pass = ok === notes.length && found * 2 >= expected;
  console.log(`transcribed ${ok}/${notes.length}, amounts as digits ${found}/${expected}: ${pass ? "PASS" : "STOP AND ASK"}`);
  return pass ? 0 : 1;
}

process.exitCode = await main();
