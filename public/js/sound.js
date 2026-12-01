// Synthesised sound effects (no audio files). Respects the "sound" setting.
import { settings } from './settings.js';

let ctx = null;
function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

// Unlock audio on the first user gesture (mobile browsers require it).
window.addEventListener('pointerdown', () => ac(), { once: true, capture: true });

function tone(freq, dur, { type = 'sine', vol = 0.15, when = 0, slideTo = null } = {}) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + when;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur, { vol = 0.3, when = 0, lowpass = 1200 } = {}) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + when;
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = lowpass;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(c.destination);
  src.start(t);
}

const SOUNDS = {
  move: () => tone(520, 0.06, { type: 'triangle', vol: 0.18 }),
  capture: () => { noise(0.09, { vol: 0.35, lowpass: 2500 }); tone(220, 0.08, { type: 'triangle', vol: 0.15 }); },
  check: () => { tone(660, 0.09, { vol: 0.14 }); tone(880, 0.12, { vol: 0.14, when: 0.09 }); },
  explode: () => { noise(0.5, { vol: 0.6, lowpass: 900 }); tone(90, 0.35, { type: 'sawtooth', vol: 0.12, slideTo: 40 }); },
  throw: () => tone(900, 0.18, { type: 'sine', vol: 0.12, slideTo: 300 }),
  place: () => tone(440, 0.07, { type: 'square', vol: 0.06 }),
  turn: () => { tone(740, 0.08, { vol: 0.08 }); tone(988, 0.1, { vol: 0.08, when: 0.08 }); },
  end: () => { tone(523, 0.18, { vol: 0.12 }); tone(659, 0.18, { vol: 0.12, when: 0.12 }); tone(784, 0.3, { vol: 0.12, when: 0.24 }); },
  error: () => tone(160, 0.12, { type: 'square', vol: 0.06 }),
};

export function play(name) {
  if (!settings.sound) return;
  try {
    SOUNDS[name]?.();
  } catch { /* audio unavailable */ }
}

/** Pick the sound for a logged move record. */
export function soundForMove(rec) {
  if (!rec) return 'move';
  if (rec.kind === 'explode') return 'explode';
  if (rec.kind === 'throw') return rec.captured?.length ? 'capture' : 'throw';
  if (rec.check) return 'check';
  if (rec.captured?.length) return 'capture';
  return 'move';
}
