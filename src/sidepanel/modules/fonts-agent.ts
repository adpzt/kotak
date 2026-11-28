// Fonction injectée dans la page analysée (chrome.scripting.executeScript) pour le module Typo.
// Elle doit être autonome : aucune variable extérieure, aucun import.
// Ses outils restent en mémoire dans la page (monde isolé de l'extension) entre deux appels.

export interface TypoStyle {
  /** Nom CSS de la police réellement affichée (la première disponible de la pile). */
  family: string;
  /** web : fournie par le site ; local : installée sur l'ordinateur ; generic : police système / par défaut. */
  kind: 'web' | 'local' | 'generic';
  /** Pile font-family complète, telle qu'écrite dans le CSS. */
  stack: string;
  weight: number;
  style: 'normal' | 'italic';
  size: number;
  /** Interlignage en px, 0 = automatique (« normal »). */
  lineHeight: number;
  /** Approche en px. */
  letterSpacing: number;
  transform: string;
  /** Couleur du texte, HEX sans #. */
  color: string;
  sample: string;
  tag: string;
  chars: number;
  count: number;
}

export type TypoPick = Omit<TypoStyle, 'chars' | 'count'>;

export interface TypoFace {
  family: string;
  weight: string;
  style: string;
  url: string;
  range: string;
}

export interface TypoScan {
  styles: TypoStyle[];
  faces: TypoFace[];
  /** Feuilles de style d'autres domaines (Google Fonts, Adobe Fonts…), illisibles depuis la page. */
  sheets: string[];
}

export type TypoCmd = 'collect' | 'inspect' | 'highlight';

export function typoAgent(cmd: TypoCmd, arg = ''): TypoScan | number | null {
  interface Agent {
    scan(): TypoScan;
    inspect(): void;
    highlight(family: string): number;
  }
  const w = window as unknown as { __kotakTypo?: Agent };
  w.__kotakTypo ??= setup();
  const agent = w.__kotakTypo;
  if (cmd === 'collect') return agent.scan();
  if (cmd === 'inspect') {
    agent.inspect();
    return 1;
  }
  if (cmd === 'highlight') return agent.highlight(arg);
  return null;

  function setup(): Agent {
    const mac = /Mac/i.test(navigator.platform);
    const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong']);
    // Alias de la police système, reconnus par Chrome sur Mac uniquement.
    if (mac) ['-apple-system', 'blinkmacsystemfont'].forEach((g) => GENERIC.add(g));
    const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE', 'HEAD', 'KOTAK-TYPO']);
    const norm = (s: string) => s.trim().replace(/^['"]|['"]$/g, '').trim();
    const round = (v: number) => Math.round(v * 100) / 100;
    const abs = (u: string, base: string) => {
      try {
        return new URL(u, base).href;
      } catch {
        return '';
      }
    };

    // ---------- Police réellement affichée ----------
    /** Familles déclarées par le site (@font-face) : true si au moins une variante est chargée. */
    function webFamilies(): Map<string, boolean> {
      const m = new Map<string, boolean>();
      document.fonts.forEach((f) => {
        const k = norm(f.family).toLowerCase();
        const ok = f.status === 'loaded' || f.status === 'loading';
        m.set(k, (m.get(k) ?? false) || ok);
      });
      return m;
    }

    // Police installée sur l'ordinateur ? On compare la largeur d'un texte avec et sans elle.
    const installedCache = new Map<string, boolean>();
    let measure: CanvasRenderingContext2D | null = null;
    function installed(fam: string): boolean {
      const k = fam.toLowerCase();
      const known = installedCache.get(k);
      if (known !== undefined) return known;
      measure ??= document.createElement('canvas').getContext('2d');
      let ok = false;
      if (measure) {
        const text = 'mmmmmmmmmmlliiWQ@#0123ÀéÂgy';
        for (const g of ['monospace', 'serif', 'sans-serif']) {
          measure.font = `72px ${g}`;
          const base = measure.measureText(text).width;
          measure.font = `72px "${fam.replace(/"/g, '')}", ${g}`;
          if (measure.measureText(text).width !== base) {
            ok = true;
            break;
          }
        }
      }
      installedCache.set(k, ok);
      return ok;
    }

    function resolve(stack: string, web: Map<string, boolean>): { family: string; kind: TypoStyle['kind'] } {
      for (const f of stack.split(',').map(norm).filter(Boolean)) {
        const k = f.toLowerCase();
        if (GENERIC.has(k)) return { family: f, kind: 'generic' };
        const st = web.get(k);
        if (st === true) return { family: f, kind: 'web' };
        if (st === false) continue; // déclarée mais pas chargée (erreur, sous-ensemble inutilisé…)
        if (installed(f)) return { family: f, kind: 'local' };
      }
      return { family: 'serif', kind: 'generic' }; // police par défaut du navigateur
    }

    // ---------- Couleur ----------
    const colorCache = new Map<string, string>();
    let px: CanvasRenderingContext2D | null = null;
    function hex(c: string): string {
      const known = colorCache.get(c);
      if (known) return known;
      const to2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
      let out = '000000';
      const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c);
      const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i.exec(c);
      if (rgb) out = to2(+rgb[1]) + to2(+rgb[2]) + to2(+rgb[3]);
      else if (srgb) out = to2(+srgb[1] * 255) + to2(+srgb[2] * 255) + to2(+srgb[3] * 255);
      else {
        // oklch(), lab()… : le navigateur fait la conversion en dessinant un pixel.
        px ??= (() => {
          const cv = document.createElement('canvas');
          cv.width = cv.height = 1;
          return cv.getContext('2d', { willReadFrequently: true });
        })();
        if (px) {
          px.clearRect(0, 0, 1, 1);
          px.fillStyle = '#000';
          px.fillStyle = c;
          px.fillRect(0, 0, 1, 1);
          const d = px.getImageData(0, 0, 1, 1).data;
          out = to2(d[0]) + to2(d[1]) + to2(d[2]);
        }
      }
      out = out.toUpperCase();
      colorCache.set(c, out);
      return out;
    }

    // ---------- Description d'un texte ----------
    function sampleOf(el: Element): string {
      const field = el as HTMLInputElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return (field.value || field.placeholder || '').trim().slice(0, 90);
      let own = '';
      el.childNodes.forEach((n) => {
        if (n.nodeType === 3) own += n.nodeValue;
      });
      own = own.replace(/\s+/g, ' ').trim();
      if (own.length < 24) {
        const all = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (all.length <= 140) own = all;
      }
      return own.slice(0, 90);
    }

    function describe(el: Element, web: Map<string, boolean>): TypoPick | null {
      const cs = getComputedStyle(el);
      const size = parseFloat(cs.fontSize) || 0;
      if (!size) return null;
      const { family, kind } = resolve(cs.fontFamily, web);
      return {
        family,
        kind,
        stack: cs.fontFamily,
        weight: parseInt(cs.fontWeight, 10) || 400,
        style: cs.fontStyle === 'normal' ? 'normal' : 'italic',
        size: round(size),
        lineHeight: cs.lineHeight === 'normal' ? 0 : round(parseFloat(cs.lineHeight) || 0),
        letterSpacing: cs.letterSpacing === 'normal' ? 0 : round(parseFloat(cs.letterSpacing) || 0),
        transform: cs.textTransform === 'none' ? '' : cs.textTransform,
        color: hex(cs.color),
        sample: sampleOf(el),
        tag: el.tagName.toLowerCase(),
      };
    }

    function visible(el: Element): boolean {
      const e = el as Element & { checkVisibility?: (o: object) => boolean };
      if (e.checkVisibility && !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    }

    /** Éléments qui portent du texte, avec leur nombre de caractères (Shadow DOM ouverts compris). */
    function textElements(): Map<Element, number> {
      const out = new Map<Element, number>();
      let budget = 60000;
      const walkRoot = (root: Node, depth: number) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node && budget > 0; node = walker.nextNode()) {
          budget--;
          const len = (node.nodeValue ?? '').replace(/\s+/g, '').length;
          const el = node.parentElement;
          if (!len || !el || SKIP.has(el.tagName)) continue;
          out.set(el, (out.get(el) ?? 0) + len);
        }
        if (depth > 4) return;
        (root as ParentNode).querySelectorAll?.('*').forEach((el) => {
          if (el.shadowRoot) walkRoot(el.shadowRoot, depth + 1);
        });
      };
      walkRoot(document.body ?? document.documentElement, 0);
      document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]), textarea, select').forEach((el) => {
        const f = el as HTMLInputElement;
        const v = (f.value || f.placeholder || '').trim();
        if (v) out.set(el, (out.get(el) ?? 0) + v.length);
      });
      return out;
    }

    // ---------- Fichiers de police déclarés (@font-face) ----------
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
      if (!best || (best.startsWith('data:') && best.length > 3_000_000)) return '';
      return best.startsWith('data:') ? best : abs(best, base);
    }

    function sources(): { faces: TypoFace[]; sheets: string[] } {
      const faces: TypoFace[] = [];
      const sheets = new Set<string>();
      const seen = new Set<CSSStyleSheet>();
      const walk = (rules: CSSRuleList, base: string, depth: number) => {
        for (const r of Array.from(rules)) {
          if (r instanceof CSSFontFaceRule) {
            const s = r.style;
            faces.push({
              family: norm(s.getPropertyValue('font-family')),
              weight: s.getPropertyValue('font-weight') || '400',
              style: s.getPropertyValue('font-style') || 'normal',
              url: pickUrl(s.getPropertyValue('src'), base),
              range: s.getPropertyValue('unicode-range'),
            });
          } else if (r instanceof CSSImportRule) {
            if (r.styleSheet) sheet(r.styleSheet, abs(r.href, base), depth + 1);
          } else if ('cssRules' in r && depth < 8) {
            walk((r as CSSGroupingRule).cssRules, base, depth + 1);
          }
        }
      };
      const sheet = (s: CSSStyleSheet, href: string, depth: number) => {
        if (seen.has(s) || depth > 6) return;
        seen.add(s);
        let rules: CSSRuleList;
        try {
          rules = s.cssRules;
        } catch {
          if (s.href || href) sheets.add(s.href || href);
          return;
        }
        walk(rules, s.href || href || document.baseURI, depth);
      };
      Array.from(document.styleSheets).forEach((s) => sheet(s, '', 0));
      (document.adoptedStyleSheets ?? []).forEach((s) => sheet(s, '', 0));
      return { faces, sheets: [...sheets] };
    }

    // ---------- Analyse ----------
    function scan(): TypoScan {
      const web = webFamilies();
      const styles = new Map<string, TypoStyle>();
      for (const [el, chars] of textElements()) {
        if (!visible(el)) continue;
        const d = describe(el, web);
        if (!d) continue;
        const key = [d.family, d.weight, d.style, d.size, d.lineHeight, d.letterSpacing, d.transform, d.color].join('|');
        const prev = styles.get(key);
        if (!prev) styles.set(key, { ...d, chars, count: 1 });
        else {
          prev.chars += chars;
          prev.count++;
          if (prev.sample.length < 16 && d.sample.length > prev.sample.length) prev.sample = d.sample;
        }
      }
      return { styles: [...styles.values()], ...sources() };
    }

    // ---------- Mise en évidence dans la page ----------
    let lit: { el: HTMLElement; style: string | null }[] = [];
    let litTimer = 0;
    function unlight() {
      clearTimeout(litTimer);
      for (const { el, style } of lit) {
        if (style === null) el.removeAttribute('style');
        else el.setAttribute('style', style);
      }
      lit = [];
    }
    function highlight(family: string): number {
      unlight();
      const web = webFamilies();
      const want = family.toLowerCase();
      const found: HTMLElement[] = [];
      for (const el of textElements().keys()) {
        if (!(el instanceof HTMLElement) || !visible(el)) continue;
        if (resolve(getComputedStyle(el).fontFamily, web).family.toLowerCase() === want) found.push(el);
      }
      // Styles posés via le CSSOM : non bloqués par la politique de sécurité (CSP) des sites.
      for (const el of found.slice(0, 800)) {
        lit.push({ el, style: el.getAttribute('style') });
        el.style.setProperty('outline', '2px solid #8b72ff', 'important');
        el.style.setProperty('outline-offset', '2px', 'important');
        el.style.setProperty('background-color', 'rgb(139 114 255 / 0.14)', 'important');
      }
      const first = found.find((el) => {
        const r = el.getBoundingClientRect();
        return r.bottom > 0 && r.top < innerHeight;
      }) ?? found[0];
      first?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      litTimer = window.setTimeout(unlight, 4000);
      return found.length;
    }

    // ---------- Inspecteur au survol ----------
    const WEIGHT_NAMES: Record<number, string> = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };
    const pretty = (raw: string) => {
      let n = raw;
      const next = /^__(.+?)(?:_Fallback)?_[0-9a-f]{5,8}$/i.exec(n);
      if (next) n = next[1].replace(/_/g, ' ');
      if (/^[a-z0-9-]+$/.test(n) && n.includes('-')) n = n.split('-').map((p) => (p ? p[0].toUpperCase() + p.slice(1) : p)).join(' ');
      return n;
    };
    const num = (v: number) => String(round(v)).replace('.', ',');

    let inspector: { off(): void } | null = null;
    function inspect() {
      if (inspector) return;
      const port = chrome.runtime.connect({ name: 'kotak-typo' });
      const host = document.createElement('kotak-typo');
      host.style.cssText = 'all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;';
      const root = host.attachShadow({ mode: 'closed' });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`
        .box { position: fixed; display: none; border: 1.5px solid #8b72ff; border-radius: 3px; background: rgb(139 114 255 / 0.08); }
        .tip { position: fixed; display: none; min-width: 190px; max-width: 320px; overflow: hidden; border-radius: 12px; background: #15151b; color: #f3f3f7;
          font: 12px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif; -webkit-font-smoothing: antialiased;
          box-shadow: 0 12px 32px rgb(0 0 0 / 0.38), 0 0 0 1px rgb(255 255 255 / 0.09); }
        .bar { height: 3px; background: linear-gradient(90deg, #ff3b5c, #ff8a00, #ffd000, #22d07a, #00b8ff, #4b5cff, #c23bff); }
        .in { padding: 9px 12px 10px; }
        .name { font-size: 19px; line-height: 1.2; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 3px; }
        .line { color: #c9c9d4; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .muted { color: #8e8e9c; }
        .sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; box-shadow: 0 0 0 1px rgb(255 255 255 / 0.3); }
        .hint { margin-top: 7px; padding-top: 6px; border-top: 1px solid rgb(255 255 255 / 0.09); color: #8e8e9c; font-size: 11px; }
        .tip.is-sent .hint { color: #4ade80; }
      `);
      root.adoptedStyleSheets = [sheet];
      const box = document.createElement('div');
      box.className = 'box';
      const tip = document.createElement('div');
      tip.className = 'tip';
      const inner = document.createElement('div');
      inner.className = 'in';
      const bar = document.createElement('div');
      bar.className = 'bar';
      tip.append(bar, inner);
      root.append(box, tip);
      document.documentElement.append(host);

      let current: Element | null = null;
      let lastX = 0;
      let lastY = 0;
      let lastTarget: EventTarget | null = null;
      let raf = 0;
      let sentTimer = 0;

      const line = (...parts: (string | Node)[]) => {
        const d = document.createElement('div');
        d.className = 'line';
        d.append(...parts);
        return d;
      };
      const span = (cls: string, text: string) => {
        const s = document.createElement('span');
        s.className = cls;
        s.textContent = text;
        return s;
      };

      function textAt(x: number, y: number, fallback: EventTarget | null): Element | null {
        const r = document.caretRangeFromPoint?.(x, y);
        const node = r?.startContainer;
        if (node && node.nodeType === 3 && node.nodeValue?.trim() && node.parentElement && !SKIP.has(node.parentElement.tagName)) {
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const b of Array.from(range.getClientRects())) {
            if (x >= b.left - 1 && x <= b.right + 1 && y >= b.top - 1 && y <= b.bottom + 1) return node.parentElement;
          }
        }
        const el = fallback instanceof Element ? fallback : null;
        if (!el || SKIP.has(el.tagName)) return null;
        if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName)) return el;
        for (const c of Array.from(el.childNodes)) if (c.nodeType === 3 && c.nodeValue?.trim()) return el;
        return null;
      }

      function hide() {
        current = null;
        box.style.display = tip.style.display = 'none';
      }

      function update() {
        raf = 0;
        const el = textAt(lastX, lastY, lastTarget);
        if (!el) return hide();
        const d = describe(el, webFamilies());
        if (!d) return hide();
        if (el !== current) {
          tip.classList.remove('is-sent');
          clearTimeout(sentTimer);
        }
        current = el;
        const r = el.getBoundingClientRect();
        Object.assign(box.style, { display: 'block', left: `${r.left - 2}px`, top: `${r.top - 2}px`, width: `${r.width + 4}px`, height: `${r.height + 4}px` });

        const name = document.createElement('div');
        name.className = 'name';
        name.textContent = d.kind === 'generic' ? d.family : pretty(d.family);
        name.style.fontFamily = d.kind === 'generic' ? d.family : `"${d.family}", system-ui`;
        name.style.fontWeight = String(d.weight);
        name.style.fontStyle = d.style;
        const wname = WEIGHT_NAMES[Math.round(d.weight / 100) * 100] ?? '';
        const kindLabel = d.kind === 'web' ? 'police du site' : d.kind === 'local' ? "police de l'ordinateur" : 'police système';
        const rows: HTMLElement[] = [
          name,
          line(`${wname} ${d.weight}${d.style === 'italic' ? ' · Italique' : ''}`, span('muted', ` · ${kindLabel}`)),
          line(`${num(d.size)} px`, span('muted', ' / interligne '), d.lineHeight ? `${num(d.lineHeight)} px` : 'auto'),
        ];
        if (d.letterSpacing) rows.push(line(span('muted', 'Approche '), `${num(d.letterSpacing)} px`, span('muted', ` (Photoshop ${Math.round((d.letterSpacing / d.size) * 1000)})`)));
        const sw = span('sw', '');
        sw.style.background = `#${d.color}`;
        rows.push(line(sw, `#${d.color}`, span('muted', ` · <${d.tag}>${d.transform ? ` · ${d.transform}` : ''}`)));
        const hint = document.createElement('div');
        hint.className = 'hint';
        hint.textContent = tip.classList.contains('is-sent') ? 'Ouvert dans Kotak' : 'Clic : ouvrir dans Kotak · Échap : quitter';
        rows.push(hint);
        inner.replaceChildren(...rows);

        tip.style.display = 'block';
        const tw = tip.offsetWidth;
        const th = tip.offsetHeight;
        let x = lastX + 16;
        let y = lastY + 20;
        if (x + tw > innerWidth - 8) x = Math.max(8, lastX - tw - 12);
        if (y + th > innerHeight - 8) y = Math.max(8, lastY - th - 14);
        tip.style.left = `${x}px`;
        tip.style.top = `${y}px`;
      }

      const onMove = (e: MouseEvent) => {
        lastX = e.clientX;
        lastY = e.clientY;
        lastTarget = e.composedPath()[0] ?? e.target;
        if (!raf) raf = requestAnimationFrame(update);
      };
      const block = (e: Event) => {
        if (!current) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      };
      const onClick = (e: MouseEvent) => {
        if (!current) return;
        block(e);
        const d = describe(current, webFamilies());
        if (!d) return;
        try {
          port.postMessage({ type: 'pick', pick: d });
        } catch {
          return off();
        }
        tip.classList.add('is-sent');
        const hint = inner.querySelector('.hint');
        if (hint) hint.textContent = 'Ouvert dans Kotak';
        clearTimeout(sentTimer);
        sentTimer = window.setTimeout(() => tip.classList.remove('is-sent'), 1800);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        try {
          port.postMessage({ type: 'off' });
        } catch {
          /* panneau fermé */
        }
        off();
      };
      const onScroll = () => {
        if (current) hide();
      };

      const opts = { capture: true };
      window.addEventListener('mousemove', onMove, opts);
      window.addEventListener('click', onClick, opts);
      for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'dblclick']) window.addEventListener(t, block, opts);
      window.addEventListener('keydown', onKey, opts);
      window.addEventListener('scroll', onScroll, { capture: true, passive: true });

      function off() {
        if (!inspector) return;
        inspector = null;
        window.removeEventListener('mousemove', onMove, opts);
        window.removeEventListener('click', onClick, opts);
        for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'dblclick']) window.removeEventListener(t, block, opts);
        window.removeEventListener('keydown', onKey, opts);
        window.removeEventListener('scroll', onScroll, { capture: true });
        cancelAnimationFrame(raf);
        clearTimeout(sentTimer);
        host.remove();
        try {
          port.disconnect();
        } catch {
          /* déjà fermé */
        }
      }
      // Le panneau coupe l'inspection en fermant la connexion (bouton, panneau fermé, autre onglet).
      port.onDisconnect.addListener(off);
      inspector = { off };
    }

    return { scan, inspect, highlight };
  }
}
