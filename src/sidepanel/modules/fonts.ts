// Module Typo : les polices réellement affichées sur la page (familles, graisses, tailles,
// interlignage, approche, couleurs), leur provenance (Google Fonts, Adobe Fonts, site…),
// un essai avec son propre texte et un inspecteur au survol de la page.
import { h, icon } from '../dom';
import { toast } from '../components/toast';
import { copyText } from '../../lib/clipboard';
import { currentModule, onModuleChange, showModule } from '../nav';
import { typoAgent, type TypoFace, type TypoPick, type TypoScan, type TypoStyle } from './fonts-agent';

interface Source {
  label: string;
  free?: boolean;
  /** Page où trouver la police (catalogue, fonderie). */
  url?: string;
  hint?: string;
}

interface Family {
  key: string;
  raw: string;
  name: string;
  kind: TypoStyle['kind'];
  icons: boolean;
  styles: TypoStyle[];
  chars: number;
  faces: TypoFace[];
  source: Source;
  /** Nom sous lequel la police est chargée dans le panneau pour les aperçus. */
  alias: string;
  previewFailed: boolean;
}

interface Tester {
  size: number;
  weight: number;
  italic: boolean;
}

const TEXT_KEY = 'kotak.typo.text';
const DEFAULT_TEXT = 'Portez ce vieux whisky au juge blond qui fume';
const MAX_STYLES = 12;
const WEIGHT_NAMES: Record<number, string> = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };
const ICON_FONT = /awesome|icon|glyph|material symbols|dashicons|fontello|icomoon|feather|lucide|tabler|phosphor|eicons|slick|revicons|themify|elegant ?font|linearicons|simple-line|^fa[-\s]|^fa$/i;
const isMac = /Mac/i.test(navigator.platform);

const weightName = (w: number) => WEIGHT_NAMES[Math.round(w / 100) * 100] ?? String(w);
const variantLabel = (w: number, italic: boolean) => `${weightName(w)} ${w}${italic ? ' Italique' : ''}`;
const num = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',');
const psTracking = (ls: number, size: number) => Math.round((ls / size) * 1000);
const styleKey = (s: Omit<TypoStyle, 'chars' | 'count' | 'sample' | 'tag' | 'stack' | 'kind'>) =>
  [s.family, s.weight, s.style, s.size, s.lineHeight, s.letterSpacing, s.transform, s.color].join('|').toLowerCase();

function prettyName(raw: string, kind: TypoStyle['kind']): string {
  if (kind === 'generic') {
    const k = raw.toLowerCase();
    if (['system-ui', '-apple-system', 'blinkmacsystemfont', 'ui-sans-serif'].includes(k)) return isMac ? 'SF Pro' : 'Segoe UI';
    if (k === 'ui-serif') return isMac ? 'New York' : 'Serif système';
    if (k === 'ui-monospace') return isMac ? 'SF Mono' : 'Monospace système';
    if (k === 'ui-rounded') return 'SF Pro Rounded';
    if (k === 'sans-serif') return 'Sans-serif par défaut';
    if (k === 'serif') return 'Serif par défaut';
    if (k === 'monospace') return 'Monospace par défaut';
    return raw;
  }
  let n = raw;
  // Next.js (next/font) : __Inter_a1b2c3
  const next = /^__(.+?)(?:_Fallback)?_[0-9a-f]{5,8}$/i.exec(n);
  if (next) n = next[1].replace(/_/g, ' ');
  // Adobe Fonts et autres : « proxima-nova » -> « Proxima Nova »
  if (/^[a-z0-9-]+$/.test(n) && n.includes('-')) n = n.split('-').map((p) => (p ? p[0].toUpperCase() + p.slice(1) : p)).join(' ');
  return n;
}

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname;
  } catch {
    return '';
  }
};
const slug = (s: string) => s.toLowerCase().trim().replace(/\s+/g, '-');
const searchUrl = (q: string) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;

function classify(fam: Family, pageHost: string): Source {
  if (fam.kind === 'generic') return { label: 'Police système', hint: "Pas de police fournie par le site : c'est celle de l'ordinateur du visiteur" };
  if (fam.kind === 'local') return { label: "Police de l'ordinateur", hint: "Le site ne la fournit pas : elle s'affiche parce qu'elle est installée sur cet ordinateur", url: searchUrl(`"${fam.name}" font`) };
  if (fam.icons) return { label: "Police d'icônes" };
  const urls = fam.faces.map((f) => f.url).filter(Boolean);
  const hosts = urls.map((u) => (u.startsWith('data:') ? 'data:' : hostOf(u)));
  const has = (re: RegExp) => hosts.some((x) => re.test(x));
  if (has(/(^|\.)(fonts\.gstatic\.com|fonts\.googleapis\.com)$/)) return { label: 'Google Fonts', free: true, url: `https://fonts.google.com/specimen/${fam.name.trim().replace(/\s+/g, '+')}` };
  if (has(/(^|\.)fonts\.bunny\.net$/)) return { label: 'Bunny Fonts', free: true, url: `https://fonts.bunny.net/family/${slug(fam.name)}` };
  if (has(/fontshare\.com$/)) return { label: 'Fontshare', free: true, url: `https://www.fontshare.com/fonts/${slug(fam.name)}` };
  if (has(/typekit\.(net|com)$/)) return { label: 'Adobe Fonts', hint: 'Incluse dans un abonnement Creative Cloud', url: searchUrl(`"${fam.name}" Adobe Fonts`) };
  if (has(/(^|\.)cloud\.typography\.com$/)) return { label: 'Hoefler&Co', url: searchUrl(`"${fam.name}" Typography.com`) };
  if (has(/(^|\.)(fast\.)?fonts\.net$|(^|\.)fonts\.com$/)) return { label: 'Monotype', url: searchUrl(`"${fam.name}" font Monotype`) };
  if (has(/shopify(cdn)?\.com$/)) return { label: 'Bibliothèque Shopify', url: searchUrl(`"${fam.name}" font`) };
  const site = pageHost.split('.').slice(-2).join('.');
  const external = hosts.filter((x) => x && x !== 'data:' && !(x === pageHost || x.endsWith(`.${site}`) || x === site));
  const out: Source = { label: 'Hébergée par le site', url: searchUrl(`"${fam.name}" font`) };
  if (external.length) out.label = external[0];
  else if (!urls.length) out.label = 'Chargée par le site';
  else if (hosts.every((x) => x === 'data:')) out.label = 'Intégrée au CSS du site';
  return out;
}

// ---------- Feuilles de style d'autres domaines ----------
function pickUrl(src: string, base: string): string {
  const rank = (fmt: string, url: string) => {
    const f = (fmt || /\.(woff2|woff|otf|ttf)(?:[?#]|$)/i.exec(url)?.[1] || '').toLowerCase().replace('-variations', '');
    const i = ['woff2', 'woff', 'opentype', 'otf', 'truetype', 'ttf'].indexOf(f);
    return i < 0 ? 9 : i;
  };
  let best = '';
  let bestRank = 99;
  for (const m of src.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)\s*(?:format\(\s*['"]?([\w-]+)['"]?\s*\))?/g)) {
    const r = rank(m[3] ?? '', m[2]);
    if (m[2] && r < bestRank) {
      bestRank = r;
      best = m[2];
    }
  }
  if (!best || best.startsWith('data:')) return best;
  try {
    return new URL(best, base).href;
  } catch {
    return '';
  }
}

function parseFontFaces(css: string, base: string): { faces: TypoFace[]; imports: string[] } {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const faces: TypoFace[] = [];
  for (const m of clean.matchAll(/@font-face\s*\{((?:url\([^)]*\)|[^}])*)\}/gi)) {
    const body = m[1];
    const get = (p: string) => (new RegExp(`(?:^|[;{\\s])${p}\\s*:\\s*((?:url\\([^)]*\\)|[^;])+)`, 'i').exec(body)?.[1] ?? '').trim();
    const family = get('font-family').replace(/^['"]|['"]$/g, '').trim();
    if (!family) continue;
    faces.push({ family, weight: get('font-weight') || '400', style: get('font-style') || 'normal', url: pickUrl(get('src'), base), range: get('unicode-range') });
  }
  const imports: string[] = [];
  for (const m of clean.matchAll(/@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1/gi)) {
    try {
      imports.push(new URL(m[2], base).href);
    } catch {
      /* lien invalide */
    }
  }
  return { faces, imports };
}

async function fetchText(url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit' });
    if (!res.ok) return '';
    const text = await res.text();
    return text.length > 3_000_000 ? '' : text;
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function crossOriginFaces(sheets: string[]): Promise<TypoFace[]> {
  const queue = [...new Set(sheets)].filter((u) => /^https?:/.test(u));
  const done = new Set<string>();
  const out: TypoFace[] = [];
  while (queue.length && done.size < 20) {
    const batch = queue.splice(0, 6).filter((u) => !done.has(u));
    batch.forEach((u) => done.add(u));
    const parsed = await Promise.all(batch.map(async (u) => parseFontFaces(await fetchText(u), u)));
    for (const p of parsed) {
      out.push(...p.faces);
      queue.push(...p.imports.filter((u) => !done.has(u)));
    }
  }
  return out;
}

// ---------- Fichier de police pour les aperçus ----------
/** Exécuté dans la page : certaines polices (Adobe Fonts…) ne se lisent que depuis le site qui les a achetées. */
async function fetchFontInPage(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!buf.length || buf.length > 8_000_000) return null;
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  } catch {
    return null;
  }
}

function coversLatin(range: string): boolean {
  if (!range.trim()) return true;
  return range.split(',').some((part) => {
    const m = /u\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(part.trim());
    if (!m) return false;
    const lo = parseInt(m[1].replace(/\?/g, '0'), 16);
    const hi = m[2] ? parseInt(m[2], 16) : parseInt(m[1].replace(/\?/g, 'f'), 16);
    return lo <= 0x61 && hi >= 0x61;
  });
}

function weightRange(w: string): [number, number] {
  const k = w.trim().toLowerCase();
  if (k === 'bold') return [700, 700];
  if (k === 'normal' || !k) return [400, 400];
  const nums = k.split(/\s+/).map(Number).filter((n) => !Number.isNaN(n));
  if (!nums.length) return [400, 400];
  return [nums[0], nums[1] ?? nums[0]];
}

function faceFor(fam: Family, weight: number, italic: boolean): TypoFace | undefined {
  const withUrl = fam.faces.filter((f) => f.url);
  const latin = withUrl.filter((f) => coversLatin(f.range));
  const pool = latin.length ? latin : withUrl;
  let best: TypoFace | undefined;
  let bestScore = Infinity;
  for (const f of pool) {
    const [lo, hi] = weightRange(f.weight);
    const isItalic = /italic|oblique/i.test(f.style);
    const score = (isItalic !== italic ? 10000 : 0) + (weight < lo ? lo - weight : weight > hi ? weight - hi : 0);
    if (score < bestScore) {
      bestScore = score;
      best = f;
    }
  }
  return best;
}

export function mountFonts(root: HTMLElement) {
  let families: Family[] = [];
  let analyzing = false;
  /** Feuilles de style d'autres domaines en cours de lecture : fichiers de police pas encore connus. */
  let sheetsPending = false;
  let scanId = 0;
  let tabId: number | null = null;
  let pageInfo = { title: '', host: '' };
  let text = DEFAULT_TEXT;
  try {
    text = localStorage.getItem(TEXT_KEY) || DEFAULT_TEXT;
  } catch {
    /* stockage indisponible */
  }
  const open = new Set<string>();
  const showAll = new Set<string>();
  const testers = new Map<string, Tester>();
  const added: FontFace[] = [];
  const loading = new Map<string, Promise<boolean>>();

  // ---------- En-tête ----------
  const title = h('div', { class: 'grab-page__title' });
  const host = h('div', { class: 'grab-page__host muted' });
  const scanBtn = h('button', { type: 'button', class: 'btn btn--primary btn--sm' }, icon('refresh', 14), h('span', {}, 'Analyser la page'));
  scanBtn.addEventListener('click', () => scan());
  const head = h('section', { class: 'card grab-page' }, h('div', { class: 'grab-page__info' }, title, host), scanBtn);

  // ---------- Inspecteur ----------
  const inspectTitle = h('strong', {});
  const inspectSub = h('span', {});
  const inspectBtn = h(
    'button',
    { type: 'button', class: 'pick-btn typo-inspect' },
    h('span', { class: 'pick-btn__icon' }, icon('type', 22)),
    h('span', { class: 'pick-btn__text' }, inspectTitle, inspectSub),
    h('kbd', { class: 'pick-btn__kbd' }, 'I'),
  );
  inspectBtn.addEventListener('click', () => (inspecting ? stopInspect() : startInspect()));

  // ---------- Liste ----------
  const summary = h('div', { class: 'typo-summary__text' });
  const copyAllBtn = h('button', { type: 'button', class: 'btn btn--ghost btn--sm' }, icon('copy', 14), 'Copier la liste');
  copyAllBtn.addEventListener('click', async () => {
    const lines = families.map((f) => {
      const variants = variantsOf(f).map((v) => variantLabel(v.weight, v.italic)).join(', ');
      return `${f.name} — ${f.source.label}${f.source.free ? ' (gratuite)' : ''} — ${variants}`;
    });
    if (await copyText([`Typos — ${pageInfo.host}`, ...lines].join('\n'))) toast('Liste des typos copiée', 'success', 2000);
  });
  const summaryRow = h('div', { class: 'row typo-summary' }, summary, h('span', { class: 'spacer' }), copyAllBtn);
  const list = h('div', { class: 'typo-list' });
  const emptyMsg = h('div', { class: 'grab-empty muted' });

  root.append(head, inspectBtn, summaryRow, list, emptyMsg);

  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id || !tab.url || !/^(https?|file):/.test(tab.url)) throw new Error('Ouvre une page web (les pages internes du navigateur ne sont pas analysables)');
    return tab as chrome.tabs.Tab & { id: number; url: string };
  }

  // ---------- Analyse ----------
  async function scan(): Promise<boolean> {
    if (analyzing) return false;
    analyzing = true;
    scanBtn.disabled = true;
    const id = ++scanId;
    emptyMsg.textContent = 'Analyse en cours…';
    emptyMsg.hidden = false;
    let ok = false;
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (!tab?.id) throw new Error('Aucun onglet actif');
      tabId = tab.id;
      pageInfo = { title: tab.title ?? '', host: tab.url ? hostOf(tab.url) : '' };
      title.textContent = pageInfo.title || 'Page sans titre';
      host.textContent = pageInfo.host;
      const results = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: typoAgent, args: ['collect'] });
      const scans = results.map((r) => r.result as TypoScan | null).filter((r): r is TypoScan => !!r && Array.isArray(r.styles));
      resetPreviews();
      families = buildFamilies(scans);
      emptyMsg.textContent = families.length ? '' : 'Aucun texte trouvé sur cette page.';
      ok = true;
      // Google Fonts, Adobe Fonts… : leurs feuilles de style ne sont lisibles que par l'extension.
      const sheets = scans.flatMap((s) => s.sheets);
      sheetsPending = sheets.length > 0;
      if (sheetsPending) {
        crossOriginFaces(sheets).then((faces) => {
          if (id !== scanId) return;
          sheetsPending = false;
          attachFaces(faces);
          render();
        });
      }
    } catch (e) {
      families = [];
      const msg = e instanceof Error ? e.message : String(e);
      emptyMsg.textContent = /cannot be scripted|Cannot access|chrome:\/\/|extensions gallery/i.test(msg)
        ? "Chrome ne permet pas d'analyser cette page (pages internes, Chrome Web Store…)."
        : `Analyse impossible : ${msg}`;
    } finally {
      analyzing = false;
      scanBtn.disabled = false;
      render();
    }
    return ok;
  }

  function buildFamilies(scans: TypoScan[]): Family[] {
    const map = new Map<string, Family>();
    const styleMap = new Map<string, TypoStyle>();
    for (const s of scans.flatMap((x) => x.styles)) {
      const k = styleKey(s);
      const prev = styleMap.get(k);
      if (prev) {
        prev.chars += s.chars;
        prev.count += s.count;
      } else styleMap.set(k, { ...s });
    }
    for (const s of styleMap.values()) {
      const key = s.family.toLowerCase();
      let fam = map.get(key);
      if (!fam) {
        const name = prettyName(s.family, s.kind);
        fam = { key, raw: s.family, name, kind: s.kind, icons: ICON_FONT.test(s.family) || ICON_FONT.test(name), styles: [], chars: 0, faces: [], source: { label: '' }, alias: `kotak-typo-${scanId}-${map.size}`, previewFailed: false };
        map.set(key, fam);
      }
      fam.styles.push(s);
      fam.chars += s.chars;
    }
    const out = [...map.values()];
    out.forEach((f) => f.styles.sort((a, b) => b.size - a.size || b.chars - a.chars));
    // Les polices d'icônes à la fin, le reste par quantité de texte.
    out.sort((a, b) => Number(a.icons) - Number(b.icons) || b.chars - a.chars);
    families = out;
    attachFaces(scans.flatMap((s) => s.faces));
    return out;
  }

  function attachFaces(faces: TypoFace[]) {
    for (const fam of families) {
      const seen = new Set(fam.faces.map((f) => `${f.url}|${f.weight}|${f.style}`));
      for (const f of faces) {
        if (f.family.toLowerCase() !== fam.key) continue;
        const k = `${f.url}|${f.weight}|${f.style}`;
        if (seen.has(k)) continue;
        seen.add(k);
        fam.faces.push(f);
        fam.previewFailed = false;
      }
      fam.source = classify(fam, pageInfo.host);
    }
  }

  // ---------- Aperçus : la police est chargée dans le panneau ----------
  function resetPreviews() {
    added.forEach((f) => document.fonts.delete(f));
    added.length = 0;
    loading.clear();
  }

  async function fontBytes(url: string): Promise<ArrayBuffer | null> {
    try {
      const res = await fetch(url, { credentials: 'omit' });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength) return buf;
      }
    } catch {
      /* domaine protégé : on passe par la page */
    }
    if (tabId === null || url.startsWith('data:')) return null;
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: fetchFontInPage, args: [url] });
      const b64 = r?.result as string | null;
      if (!b64) return null;
      return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
    } catch {
      return null;
    }
  }

  /** Charge la variante la plus proche ; rend false si aucun aperçu n'est possible. */
  function ensureFace(fam: Family, weight: number, italic: boolean): Promise<boolean> {
    if (fam.kind !== 'web') return Promise.resolve(true);
    const face = faceFor(fam, weight, italic);
    if (!face) return Promise.resolve(false);
    const k = `${fam.alias}|${face.url}|${face.weight}|${face.style}`;
    let p = loading.get(k);
    if (!p) {
      const id = scanId;
      p = (async () => {
        const buf = await fontBytes(face.url);
        if (!buf || id !== scanId) return false;
        let ff: FontFace;
        try {
          ff = new FontFace(fam.alias, buf, { weight: face.weight, style: /italic|oblique/i.test(face.style) ? 'italic' : 'normal' });
        } catch {
          ff = new FontFace(fam.alias, buf);
        }
        await ff.load();
        if (id !== scanId) return false;
        document.fonts.add(ff);
        added.push(ff);
        return true;
      })().catch(() => false);
      loading.set(k, p);
    }
    return p;
  }

  function preview(fam: Family, weight: number, italic: boolean, el: HTMLElement) {
    if (fam.kind === 'generic') el.style.fontFamily = fam.raw;
    else if (fam.kind === 'local') el.style.fontFamily = `"${fam.raw}", var(--font)`;
    else el.style.fontFamily = `"${fam.alias}", "${fam.raw}", var(--font)`;
    el.style.fontWeight = String(weight);
    el.style.fontStyle = italic ? 'italic' : 'normal';
    if (fam.kind !== 'web') return;
    el.classList.add('is-loading');
    ensureFace(fam, weight, italic).then((ok) => {
      el.classList.remove('is-loading');
      if (!ok && !fam.previewFailed && !sheetsPending) {
        fam.previewFailed = true;
        if (open.has(fam.key)) render();
      }
    });
  }

  // ---------- Rendu ----------
  function variantsOf(fam: Family): { weight: number; italic: boolean; chars: number }[] {
    const m = new Map<string, { weight: number; italic: boolean; chars: number }>();
    for (const s of fam.styles) {
      const k = `${s.weight}|${s.style}`;
      const v = m.get(k) ?? { weight: s.weight, italic: s.style === 'italic', chars: 0 };
      v.chars += s.chars;
      m.set(k, v);
    }
    return [...m.values()].sort((a, b) => a.weight - b.weight || Number(a.italic) - Number(b.italic));
  }

  function mainVariant(fam: Family) {
    return variantsOf(fam).sort((a, b) => b.chars - a.chars)[0] ?? { weight: 400, italic: false, chars: 0 };
  }

  function testerOf(fam: Family): Tester {
    let t = testers.get(fam.key);
    if (!t) {
      const v = mainVariant(fam);
      t = { size: 40, weight: v.weight, italic: v.italic };
      testers.set(fam.key, t);
    }
    return t;
  }

  function render() {
    const total = families.reduce((n, f) => n + f.chars, 0) || 1;
    const nStyles = families.reduce((n, f) => n + f.styles.length, 0);
    const nText = families.filter((f) => !f.icons).length;
    summary.replaceChildren(h('strong', {}, `${nText} typo${nText > 1 ? 's' : ''}`), h('span', { class: 'muted' }, ` · ${nStyles} style${nStyles > 1 ? 's' : ''} de texte`));
    summaryRow.hidden = families.length === 0;
    list.replaceChildren(...families.map((f) => familyCard(f, total)));
    emptyMsg.hidden = !emptyMsg.textContent || families.length > 0;
  }

  function familyCard(fam: Family, total: number): HTMLElement {
    const isOpen = open.has(fam.key);
    const main = mainVariant(fam);
    const aa = h('div', { class: 'typo-card__aa', 'aria-hidden': 'true' }, 'Aa');
    const name = h('div', { class: 'typo-card__name' }, fam.name);
    preview(fam, main.weight, main.italic, aa);
    preview(fam, main.weight, main.italic, name);
    const pct = Math.round((fam.chars / total) * 100);
    const meta = h(
      'div',
      { class: 'typo-card__meta' },
      h('span', { class: `typo-badge${fam.kind === 'web' && !fam.icons ? ' typo-badge--web' : ''}`, title: fam.source.hint ?? '' }, fam.source.label),
      fam.source.free ? h('span', { class: 'typo-badge typo-badge--free' }, 'Gratuite') : null,
      h('span', { class: 'muted' }, `${pct < 1 ? '< 1' : pct} % du texte`),
    );
    const variants = h('div', { class: 'typo-card__variants' }, variantsOf(fam).map((v) => h('span', { class: 'typo-variant' }, variantLabel(v.weight, v.italic))));
    const headEl = h(
      'div',
      { class: 'typo-card__head', role: 'button', tabindex: 0, 'aria-expanded': String(isOpen) },
      aa,
      h('div', { class: 'typo-card__info' }, name, meta, variants),
      h('span', { class: 'typo-card__chev' }, icon('chevron', 14)),
    );
    const toggle = () => {
      if (open.has(fam.key)) open.delete(fam.key);
      else open.add(fam.key);
      render();
    };
    headEl.addEventListener('click', toggle);
    headEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
    const card = h('section', { class: `card typo-card${isOpen ? ' is-open' : ''}${fam.icons ? ' is-icons' : ''}`, 'data-family': fam.key }, headEl);
    if (isOpen) card.append(familyBody(fam));
    return card;
  }

  function familyBody(fam: Family): HTMLElement {
    const t = testerOf(fam);

    // Essai avec son propre texte (on écrit directement dans l'aperçu).
    const specimen = h('div', { class: 'typo-test__text', contenteditable: 'plaintext-only', spellcheck: 'false', 'data-placeholder': 'Tape ton texte…' });
    specimen.textContent = text;
    specimen.style.fontSize = `${t.size}px`;
    preview(fam, t.weight, t.italic, specimen);
    specimen.addEventListener('input', () => {
      text = specimen.textContent ?? '';
      try {
        localStorage.setItem(TEXT_KEY, text);
      } catch {
        /* sans conséquence */
      }
    });
    const sizeVal = h('span', { class: 'typo-test__size mono' }, `${t.size} px`);
    const range = h('input', { type: 'range', class: 'range', min: 12, max: 120, step: 1, value: t.size, 'aria-label': 'Taille' });
    range.addEventListener('input', () => {
      t.size = Number(range.value);
      specimen.style.fontSize = `${t.size}px`;
      sizeVal.textContent = `${t.size} px`;
    });
    const chips = h(
      'div',
      { class: 'chips' },
      variantsOf(fam).map((v) =>
        h(
          'button',
          {
            type: 'button',
            class: `chip${v.weight === t.weight && v.italic === t.italic ? ' is-on' : ''}`,
            onclick: (e: Event) => {
              t.weight = v.weight;
              t.italic = v.italic;
              chips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('is-on', c === e.currentTarget));
              preview(fam, t.weight, t.italic, specimen);
            },
          },
          variantLabel(v.weight, v.italic),
        ),
      ),
    );
    const tester = h(
      'div',
      { class: 'typo-test' },
      specimen,
      chips,
      h('div', { class: 'row typo-test__row' }, h('span', { class: 'field__hint' }, 'Taille'), range, sizeVal),
      fam.previewFailed && fam.kind === 'web' ? h('p', { class: 'note' }, icon('alert', 12), " Aperçu indisponible : le fichier de cette police n'est pas lisible.") : null,
    );

    // Actions
    const copyName = h('button', { type: 'button', class: 'btn btn--ghost btn--sm' }, icon('copy', 14), 'Nom');
    copyName.addEventListener('click', async () => {
      if (await copyText(fam.name)) toast(`${fam.name} copié`, 'success', 1600);
    });
    const showBtn = h('button', { type: 'button', class: 'btn btn--ghost btn--sm', title: 'Entoure les textes de cette police dans la page' }, icon('grab', 14), 'Montrer');
    showBtn.addEventListener('click', () => highlight(fam));
    const actions = h('div', { class: 'row typo-actions' }, copyName, showBtn, h('span', { class: 'spacer' }));
    if (fam.source.url) {
      const label = fam.source.free ? fam.source.label : 'Chercher';
      const link = h('button', { type: 'button', class: 'btn btn--primary btn--sm', title: fam.source.url }, icon('external', 14), label);
      link.addEventListener('click', () => chrome.tabs.create({ url: fam.source.url! }));
      actions.append(link);
    }

    // Styles de texte (taille, interlignage, approche, couleur…)
    const all = showAll.has(fam.key);
    const rows = (all ? fam.styles : fam.styles.slice(0, MAX_STYLES)).map((s) => styleRow(fam, s));
    const styles = h('div', { class: 'typo-styles' }, h('div', { class: 'section__title typo-styles__title' }, `Styles utilisés · ${fam.styles.length}`), rows);
    if (!all && fam.styles.length > MAX_STYLES) {
      const more = h('button', { type: 'button', class: 'btn btn--ghost btn--sm typo-more' }, `Voir les ${fam.styles.length - MAX_STYLES} autres`);
      more.addEventListener('click', () => {
        showAll.add(fam.key);
        render();
      });
      styles.append(more);
    }

    return h('div', { class: 'typo-card__body' }, tester, actions, styles);
  }

  function styleRow(fam: Family, s: TypoStyle): HTMLElement {
    const sample = h('div', { class: 'typo-style__sample' }, s.sample || fam.name);
    sample.style.fontSize = `${Math.min(s.size, 30)}px`;
    if (s.letterSpacing) sample.style.letterSpacing = `${s.letterSpacing / s.size}em`;
    if (s.transform) sample.style.textTransform = s.transform;
    preview(fam, s.weight, s.style === 'italic', sample);
    const sw = h('button', { type: 'button', class: 'typo-style__sw', title: `Copier ${s.color}` });
    sw.style.background = `#${s.color}`;
    sw.addEventListener('click', async () => {
      if (await copyText(s.color)) toast(`${s.color} copié`, 'success', 1600);
    });
    const parts = [
      `${num(s.size)} px`,
      `interl. ${s.lineHeight ? `${num(s.lineHeight)} px` : 'auto'}`,
      variantLabel(s.weight, s.style === 'italic'),
      s.letterSpacing ? `approche ${num(s.letterSpacing)} px (Ps ${psTracking(s.letterSpacing, s.size)})` : '',
      s.transform === 'uppercase' ? 'capitales' : s.transform,
    ].filter(Boolean);
    const copyCss = h('button', { type: 'button', class: 'icon-btn icon-btn--sm', title: 'Copier le CSS' }, icon('copy', 13));
    copyCss.addEventListener('click', async () => {
      const css = [
        `font-family: ${s.stack};`,
        `font-size: ${s.size}px;`,
        `font-weight: ${s.weight};`,
        s.style === 'italic' ? 'font-style: italic;' : '',
        `line-height: ${s.lineHeight ? `${s.lineHeight}px` : 'normal'};`,
        s.letterSpacing ? `letter-spacing: ${s.letterSpacing}px;` : '',
        s.transform ? `text-transform: ${s.transform};` : '',
        `color: #${s.color};`,
      ].filter(Boolean);
      if (await copyText(css.join('\n'))) toast('CSS copié', 'success', 1600);
    });
    return h(
      'div',
      { class: 'typo-style', 'data-style': styleKey(s) },
      sample,
      h(
        'div',
        { class: 'typo-style__meta' },
        h('span', { class: 'typo-style__tag' }, s.tag),
        h('span', { class: 'typo-style__specs' }, parts.join(' · ')),
        h('span', { class: 'spacer' }),
        sw,
        h('span', { class: 'mono muted' }, s.color),
        copyCss,
      ),
    );
  }

  async function highlight(fam: Family) {
    if (tabId === null) return;
    try {
      const results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: typoAgent, args: ['highlight', fam.raw] });
      const n = results.reduce((sum, r) => sum + (typeof r.result === 'number' ? r.result : 0), 0);
      if (!n) toast('Aucun texte visible dans cette police pour le moment', 'info', 3000);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
  }

  // ---------- Inspecteur (connexion avec la page) ----------
  let inspecting = false;
  const ports = new Set<chrome.runtime.Port>();

  function renderInspect() {
    inspectBtn.classList.toggle('is-on', inspecting);
    inspectTitle.textContent = inspecting ? 'Inspection en cours' : 'Inspecter le texte';
    inspectSub.textContent = inspecting ? 'Survole la page · clic sur un texte pour l’ouvrir ici · Échap pour arrêter' : 'Survole un texte de la page pour voir sa typo, sa taille, son interlignage';
  }

  async function startInspect() {
    try {
      const tab = await activeTab();
      if (tab.id !== tabId || !families.length) await scan();
      inspecting = true;
      renderInspect();
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: typoAgent, args: ['inspect'] });
    } catch (e) {
      stopInspect();
      const msg = e instanceof Error ? e.message : String(e);
      toast(/cannot be scripted|Cannot access|chrome:\/\//i.test(msg) ? "Chrome ne permet pas d'inspecter cette page" : msg, 'error', 5000);
    }
  }

  function stopInspect() {
    inspecting = false;
    ports.forEach((p) => p.disconnect());
    ports.clear();
    renderInspect();
  }

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'kotak-typo') return;
    if (!inspecting) {
      port.disconnect();
      return;
    }
    ports.add(port);
    port.onMessage.addListener((msg: { type?: string; pick?: TypoPick }) => {
      if (msg?.type === 'pick' && msg.pick) onPick(msg.pick);
      else if (msg?.type === 'off') stopInspect();
    });
    port.onDisconnect.addListener(() => {
      ports.delete(port);
      // Page rechargée ou fermée : plus aucun cadre n'inspecte.
      if (!ports.size && inspecting) {
        inspecting = false;
        renderInspect();
      }
    });
  });

  async function onPick(p: TypoPick) {
    if (currentModule() !== 'fonts') showModule('fonts');
    let fam = families.find((f) => f.key === p.family.toLowerCase());
    if (!fam) {
      await scan();
      fam = families.find((f) => f.key === p.family.toLowerCase());
    }
    if (!fam) return;
    open.add(fam.key);
    const t = testerOf(fam);
    t.weight = p.weight;
    t.italic = p.style === 'italic';
    const key = styleKey(p);
    if (fam.styles.findIndex((s) => styleKey(s) === key) >= MAX_STYLES) showAll.add(fam.key);
    render();
    const card = list.querySelector<HTMLElement>(`[data-family="${CSS.escape(fam.key)}"]`);
    const row = card?.querySelector<HTMLElement>(`[data-style="${CSS.escape(key)}"]`);
    (row ?? card)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (row) {
      row.classList.add('is-flash');
      setTimeout(() => row.classList.remove('is-flash'), 1600);
    }
  }

  document.addEventListener('keydown', (e) => {
    if (currentModule() !== 'fonts' || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) return;
    if (e.key === 'i' || e.key === 'I') {
      e.preventDefault();
      if (inspecting) stopInspect();
      else startInspect();
    }
  });

  // Analyse automatique à l'ouverture du module et au changement d'onglet / de page.
  onModuleChange((m) => {
    if (m === 'fonts' && !families.length && !analyzing) scan();
  });
  chrome.tabs.onActivated.addListener(() => {
    if (inspecting) stopInspect();
    if (currentModule() === 'fonts') scan();
  });
  chrome.tabs.onUpdated.addListener((_id, info, tab) => {
    if (currentModule() === 'fonts' && info.status === 'complete' && tab.active) scan();
  });

  emptyMsg.textContent = 'Ouvre une page web puis clique sur « Analyser la page ».';
  renderInspect();
  render();
}
