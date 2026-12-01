// Speech-to-text benchmark on the REAL code path (same prompt, same whisper flags, same clean-up as the app): models x (clean | noisy), WER raw vs cleaned, time, memory.
// Usage: npx tsx tools/voice/bench.mts <samples-dir> <refs.json> [models=base,small] [snr-db=10] [max-clips=6] [max-seconds=15]
// <refs.json> = { "clip.wav": "reference text", ... }. Record your own office commands with tools/voice/record-set.html and a matching refs.json to measure YOUR voices.
import fs from 'node:fs';
import path from 'node:path';
import { BASE_PROMPT_AR, checkWav, sttStats, transcribe } from '../../server/voice/stt.ts';
import { postProcess } from '../../server/voice/post.ts';
const [DIR, REFS, MODELS = 'base,small', SNR = '10', MAXN = '6', MAXS = '15'] = process.argv.slice(2);
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\p{L}\p{N}\s]|_/gu, ' ').split(/\s+/).filter(Boolean);
function wer(r: string, h: string) { const a = norm(r), b = norm(h); const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length] / Math.max(1, a.length); }
function addNoise(wav: Buffer, snrDb: number): Buffer { // white noise + 50 Hz hum at the given SNR (deterministic seed); the PCM is located through the chunk list (ffmpeg adds LIST chunks)
  let off = 12, start = 44, len = wav.length - 44; while (off + 8 <= wav.length) { const id = wav.toString('ascii', off, off + 4); const l = wav.readUInt32LE(off + 4); if (id === 'data') { start = off + 8; len = Math.min(l, wav.length - start); break; } off += 8 + l + (l % 2); }
  const out = Buffer.from(wav); const n = Math.floor(len / 2); let p = 0; for (let i = 0; i < n; i++) p += wav.readInt16LE(start + i * 2) ** 2; const rms = Math.sqrt(p / n); const nr = rms / 10 ** (snrDb / 20); let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let i = 0; i < n; i++) { const g = (rnd() + rnd() + rnd() + rnd() - 2) * Math.sqrt(3) * nr * 0.9 + Math.sin((2 * Math.PI * 50 * i) / 16000) * nr * 0.3; out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(wav.readInt16LE(start + i * 2) + g))), start + i * 2); } return out;
}
const refs: Record<string, string> = JSON.parse(fs.readFileSync(REFS, 'utf8'));
const clips = Object.entries(refs).filter(([f]) => fs.existsSync(path.join(DIR, f)) && !f.startsWith('en')).map(([f, r]) => ({ f, r, wav: fs.readFileSync(path.join(DIR, f)) })).filter((c) => checkWav(c.wav, 600).seconds <= Number(MAXS)).slice(0, Number(MAXN));
console.log(`clips: ${clips.length} (${clips.map((c) => `${c.f}:${checkWav(c.wav, 600).seconds.toFixed(1)}s`).join(' ')}) · noise SNR ${SNR} dB · prompt: ${BASE_PROMPT_AR.length} chars`);
for (const m of MODELS.split(',')) for (const cond of ['clean', 'noisy']) {
  let raw = 0, post = 0, ms = 0, sec = 0; const diffs: string[] = [];
  for (const c of clips) {
    const wav = cond === 'noisy' ? addNoise(c.wav, Number(SNR)) : c.wav; const info = checkWav(wav, 600);
    const r = await transcribe(wav, { model: `ggml-${m}-q5_1.bin`, language: 'ar', maxConcurrent: 1, seconds: info.seconds, prompt: BASE_PROMPT_AR });
    const pp = postProcess(r.text, { prompt: BASE_PROMPT_AR }); raw += wer(c.r, r.text); post += wer(c.r, pp.text); ms += r.ms; sec += info.seconds; if (pp.changes.length) diffs.push(`${c.f}: ${pp.changes.join(' | ')}`);
  }
  const st = sttStats(); console.log(`${m.padEnd(6)} ${cond.padEnd(5)} WER raw=${(raw / clips.length).toFixed(2)} cleaned=${(post / clips.length).toFixed(2)} · ${(ms / 1000).toFixed(0)} s for ${sec.toFixed(0)} s audio (x${(ms / 1000 / sec).toFixed(1)}) · peak RSS ${st.peakRssMb} MB${diffs.length ? ` · cleanup: ${diffs.length} clips` : ''}`);
}
