// Côté panneau : prépare le son (fichier déposé ou téléchargé par le moteur) et lance l'analyse dans le worker.
import { ANALYSIS_RATE, type Analysis } from './music';
import type { MusicRequest, MusicResponse } from './music.worker';
import { engine } from './engine';

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, (r: MusicResponse) => void>();

export function analyzeSamples(samples: Float32Array, sampleRate = ANALYSIS_RATE): Promise<Analysis> {
  if (!worker) {
    worker = new Worker(new URL('./music.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<MusicResponse>) => {
      pending.get(e.data.id)?.(e.data);
      pending.delete(e.data.id);
    };
  }
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, (r) => (r.ok ? resolve(r.analysis) : reject(new Error(r.message))));
    worker!.postMessage({ id, samples, sampleRate } satisfies MusicRequest, [samples.buffer]);
  });
}

/** Entiers 16 bits (sortie du moteur) -> flottants. */
export function pcm16ToFloat(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(bytes.byteLength >> 1);
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
}

/** Au-delà, on n'analyse que les 15 premières minutes (comme le moteur). */
const MAX_SECONDS = 900;

/** Décode un fichier avec le navigateur et le réduit en mono à ANALYSIS_RATE ; null si le format n'est pas lisible. */
async function decodeInBrowser(file: Blob): Promise<Float32Array | null> {
  const ctx = new AudioContext();
  let buffer: AudioBuffer;
  try {
    buffer = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    return null;
  } finally {
    ctx.close().catch(() => undefined);
  }
  const seconds = Math.min(buffer.duration, MAX_SECONDS);
  const length = Math.max(1, Math.ceil(seconds * ANALYSIS_RATE));
  // Le rendu hors ligne mélange les canaux en mono et rééchantillonne (avec filtre anti-repliement).
  const off = new OfflineAudioContext(1, length, ANALYSIS_RATE);
  const src = off.createBufferSource();
  src.buffer = buffer;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return rendered.getChannelData(0).slice();
}

export const AUDIO_EXT = /\.(mp3|wav|wave|aif|aiff|aifc|flac|m4a|aac|ogg|oga|opus|weba|wma|alac|caf)$/i;

export function looksLikeAudio(f: File): boolean {
  return f.type.startsWith('audio/') || AUDIO_EXT.test(f.name);
}

/**
 * Analyse un fichier déposé : décodage par le navigateur (MP3, WAV, FLAC, M4A, OGG, vidéos MP4…),
 * sinon par le moteur local s'il est installé (AIFF, WMA…).
 */
export async function analyzeFile(file: File, onStage?: (s: string) => void): Promise<Analysis> {
  onStage?.('Lecture du son');
  let samples = await decodeInBrowser(file);
  if (!samples) {
    onStage?.('Lecture par le moteur');
    let upload: string | null = null;
    try {
      upload = await engine.upload(file, file.name);
      samples = pcm16ToFloat(await engine.pcm({ upload }));
    } catch {
      throw new Error('Format audio illisible (installe le moteur Lien pour les AIFF et formats rares)');
    } finally {
      if (upload) engine.discard(upload);
    }
  }
  onStage?.('Analyse du tempo et de la tonalité');
  return analyzeSamples(samples);
}

/** Analyse un fichier déjà sur le disque, via le moteur (téléchargements du module Lien). */
export async function analyzeEngineFile(path: string): Promise<Analysis> {
  return analyzeSamples(pcm16ToFloat(await engine.pcm({ file: path })));
}
