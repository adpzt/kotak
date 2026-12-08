// Analyse musicale locale : tempo (BPM) et tonalité d'un morceau, et lecture des valeurs
// annoncées par le beatmaker dans un titre ou une description (« 140 BPM », « Key: C#m »).
// Aucune dépendance, aucun réseau : tourne dans un worker du panneau (et sous Node pour les tests).

export type KeyMode = 'major' | 'minor';
/** Tonalité : tonique 0 = Do (C), 1 = Do♯… 11 = Si. */
export interface MusicKey {
  tonic: number;
  mode: KeyMode;
}

export interface Analysis {
  /** Tempo retenu (arrondi à l'entier quand le morceau y est calé, sinon au dixième). */
  bpm: number;
  /** 0..1 : netteté de la pulsation. */
  bpmConfidence: number;
  /** Autres lectures plausibles (moitié, double…), de la plus à la moins probable. */
  bpmAlternatives: number[];
  key: MusicKey;
  /** 0..1 : écart avec la 2e tonalité la plus probable. */
  keyConfidence: number;
  keyAlternative: MusicKey | null;
  /** Désaccord moyen par rapport au La 440 Hz, en centièmes de demi-ton. */
  tuningCents: number;
  duration: number;
}

export interface Announced {
  bpm: number | null;
  key: MusicKey | null;
}

/** Fréquence d'échantillonnage utilisée pour l'analyse (le son est réduit en mono à cette fréquence). */
export const ANALYSIS_RATE = 11025;

// ------------------------------------------------------------------ noms de tonalités

const EN_MAJOR = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const EN_MINOR = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const FR_MAJOR = ['Do', 'Ré♭', 'Ré', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
const FR_MINOR = ['Do', 'Do♯', 'Ré', 'Ré♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'Si♭', 'Si'];

/** « C#m », « Eb » : notation courte des beatmakers. */
export function keyShort(k: MusicKey): string {
  return k.mode === 'minor' ? `${EN_MINOR[k.tonic]}m` : EN_MAJOR[k.tonic];
}

/** « C# minor », « Eb major ». */
export function keyEnglish(k: MusicKey): string {
  return `${(k.mode === 'minor' ? EN_MINOR : EN_MAJOR)[k.tonic]} ${k.mode}`;
}

/** « Do♯ mineur », « Mi♭ majeur ». */
export function keyFrench(k: MusicKey): string {
  return `${(k.mode === 'minor' ? FR_MINOR : FR_MAJOR)[k.tonic]} ${k.mode === 'minor' ? 'mineur' : 'majeur'}`;
}

/** Roue Camelot (DJ) : « 12A » pour Do♯ mineur, « 8B » pour Do majeur. */
export function camelot(k: MusicKey): string {
  const majorTonic = k.mode === 'minor' ? (k.tonic + 3) % 12 : k.tonic;
  return `${(((majorTonic * 7) % 12) + 7) % 12 + 1}${k.mode === 'minor' ? 'A' : 'B'}`;
}

/** Relative majeure / mineure (même armure). */
export function relativeKey(k: MusicKey): MusicKey {
  return k.mode === 'minor' ? { tonic: (k.tonic + 3) % 12, mode: 'major' } : { tonic: (k.tonic + 9) % 12, mode: 'minor' };
}

export function sameKey(a: MusicKey | null, b: MusicKey | null): boolean {
  return !!a && !!b && a.tonic === b.tonic && a.mode === b.mode;
}

/** BPM affiché : entier si calé, sinon au dixième, virgule française. */
export function formatBpm(bpm: number): string {
  return Number.isInteger(bpm) ? String(bpm) : bpm.toFixed(1).replace('.', ',');
}

// ------------------------------------------------------------------ valeurs annoncées (titre, description)

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SOLFEGE: Record<string, number> = { do: 0, ré: 2, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11 };

function accidental(acc: string | undefined): number {
  if (!acc) return 0;
  const a = acc.toLowerCase().replace(/[\s-]/g, '');
  if (a === '#' || a === '♯' || a === 'sharp' || a === 'dièse' || a === 'diese') return 1;
  if (a === 'b' || a === '♭' || a === 'flat' || a === 'bémol' || a === 'bemol') return -1;
  return 0;
}

function modeOf(word: string | undefined): KeyMode | null {
  if (word === undefined || word === '') return null;
  if (word === 'M') return 'major';
  const w = word.toLowerCase();
  if (w === 'm' || w.startsWith('min')) return 'minor';
  if (w.startsWith('maj')) return 'major';
  return null;
}

const BPM_PATTERNS = [
  /(?<![\d.,])(\d{2,3}(?:[.,]\d{1,2})?)[ \t]*-?[ \t]*bpm\b/i,
  /\bbpm[ \t]*(?:[:=\-–—|]|is)?[ \t]*(\d{2,3}(?:[.,]\d{1,2})?)\b/i,
  /\btempo[ \t]*[:=\-–—][ \t]*(\d{2,3}(?:[.,]\d{1,2})?)\b/i,
];

function findBpm(text: string): { bpm: number; index: number } | null {
  for (const re of BPM_PATTERNS) {
    const m = re.exec(text);
    if (!m) continue;
    const bpm = parseFloat(m[1].replace(',', '.'));
    if (bpm >= 50 && bpm <= 250) return { bpm, index: m.index };
  }
  return null;
}

const ACC = '(#|♯|b|♭|-?sharp|-?flat)?';
// « Key: C#m », « Key - Bb Minor », « scale: F », « tonalité : Ré mineur ».
const KEY_KEYWORD = new RegExp(`\\b(?:key|scale|tonalit[ée]|gamme)[ \\t]*(?:[:=\\-–—|]|is|of|in)?[ \\t]*([A-G])\\s?${ACC}\\s?(major|minor|maj|min|m|M)?(?![a-z])`, 'i');
// « C# Minor », « Bb maj » (la lettre en majuscule).
const KEY_EXPLICIT = new RegExp(`(?:^|[^A-Za-z])([A-G])\\s?${ACC}\\s?([Mm]ajor|[Mm]inor|MAJOR|MINOR|[Mm]aj|[Mm]in|MAJ|MIN)(?![a-z])`);
// « C#m », « Ebm », « Am » : seulement près d'un BPM (sinon trop de faux positifs : « I Am… »).
const KEY_SHORT = /(?:^|[^A-Za-z])([A-G])(#|♯|b|♭)?(m)(?![a-zA-Z])/g;
const KEY_FRENCH = /(?:^|[^a-zà-ÿ])(do|ré|re|mi|fa|sol|la|si)\s?(#|♯|b|♭|dièse|diese|bémol|bemol)?\s?(majeur|mineur)(?![a-z])/i;
const KEY_CAMELOT = /\bcamelot\s*(?:[:=\-–—|]|key)?\s*(1[0-2]|[1-9])\s?([AB])\b/i;

function fromCamelot(num: number, letter: string): MusicKey {
  // Inverse de camelot() : numéro -> tonique majeure.
  const majorTonic = (((num - 8) * 7) % 12 + 12) % 12;
  return letter.toUpperCase() === 'A' ? { tonic: (majorTonic + 9) % 12, mode: 'minor' } : { tonic: majorTonic, mode: 'major' };
}

function findKey(text: string, bpmIndex: number | null): MusicKey | null {
  let m = KEY_KEYWORD.exec(text);
  if (m) {
    return { tonic: (LETTER[m[1].toUpperCase()] + accidental(m[2]) + 12) % 12, mode: modeOf(m[3]) ?? 'major' };
  }
  m = KEY_CAMELOT.exec(text);
  if (m) return fromCamelot(Number(m[1]), m[2]);
  m = KEY_EXPLICIT.exec(text);
  if (m) return { tonic: (LETTER[m[1]] + accidental(m[2]) + 12) % 12, mode: modeOf(m[3]) ?? 'major' };
  m = KEY_FRENCH.exec(text);
  if (m) return { tonic: (SOLFEGE[m[1].toLowerCase()] + accidental(m[2]) + 12) % 12, mode: m[3].toLowerCase() === 'mineur' ? 'minor' : 'major' };
  if (bpmIndex !== null) {
    for (const s of text.matchAll(KEY_SHORT)) {
      const token = s[1].length + (s[2]?.length ?? 0) + 1;
      const at = (s.index ?? 0) + s[0].length - token;
      if (Math.abs(at - bpmIndex) > 40) continue;
      // Isolé entre séparateurs (« | C#m | », « 90 BPM, Am ») : pas au milieu d'une phrase (« I Am Legend »).
      const before = text.slice(0, at).trimEnd();
      const after = text.slice(at + token).trimStart();
      if (/[A-Za-zÀ-ÿ]$/.test(before) && !/bpm$/i.test(before)) continue;
      if (/^[A-Za-zÀ-ÿ]/.test(after)) continue;
      return { tonic: (LETTER[s[1]] + accidental(s[2]) + 12) % 12, mode: 'minor' };
    }
  }
  return null;
}

/** BPM et tonalité indiqués par l'auteur, cherchés dans le titre, puis la description, puis les tags. */
export function parseAnnounced(...texts: (string | null | undefined)[]): Announced {
  let bpm: number | null = null;
  let key: MusicKey | null = null;
  for (const raw of texts) {
    if (!raw) continue;
    const text = raw.slice(0, 8000);
    const b = findBpm(text);
    if (bpm === null && b) bpm = b.bpm;
    if (!key) key = findKey(text, b?.index ?? null);
    if (bpm !== null && key) break;
  }
  return { bpm, key };
}

// ------------------------------------------------------------------ FFT

function makeFft(n: number) {
  const rev = new Uint32Array(n);
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  /** FFT complexe en place. */
  return (re: Float64Array, im: Float64Array) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j;
          const b = a + half;
          const tr = re[b] * cos[k] + im[b] * sin[k];
          const ti = im[b] * cos[k] - re[b] * sin[k];
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  };
}

function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}

// ------------------------------------------------------------------ tempo

/** Enveloppe d'attaques (flux spectral en log), une valeur par trame. */
function onsetEnvelope(x: Float32Array, sr: number): { env: Float64Array; fps: number } {
  const N = 1024;
  const hop = Math.max(1, Math.round(sr / 100));
  const frames = Math.max(0, Math.floor((x.length - N) / hop) + 1);
  const fft = makeFft(N);
  const win = hann(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const bins = N / 2;
  let prev = new Float64Array(bins);
  let cur = new Float64Array(bins);
  const env = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < N; i++) {
      re[i] = x[off + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let flux = 0;
    for (let k = 1; k < bins; k++) {
      const v = Math.log1p(100 * Math.hypot(re[k], im[k]));
      cur[k] = v;
      const d = v - prev[k];
      if (d > 0 && f > 0) flux += d;
    }
    env[f] = flux;
    [prev, cur] = [cur, prev];
  }
  // On retire la moyenne locale (~1 s) : seules les attaques comptent, pas le volume.
  const out = new Float64Array(frames);
  const half = 50;
  let sum = 0;
  let lo = 0;
  let hi = -1;
  for (let f = 0; f < frames; f++) {
    while (hi < Math.min(frames - 1, f + half)) sum += env[++hi];
    while (lo < f - half) sum -= env[lo++];
    out[f] = Math.max(0, env[f] - sum / (hi - lo + 1));
  }
  return { env: out, fps: sr / hop };
}

/** Autocorrélation (non biaisée) jusqu'à maxLag, par FFT. */
function autocorrelation(env: Float64Array, maxLag: number): Float64Array {
  let n = 1;
  while (n < env.length * 2) n <<= 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < env.length; i++) mean += env[i];
  mean /= env.length || 1;
  for (let i = 0; i < env.length; i++) re[i] = env[i] - mean;
  const fft = makeFft(n);
  fft(re, im);
  for (let i = 0; i < n; i++) {
    re[i] = re[i] * re[i] + im[i] * im[i];
    im[i] = 0;
  }
  // Transformée inverse = FFT du conjugué.
  for (let i = 0; i < n; i++) im[i] = -im[i];
  fft(re, im);
  const acf = new Float64Array(maxLag + 1);
  const zero = re[0] / n || 1;
  for (let l = 0; l <= maxLag && l < env.length; l++) acf[l] = re[l] / n / ((env.length - l) / env.length) / zero;
  return acf;
}

function interp(a: Float64Array, x: number): number {
  const i = Math.floor(x);
  if (i < 0 || i + 1 >= a.length) return 0;
  const t = x - i;
  return a[i] * (1 - t) + a[i + 1] * t;
}

/** Préférence d'un auditeur : la pulsation « ressentie » tourne autour de 120 BPM. */
function tempoPrior(bpm: number): number {
  const o = Math.log2(bpm / 120);
  return Math.exp(-0.5 * (o / 0.9) ** 2);
}

function estimateTempo(x: Float32Array, sr: number): { bpm: number; confidence: number; alternatives: number[] } {
  const { env, fps } = onsetEnvelope(x, sr);
  const maxLag = Math.min(env.length - 1, Math.round(fps * 24));
  const acf = autocorrelation(env, maxLag);
  // Score d'une période : l'autocorrélation à 1, 2, 3, 4 battements (moins sensible au bruit qu'un seul pic).
  const score = (bpm: number, beats: number) => {
    const T = (60 * fps) / bpm;
    let s = 0;
    let n = 0;
    for (let k = 1; k <= beats && k * T < maxLag; k++) {
      s += interp(acf, k * T);
      n++;
    }
    return n ? s / n : 0;
  };

  const scan: { bpm: number; s: number }[] = [];
  for (let bpm = 50; bpm <= 220; bpm += 0.25) scan.push({ bpm, s: Math.max(0, score(bpm, 4)) });
  // Pics locaux du balayage.
  const peaks = scan.filter((p, i) => i > 0 && i < scan.length - 1 && p.s >= scan[i - 1].s && p.s >= scan[i + 1].s && p.s > 0);
  if (!peaks.length) return { bpm: 0, confidence: 0, alternatives: [] };

  // Affinage autour de chaque pic avec beaucoup plus de battements (précision au centième).
  const refine = (center: number) => {
    let best = center;
    let bestS = -Infinity;
    for (let bpm = center - 0.6; bpm <= center + 0.6; bpm += 0.01) {
      const s = score(bpm, 32);
      if (s > bestS) {
        bestS = s;
        best = bpm;
      }
    }
    return best;
  };

  // La pulsation de base est souvent ambiguë (70 ou 140) : on prend le meilleur compromis force × préférence,
  // limité à une plage raisonnable, et on garde les autres lectures en alternative.
  const ranked = peaks
    .filter((p) => p.bpm >= 60 && p.bpm <= 200)
    .map((p) => ({ ...p, w: p.s * tempoPrior(p.bpm) }))
    .sort((a, b) => b.w - a.w);
  if (!ranked.length) return { bpm: 0, confidence: 0, alternatives: [] };
  const top = ranked[0];
  let bpm = refine(top.bpm);
  const rounded = Math.round(bpm);
  bpm = Math.abs(bpm - rounded) < 0.3 ? rounded : Math.round(bpm * 10) / 10;

  // Netteté : le pic retenu face aux tempos sans rapport musical avec lui.
  const related = (a: number, b: number) => [0.5, 1, 2, 2 / 3, 1.5, 1 / 3, 3, 0.75, 4 / 3].some((r) => Math.abs(a / b - r) < 0.03);
  const rival = ranked.find((p) => !related(p.bpm, top.bpm));
  const mean = scan.reduce((a, p) => a + p.s, 0) / scan.length;
  const salience = Math.min(1, Math.max(0, (top.s - mean) / (top.s + 1e-9)));
  const separation = rival ? Math.min(1, Math.max(0, 1 - rival.w / top.w)) : 1;
  const confidence = Math.round(Math.min(1, 0.6 * salience + 0.6 * separation) * 100) / 100;

  const alternatives: number[] = [];
  for (const r of [2, 0.5, 1.5, 2 / 3]) {
    const alt = Math.round(bpm * r * 10) / 10;
    if (alt >= 50 && alt <= 240 && score(alt, 4) > 0.5 * top.s) alternatives.push(alt);
  }
  return { bpm, confidence, alternatives };
}

// ------------------------------------------------------------------ tonalité

// Profils tonals (poids de chaque degré dans une tonalité) : Krumhansl-Kessler et Temperley.
const PROFILES: { major: number[]; minor: number[] }[] = [
  {
    major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
    minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
  },
  {
    major: [0.748, 0.06, 0.488, 0.082, 0.67, 0.46, 0.096, 0.715, 0.104, 0.366, 0.057, 0.4],
    minor: [0.712, 0.084, 0.474, 0.618, 0.049, 0.46, 0.105, 0.747, 0.404, 0.067, 0.133, 0.33],
  },
];

function pearson(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return num / (Math.sqrt(da * db) || 1);
}

interface Peak {
  frame: number;
  pitch: number; // demi-tons MIDI (fractionnaires)
  mag: number;
}

function chromaPeaks(x: Float32Array, sr: number): { peaks: Peak[]; frames: number } {
  const N = 8192;
  const hop = 2048;
  const frames = Math.max(0, Math.floor((x.length - N) / hop) + 1);
  const fft = makeFft(N);
  const win = hann(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const mag = new Float64Array(N / 2);
  const lo = Math.ceil((50 * N) / sr);
  const hi = Math.min(N / 2 - 2, Math.floor((2100 * N) / sr));
  const peaks: Peak[] = [];
  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < N; i++) {
      re[i] = x[off + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let max = 0;
    for (let k = lo - 1; k <= hi + 1; k++) {
      mag[k] = Math.hypot(re[k], im[k]);
      if (mag[k] > max) max = mag[k];
    }
    if (max < 1e-4) continue;
    const floor = max * 0.02;
    for (let k = lo; k <= hi; k++) {
      const m = mag[k];
      if (m < floor || m <= mag[k - 1] || m < mag[k + 1]) continue;
      // Interpolation parabolique (en log) : fréquence précise du pic.
      const a = Math.log(mag[k - 1] + 1e-12);
      const b = Math.log(m + 1e-12);
      const c = Math.log(mag[k + 1] + 1e-12);
      const d = a - 2 * b + c;
      const delta = d === 0 ? 0 : (0.5 * (a - c)) / d;
      const freq = ((k + Math.max(-0.5, Math.min(0.5, delta))) * sr) / N;
      peaks.push({ frame: f, pitch: 69 + 12 * Math.log2(freq / 440), mag: Math.sqrt(m / max) });
    }
  }
  return { peaks, frames };
}

function estimateKey(x: Float32Array, sr: number): { key: MusicKey; confidence: number; alternative: MusicKey | null; tuning: number } {
  const { peaks, frames } = chromaPeaks(x, sr);
  // Désaccord global (morceaux légèrement hors du La 440) : moyenne circulaire des écarts.
  let sx = 0;
  let sy = 0;
  for (const p of peaks) {
    const dev = p.pitch - Math.round(p.pitch);
    sx += p.mag * Math.cos(2 * Math.PI * dev);
    sy += p.mag * Math.sin(2 * Math.PI * dev);
  }
  const tuning = Math.atan2(sy, sx) / (2 * Math.PI);

  // Chromagramme : chaque trame normalisée (une partie forte ne doit pas tout écraser), puis cumulée.
  const perFrame: Float64Array[] = Array.from({ length: frames }, () => new Float64Array(12));
  for (const p of peaks) {
    const pitch = p.pitch - tuning;
    const nearest = Math.round(pitch);
    const dev = Math.abs(pitch - nearest);
    if (dev > 0.4) continue;
    // Les basses comptent un peu plus : elles portent la tonique.
    const bass = pitch < 52 ? 1.5 : 1;
    perFrame[p.frame][((nearest % 12) + 12) % 12] += p.mag * (1 - dev * 2) * bass;
  }
  const chroma = new Array(12).fill(0);
  for (const c of perFrame) {
    let s = 0;
    for (let i = 0; i < 12; i++) s += c[i];
    if (s <= 0) continue;
    for (let i = 0; i < 12; i++) chroma[i] += c[i] / s;
  }

  const scores: { key: MusicKey; s: number }[] = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ['major', 'minor'] as KeyMode[]) {
      const rotated = chroma.map((_, i) => chroma[(i + tonic) % 12]);
      const s = PROFILES.reduce((acc, p) => acc + pearson(rotated, p[mode]), 0) / PROFILES.length;
      scores.push({ key: { tonic, mode }, s });
    }
  }
  scores.sort((a, b) => b.s - a.s);
  const [best, second] = scores;
  const confidence = Math.round(Math.min(1, Math.max(0, (best.s - second.s) / 0.12)) * 100) / 100;
  return { key: best.key, confidence, alternative: second?.key ?? null, tuning };
}

// ------------------------------------------------------------------ entrée

/** Analyse complète d'un son mono (de préférence à ANALYSIS_RATE). */
export function analyzeAudio(samples: Float32Array, sampleRate: number): Analysis {
  const duration = samples.length / sampleRate;
  if (duration < 4) throw new Error('Morceau trop court pour être analysé (4 s minimum)');
  // Volume ramené à une crête de 1 : l'analyse ne dépend pas du niveau d'enregistrement.
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  if (peak < 1e-4) throw new Error('Le son est silencieux');
  const x = peak < 0.5 || peak > 1 ? samples.map((v) => v / peak) : samples;
  const tempo = estimateTempo(x, sampleRate);
  const key = estimateKey(x, sampleRate);
  return {
    bpm: tempo.bpm,
    bpmConfidence: tempo.confidence,
    bpmAlternatives: tempo.alternatives,
    key: key.key,
    keyConfidence: key.confidence,
    keyAlternative: key.alternative,
    tuningCents: Math.round(key.tuning * 100),
    duration,
  };
}

/**
 * Tempo mesuré recalé sur le tempo annoncé quand il n'en diffère que d'un facteur 2 (70 / 140) :
 * c'est la même pulsation, on garde la lecture de l'auteur.
 */
export function alignOctave(measured: number, announced: number | null): number {
  if (!announced || !measured) return measured;
  for (const r of [2, 0.5, 1.5, 2 / 3]) {
    const v = measured * r;
    if (Math.abs(v - announced) / announced < 0.03) return Math.abs(Math.round(v) - v) < 0.3 ? Math.round(v) : Math.round(v * 10) / 10;
  }
  return measured;
}
