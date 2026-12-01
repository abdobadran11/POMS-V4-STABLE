// Local speech-to-text (whisper.cpp CLI, CPU only, quantised multilingual models). Audio never leaves the server and is never kept:
// the uploaded WAV exists only as a 0600 temp file for the duration of one run and is deleted on success AND on failure. Neither audio nor
// recognised text is written to logs. The recogniser runs as a separate OS process with a scrubbed environment, a hard timeout and a thread limit.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
const DEV_VOICE = path.join(os.homedir(), 'POMS-Dev', 'voice');
export const whisperBin = () => process.env.POMS_WHISPER_BIN || [path.join(process.cwd(), 'voice', exe), path.join(DEV_VOICE, 'src', 'build', 'bin', exe)].find((p) => fs.existsSync(p)) || '';
export const modelDir = () => process.env.POMS_WHISPER_MODELS || [path.join(process.cwd(), 'voice', 'models'), path.join(DEV_VOICE, 'models')].find((p) => fs.existsSync(p)) || path.join(process.cwd(), 'voice', 'models');
export const MODEL_INFO: Record<string, { label: string; mb: number; note: string }> = {
  'ggml-tiny-q5_1.bin': { label: 'tiny (q5_1)', mb: 32, note: 'الأخف: سريع جداً لكن دقته ضعيفة بالعربية' },
  'ggml-base-q5_1.bin': { label: 'base (q5_1)', mb: 60, note: 'توازن مناسب لأغلب الأجهزة' },
  'ggml-small-q5_1.bin': { label: 'small (q5_1)', mb: 190, note: 'الأدق بالعربية واللهجة المصرية، يحتاج معالجاً أقوى' },
};
export function listModels() { const d = modelDir(); try { return fs.readdirSync(d).filter((f) => /^ggml-.*\.bin$/.test(f)).map((f) => ({ file: f, sizeMb: Math.round(fs.statSync(path.join(d, f)).size / 1048576), ...(MODEL_INFO[f] ?? { label: f, mb: 0, note: '' }) })); } catch { return []; } }
export const resolveModel = (name: string) => { const ms = listModels(); return (ms.find((m) => m.file === name) ?? ms.find((m) => m.file.includes('base')) ?? ms[0])?.file ?? ''; };

export interface WavInfo { ok: boolean; seconds: number; error?: string }
/** Accepts only 16 kHz mono 16-bit PCM WAV (what the browser sends) within the allowed duration. */
export function checkWav(b: Buffer, maxSeconds: number): WavInfo {
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return { ok: false, seconds: 0, error: 'صيغة الصوت غير مدعومة' };
  let off = 12; let fmt: { ch: number; rate: number; bits: number; tag: number } | null = null; let dataLen = 0;
  while (off + 8 <= b.length) { const id = b.toString('ascii', off, off + 4); const len = b.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { tag: b.readUInt16LE(off + 8), ch: b.readUInt16LE(off + 10), rate: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    if (id === 'data') { dataLen = Math.min(len, b.length - off - 8); break; } off += 8 + len + (len % 2); }
  if (!fmt || fmt.tag !== 1 || fmt.ch !== 1 || fmt.rate !== 16000 || fmt.bits !== 16) return { ok: false, seconds: 0, error: 'يلزم صوت WAV أحادي 16kHz' };
  const seconds = dataLen / 32000; if (seconds < 0.3) return { ok: false, seconds, error: 'التسجيل قصير جداً' }; if (seconds > maxSeconds + 0.5) return { ok: false, seconds, error: `التسجيل أطول من ${maxSeconds} ثانية` };
  return { ok: true, seconds };
}

let active = 0; const stats = { runs: 0, failures: 0, lastMs: 0, lastRssMb: 0, peakRssMb: 0, busy429: 0 };
export const sttStats = () => ({ ...stats, active, load1: os.loadavg()[0], cpus: os.cpus().length, serverRssMb: Math.round(process.memoryUsage().rss / 1048576) });
export const BASE_PROMPT_AR = 'هات الطلبات. وريني الشكاوى. افتح الأرشيف. الصادر والوارد. طلب رقم 123. المواطن أحمد محمد.';
const PROMPT = { ar: 'هات طلبات وزارة الصحة. وريني الشكاوى. افتح الأرشيف. دور على خطاب وزارة التعليم. الصادر والوارد. المواطن أحمد محمد.', en: 'Show requests of the Ministry of Health. Open the archive.' } as Record<string, string>;

/** Transcribes one WAV buffer. Throws Error('BUSY') when the concurrency limit is reached. The temp file is always removed. */
export async function transcribe(wav: Buffer, o: { model: string; language: string; maxConcurrent: number; seconds?: number; prompt?: string }): Promise<{ text: string; ms: number }> {
  const bin = whisperBin(); const model = resolveModel(o.model); if (!bin || !model) throw new Error('UNAVAILABLE');
  if (active >= o.maxConcurrent) { stats.busy429++; throw new Error('BUSY'); }
  active++; const dir = path.join(os.tmpdir(), 'poms-voice'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const file = path.join(dir, `${crypto.randomUUID()}.wav`); const t0 = Date.now();
  try {
    fs.writeFileSync(file, wav, { mode: 0o600 });
    const lang = ['ar', 'en', 'auto'].includes(o.language) ? o.language : 'ar'; const threads = String(Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2))));
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, LD_LIBRARY_PATH: [path.join(path.dirname(bin), '..', 'src'), path.join(path.dirname(bin), '..', 'ggml', 'src'), path.dirname(bin)].join(':'), SystemRoot: process.env.SystemRoot, TEMP: dir }; // no SQL_*, no secrets
    // Whisper always encodes a 30 s window; for short commands the audio context is shortened (≈50 frames per second + 1 s margin), greedy decoding, no temperature fallback: several times faster on CPU.
    const ac = o.seconds && o.seconds < 25 ? String(Math.min(1500, Math.max(256, Math.round((o.seconds + 1) * 50)))) : '1500';
    const args = ['-m', path.join(modelDir(), model), '-f', file, '-l', lang, '-t', threads, '-ac', ac, '-bs', '1', '-bo', '1', '-nf', '-nt', '-np', '--prompt', o.prompt ?? PROMPT[lang] ?? PROMPT.ar];
    const text = await new Promise<string>((resolve, reject) => {
      const p = spawn(bin, args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); let out = ''; let peak = 0;
      const poll = setInterval(() => { try { const m = /VmHWM:\s+(\d+)/.exec(fs.readFileSync(`/proc/${p.pid}/status`, 'utf8')); if (m) peak = Math.max(peak, Number(m[1]) / 1024); } catch { /* not linux / exited */ } }, 150);
      const kill = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('TIMEOUT')); }, Number(process.env.POMS_STT_TIMEOUT_MS) || 90_000);
      p.stdout.on('data', (d) => { out += d; if (out.length > 20000) out = out.slice(0, 20000); }); p.stderr.resume();
      p.on('error', (e) => { clearInterval(poll); clearTimeout(kill); reject(e); });
      p.on('close', (code) => { clearInterval(poll); clearTimeout(kill); stats.lastRssMb = Math.round(peak); stats.peakRssMb = Math.max(stats.peakRssMb, Math.round(peak)); code === 0 ? resolve(out) : reject(new Error('FAILED')); });
    });
    stats.runs++; stats.lastMs = Date.now() - t0;
    return { text: text.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim(), ms: stats.lastMs };
  } catch (e) { stats.failures++; throw e; }
  finally { active--; fs.rmSync(file, { force: true }); } // the recording never outlives the request, success or failure
}
