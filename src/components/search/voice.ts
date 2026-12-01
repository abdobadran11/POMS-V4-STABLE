// Microphone capture for voice search. Nothing records in the background: the microphone is opened only when the user presses the button and every track is
// stopped when recording ends, is cancelled, or the component unmounts. The audio is converted to a 16 kHz mono WAV in memory and sent once; it is never stored.
export type VoiceState = 'idle' | 'recording' | 'processing';
export function micSupport(): { ok: boolean; reason?: string } {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return { ok: false, reason: window.isSecureContext ? 'المتصفح لا يدعم الميكروفون' : 'الميكروفون يحتاج اتصالاً آمناً (HTTPS أو localhost)' };
  if (typeof MediaRecorder === 'undefined') return { ok: false, reason: 'المتصفح لا يدعم التسجيل الصوتي' };
  return { ok: true };
}
export class Recorder {
  private stream: MediaStream | null = null; private rec: MediaRecorder | null = null; private chunks: Blob[] = []; private timer: number | null = null; startedAt = 0;
  async start(maxSeconds: number, onAutoStop: () => void) {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    this.chunks = []; this.rec = new MediaRecorder(this.stream); this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    this.rec.start(250); this.startedAt = Date.now(); this.timer = window.setTimeout(onAutoStop, maxSeconds * 1000);
  }
  private release() { if (this.timer) window.clearTimeout(this.timer); this.timer = null; this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; }
  cancel() { try { if (this.rec && this.rec.state !== 'inactive') this.rec.stop(); } catch { /* already stopped */ } this.release(); this.chunks = []; this.rec = null; }
  stop(): Promise<Blob> {
    return new Promise((resolve) => { const r = this.rec; if (!r || r.state === 'inactive') { this.release(); return resolve(new Blob(this.chunks)); }
      r.onstop = () => { const b = new Blob(this.chunks, { type: r.mimeType }); this.release(); this.chunks = []; this.rec = null; resolve(b); }; r.stop(); });
  }
}
/** Decodes any browser recording (webm/opus, mp4/aac...) and resamples to 16 kHz mono PCM16 WAV, the format the local recogniser expects. */
export async function toWav16k(blob: Blob): Promise<Blob> {
  const ctx = new AudioContext(); const buf = await ctx.decodeAudioData(await blob.arrayBuffer()); await ctx.close();
  const frames = Math.max(1, Math.ceil(buf.duration * 16000)); const off = new OfflineAudioContext(1, frames, 16000); const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
  const pcm = (await off.startRendering()).getChannelData(0); const out = new DataView(new ArrayBuffer(44 + pcm.length * 2)); const w = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); out.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, 16000, true); out.setUint32(28, 32000, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return new Blob([out.buffer], { type: 'audio/wav' });
}
