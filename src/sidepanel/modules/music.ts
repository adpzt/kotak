// Mode Musique du module Lien : BPM et tonalité d'une prod.
// Deux sources croisées : ce que l'auteur annonce (titre, description, tags d'une vidéo YouTube…)
// et la mesure faite sur le son (tempo par autocorrélation des attaques, tonalité par chromagramme).
// Les morceaux arrivent d'un lien téléchargé ou d'un fichier glissé ici.
import { h, icon } from '../dom';
import { toast } from '../components/toast';
import { copyText } from '../../lib/clipboard';
import { engine, type ProbeInfo } from '../../lib/engine';
import { analyzeEngineFile, analyzeFile, looksLikeAudio } from '../../lib/music-client';
import { looksLikeVideo } from '../../lib/video';
import {
  alignOctave,
  camelot,
  formatBpm,
  keyFrench,
  keyShort,
  parseAnnounced,
  relativeKey,
  sameKey,
  type Analysis,
  type Announced,
  type MusicKey,
} from '../../lib/music';
import { inMusicMode, openMusicMode } from './media';

export interface Track {
  id: string;
  title: string;
  source: 'file' | 'link';
  site?: string;
  uploader?: string;
  url?: string;
  thumbnail?: string | null;
  /** Fichier sur le disque (téléchargements du module Lien). */
  file?: string;
  state: 'analyzing' | 'done' | 'error';
  stage?: string;
  error?: string;
  analysis?: Analysis;
  announced?: Announced;
  /** Choix de l'utilisateur parmi les lectures possibles (moitié / double tempo, relative). */
  pickedBpm?: number;
  pickedKey?: MusicKey;
  ts: number;
  /** Lecture dans le panneau (fichiers glissés, non conservé). */
  audioUrl?: string;
  el?: HTMLElement;
}

/** Valeurs retenues : choix manuel, sinon annonce de l'auteur, sinon mesure. */
export function retained(t: Track): { bpm: number | null; key: MusicKey | null; label: string } {
  const measuredBpm = t.analysis ? alignOctave(t.analysis.bpm, t.announced?.bpm ?? null) : null;
  const bpm = t.pickedBpm ?? t.announced?.bpm ?? measuredBpm ?? null;
  const key = t.pickedKey ?? t.announced?.key ?? t.analysis?.key ?? null;
  const label = [bpm ? `${formatBpm(bpm)} BPM` : '', key ? keyShort(key) : ''].filter(Boolean).join(', ');
  return { bpm, key, label };
}

const KEY = 'kotak.music.tracks';
const MAX = 40;
let tracks: Track[] = [];
let render: () => void = () => undefined;
let save: () => void = () => undefined;
/** Morceaux précédents, repliés sous le dernier. */
let older: HTMLDetailsElement | null = null;

function newTrack(p: Partial<Track> & Pick<Track, 'title' | 'source'>): Track {
  const t: Track = { id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, state: 'analyzing', ts: Date.now(), ...p };
  tracks.unshift(t);
  for (const old of tracks.splice(MAX)) if (old.audioUrl) URL.revokeObjectURL(old.audioUrl);
  render();
  return t;
}

function finish(t: Track, run: Promise<Analysis>): Promise<Track> {
  return run
    .then((a) => {
      t.analysis = a;
      t.state = 'done';
      return t;
    })
    .catch((e) => {
      t.state = 'error';
      t.error = e instanceof Error ? e.message : String(e);
      return t;
    })
    .finally(() => {
      save();
      render();
    });
}

/** Fichiers glissés dans le panneau (ou choisis) : analysés un par un. */
export async function addMusicFiles(files: File[]) {
  for (const f of files.filter((x) => looksLikeAudio(x) || looksLikeVideo(x))) {
    const title = f.name.replace(/\.[^.]+$/, '');
    const t = newTrack({ title, source: 'file', announced: parseAnnounced(title), audioUrl: URL.createObjectURL(f) });
    await finish(
      t,
      analyzeFile(f, (s) => {
        t.stage = s;
        render();
      }),
    );
  }
}

/** Téléchargement du module Lien en mode Musique : annonce de l'auteur + mesure sur le fichier. */
export function analyzeDownload(info: ProbeInfo, file: string): Promise<Track> {
  const t = newTrack({
    title: info.title,
    source: 'link',
    site: info.site,
    uploader: info.uploader,
    url: info.url,
    thumbnail: info.thumbnail,
    file,
    announced: parseAnnounced(info.title, info.description, (info.tags ?? []).join(' | ')),
    stage: 'Analyse du tempo et de la tonalité',
  });
  return finish(t, analyzeEngineFile(file));
}

export function setTrackFile(t: Track, file: string) {
  t.file = file;
  save();
}

export function showTrack(t: Track) {
  openMusicMode();
  if (older && t.el && older.contains(t.el)) older.open = true;
  requestAnimationFrame(() => t.el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
}

// ------------------------------------------------------------------ interface

function fmtDuration(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s % 60)).padStart(2, '0')}`;
}

function confidenceWord(c: number): string {
  return c >= 0.7 ? 'nette' : c >= 0.35 ? 'probable' : 'incertaine';
}

function renderTrack(t: Track) {
  const el = (t.el ??= h('article', { class: 'track' }));
  el.className = `track track--${t.state}`;
  const a = t.analysis;
  const ann = t.announced;
  const r = retained(t);

  const actions: Node[] = [];
  if (t.state === 'done') {
    const copy = h('button', { type: 'button', class: 'icon-btn icon-btn--sm', title: 'Copier BPM et tonalité' }, icon('copy', 13));
    copy.addEventListener('click', async () => {
      const text = [r.bpm ? `${formatBpm(r.bpm)} BPM` : '', r.key ? `${keyShort(r.key)} (${camelot(r.key)})` : ''].filter(Boolean).join(' · ');
      if (await copyText(text)) toast(`Copié : ${text}`, 'success', 1800);
    });
    actions.push(copy);
  }
  if (t.file) {
    const reveal = h('button', { type: 'button', class: 'icon-btn icon-btn--sm', title: 'Afficher dans le Finder' }, icon('folder', 13));
    reveal.addEventListener('click', () => engine.reveal(t.file!).catch(() => toast('Fichier introuvable (déplacé ou supprimé ?)', 'error')));
    actions.push(reveal);
  }
  if (t.url) {
    const open = h('a', { class: 'icon-btn icon-btn--sm', href: t.url, target: '_blank', rel: 'noreferrer', title: 'Ouvrir la page' }, icon('external', 13));
    actions.push(open);
  }
  const del = h('button', { type: 'button', class: 'icon-btn icon-btn--sm', title: 'Retirer de la liste' }, icon('x', 13));
  del.addEventListener('click', () => {
    tracks = tracks.filter((x) => x !== t);
    if (t.audioUrl) URL.revokeObjectURL(t.audioUrl);
    save();
    render();
  });
  actions.push(del);

  const meta = [t.source === 'file' ? 'Fichier' : t.site, t.uploader, a ? fmtDuration(a.duration) : ''].filter(Boolean).join(' · ');
  const head = h(
    'div',
    { class: 'track__head' },
    t.thumbnail ? h('img', { class: 'track__thumb', src: t.thumbnail, alt: '', referrerpolicy: 'no-referrer' }) : h('div', { class: 'track__thumb' }, icon('music', 16)),
    h('div', { class: 'track__body' }, h('div', { class: 'track__title', title: t.title }, t.title), h('div', { class: 'track__meta muted' }, meta)),
    h('div', { class: 'job__actions' }, ...actions),
  );

  if (t.state === 'analyzing') {
    el.replaceChildren(head, h('div', { class: 'importing' }, h('span', { class: 'spinner spinner--sm' }), h('span', {}, t.stage ?? 'Analyse…')));
    return;
  }
  if (t.state === 'error') {
    el.replaceChildren(head, h('div', { class: 'preview__warn' }, icon('alert', 14), h('span', {}, t.error ?? 'Analyse impossible')));
    return;
  }

  // ----- Valeurs retenues -----
  const stat = (value: string, label: string, title?: string) =>
    h('div', { class: 'stat', title: title ?? '' }, h('div', { class: 'stat__value' }, value), h('div', { class: 'stat__label' }, label));
  const stats = h(
    'div',
    { class: 'track__stats' },
    stat(r.bpm ? formatBpm(r.bpm) : '—', 'BPM'),
    stat(r.key ? keyShort(r.key) : '—', r.key ? keyFrench(r.key) : 'Tonalité'),
    stat(r.key ? camelot(r.key) : '—', 'Camelot', 'Roue Camelot (mix harmonique) : même numéro ou voisin = compatibles'),
  );

  // ----- Annoncé / mesuré -----
  const lines: Node[] = [];
  const measuredBpm = a ? alignOctave(a.bpm, ann?.bpm ?? null) : null;
  if (ann && (ann.bpm || ann.key)) {
    const bpmOk = ann.bpm && measuredBpm ? Math.abs(measuredBpm - ann.bpm) / ann.bpm < 0.02 : null;
    const keyOk = ann.key && a ? (sameKey(ann.key, a.key) ? 'same' : sameKey(relativeKey(ann.key), a.key) ? 'relative' : 'diff') : null;
    const verdict =
      bpmOk === false || keyOk === 'diff'
        ? h('span', { class: 'pill pill--sm pill--bad' }, 'la mesure diffère')
        : keyOk === 'relative'
          ? h('span', { class: 'pill pill--sm pill--neutral', title: 'Même gamme : majeure et mineure relatives se confondent souvent' }, 'mesure : relative')
          : h('span', { class: 'pill pill--sm pill--good' }, 'confirmé par la mesure');
    lines.push(
      h('div', { class: 'track__line' }, h('span', { class: 'track__src' }, "Annoncé par l'auteur"), h('span', {}, [ann.bpm ? `${formatBpm(ann.bpm)} BPM` : '', ann.key ? keyShort(ann.key) : ''].filter(Boolean).join(' · ')), verdict),
    );
  } else if (t.source === 'link') {
    lines.push(h('div', { class: 'track__line muted' }, h('span', { class: 'track__src' }, "Annoncé par l'auteur"), h('span', {}, 'rien dans le titre ni la description')));
  }
  if (a) {
    lines.push(
      h(
        'div',
        { class: 'track__line' },
        h('span', { class: 'track__src' }, 'Mesuré sur le son'),
        h('span', {}, `${formatBpm(measuredBpm ?? a.bpm)} BPM · ${keyShort(a.key)}`),
        h('span', { class: 'muted' }, `pulsation ${confidenceWord(a.bpmConfidence)}, tonalité ${confidenceWord(a.keyConfidence)}`),
      ),
    );
  }

  // ----- Autres lectures (choix en un clic) -----
  const picks: Node[] = [];
  if (a) {
    const base = measuredBpm ?? a.bpm;
    const bpmOptions = [...new Set([base, ...(ann?.bpm ? [ann.bpm] : []), ...[base * 2, base / 2].map((v) => Math.round(v * 10) / 10)])].filter((v) => v >= 40 && v <= 260);
    picks.push(
      h('div', { class: 'track__picks' },
        h('span', { class: 'track__src' }, 'Tempo'),
        ...bpmOptions.map((v) =>
          h('button', { type: 'button', class: `chip${r.bpm === v ? ' is-on' : ''}`, title: v === base * 2 ? 'Double tempo' : v === base / 2 ? 'Demi-tempo' : '', onclick: () => {
            t.pickedBpm = v;
            save();
            renderTrack(t);
          } }, formatBpm(v)),
        ),
      ),
    );
    const keyOptions: MusicKey[] = [a.key];
    for (const k of [ann?.key, a.keyAlternative, relativeKey(a.key)]) if (k && !keyOptions.some((x) => sameKey(x, k))) keyOptions.push(k);
    picks.push(
      h('div', { class: 'track__picks' },
        h('span', { class: 'track__src' }, 'Tonalité'),
        ...keyOptions.slice(0, 4).map((k) =>
          h('button', { type: 'button', class: `chip${sameKey(r.key, k) ? ' is-on' : ''}`, title: keyFrench(k), onclick: () => {
            t.pickedKey = k;
            save();
            renderTrack(t);
          } }, `${keyShort(k)} · ${camelot(k)}`),
        ),
      ),
    );
    if (Math.abs(a.tuningCents) >= 25) {
      picks.push(h('p', { class: 'field__hint' }, `Accordé ${a.tuningCents > 0 ? '+' : ''}${a.tuningCents} centièmes par rapport au La 440 Hz (morceau légèrement accéléré ou ralenti ?).`));
    }
  }

  const player = t.audioUrl ? h('audio', { class: 'track__audio', controls: true, preload: 'none', src: t.audioUrl }) : null;
  el.replaceChildren(head, stats, h('div', { class: 'track__lines' }, ...lines), ...picks, ...(player ? [player] : []));
}

// ------------------------------------------------------------------ tap tempo

function mountTap(): { toggle: HTMLElement; body: HTMLElement } {
  let taps: number[] = [];
  const value = h('div', { class: 'tap__value' }, '—');
  const hint = h('div', { class: 'tap__hint muted' }, 'Tape en rythme (4 fois minimum) · touche T');
  const pad = h('button', { type: 'button', class: 'tap__pad' }, h('span', {}, 'TAP'));
  const reset = h('button', { type: 'button', class: 'link-btn' }, icon('reset', 13), 'Remettre à zéro');
  const update = () => {
    if (taps.length < 2) {
      value.textContent = taps.length ? '…' : '—';
      hint.textContent = taps.length ? 'Continue…' : 'Tape en rythme (4 fois minimum) · touche T';
      return;
    }
    // Pente de la droite ajustée aux frappes : plus stable qu'une moyenne des écarts.
    const n = taps.length;
    const xs = taps.map((_, i) => i);
    const mx = (n - 1) / 2;
    const my = taps.reduce((s, v) => s + v, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += (xs[i] - mx) * (taps[i] - my);
      den += (xs[i] - mx) ** 2;
    }
    const bpm = 60000 / (num / den);
    value.textContent = n >= 4 ? String(Math.round(bpm)) : `≈ ${Math.round(bpm)}`;
    hint.textContent = `${n} frappes${n >= 8 ? ` · ${bpm.toFixed(1).replace('.', ',')} BPM précis` : ''}`;
  };
  const tap = () => {
    const now = performance.now();
    if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
    taps.push(now);
    if (taps.length > 24) taps.shift();
    pad.classList.remove('is-hit');
    void pad.offsetWidth;
    pad.classList.add('is-hit');
    update();
  };
  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    tap();
  });
  reset.addEventListener('click', () => {
    taps = [];
    update();
  });
  document.addEventListener('keydown', (e) => {
    if (!inMusicMode() || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
    if (e.key === 't' || e.key === 'T') {
      e.preventDefault();
      open(true);
      tap();
    }
  });
  const body = h('div', { class: 'tap', hidden: true }, h('div', { class: 'tap__row' }, pad, h('div', { class: 'tap__out' }, value, h('div', { class: 'stat__label' }, 'BPM'), hint, reset)));
  const toggle = h('button', { type: 'button', class: 'btn btn--ghost', 'aria-expanded': 'false', title: 'Touche T' }, icon('music', 15), 'Taper le tempo');
  const open = (on: boolean) => {
    body.hidden = !on;
    toggle.setAttribute('aria-expanded', String(on));
  };
  toggle.addEventListener('click', () => open(body.hidden));
  return { toggle, body };
}

// ------------------------------------------------------------------ montage

/** `results` : morceaux analysés ; `tools` : fichier à soi et tap tempo. */
export async function mountMusic(results: HTMLElement, tools: HTMLElement) {
  try {
    const saved = (await chrome.storage.local.get(KEY))[KEY] as Track[] | undefined;
    tracks = (saved ?? []).filter((t) => t.state === 'done');
  } catch {
    tracks = [];
  }
  save = () => {
    const keep = tracks.filter((t) => t.state === 'done').map(({ el: _el, audioUrl: _a, stage: _s, ...rest }) => rest);
    chrome.storage.local.set({ [KEY]: keep }).catch(() => undefined);
  };

  const input = h('input', { type: 'file', multiple: true, accept: 'audio/*,video/*,.aif,.aiff,.flac,.m4a,.opus,.mkv', hidden: true });
  input.addEventListener('change', () => {
    addMusicFiles(Array.from(input.files ?? []));
    input.value = '';
  });
  const drop = h(
    'button',
    { type: 'button', class: 'btn btn--ghost', title: 'MP3, WAV, AIFF, FLAC, M4A, OGG… ou une vidéo', onclick: () => input.click() },
    icon('upload', 15),
    'Glisser un morceau',
  );
  const tap = mountTap();
  tools.append(
    h(
      'section',
      { class: 'card' },
      h('div', { class: 'section__head' }, h('h2', { class: 'section__title' }, 'Fichier ou tap tempo')),
      input,
      h('div', { class: 'music-tools' }, drop, tap.toggle),
      tap.body,
    ),
  );

  const count = h('span', { class: 'section__count' });
  const clear = h('button', { type: 'button', class: 'link-btn' }, icon('trash', 13), 'Vider');
  clear.addEventListener('click', () => {
    for (const t of tracks) if (t.audioUrl) URL.revokeObjectURL(t.audioUrl);
    tracks = tracks.filter((t) => t.state === 'analyzing');
    save();
    render();
  });
  const latest = h('div', { class: 'tracks' });
  const list = h('div', { class: 'tracks' });
  const olderEl = h('details', { class: 'advanced tracks-older' }, h('summary', {}, 'Morceaux précédents', count), list);
  older = olderEl;
  const card = h('section', { class: 'card' }, h('div', { class: 'section__head' }, h('h2', { class: 'section__title' }, 'BPM et tonalité'), clear), latest, olderEl);
  results.append(card);

  render = () => {
    card.hidden = tracks.length === 0;
    const el = (t: Track) => (t.el ??= h('article', { class: 'track' }));
    const rest = tracks.slice(1);
    latest.replaceChildren(...tracks.slice(0, 1).map(el));
    list.replaceChildren(...rest.map(el));
    olderEl.hidden = rest.length === 0;
    count.textContent = String(rest.length);
    tracks.forEach(renderTrack);
  };
  render();
}
