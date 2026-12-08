/// <reference lib="webworker" />
// Worker d'analyse musicale (BPM, tonalité) : quelques centaines de ms par morceau, hors du fil de l'interface.
import { analyzeAudio, type Analysis } from './music';

declare const self: DedicatedWorkerGlobalScope;

export interface MusicRequest {
  id: number;
  samples: Float32Array;
  sampleRate: number;
}

export type MusicResponse = { id: number; ok: true; analysis: Analysis } | { id: number; ok: false; message: string };

self.onmessage = (e: MessageEvent<MusicRequest>) => {
  const { id, samples, sampleRate } = e.data;
  try {
    self.postMessage({ id, ok: true, analysis: analyzeAudio(samples, sampleRate) } satisfies MusicResponse);
  } catch (err) {
    self.postMessage({ id, ok: false, message: err instanceof Error ? err.message : String(err) } satisfies MusicResponse);
  }
};
