import { h, icon, type IconName } from './dom';

export type ModuleId = 'convert' | 'colors' | 'fonts' | 'grab' | 'media';

interface Tab {
  label: string;
  icon: IconName;
  /** Un onglet regroupe un ou plusieurs modules (Style : couleurs et typo). */
  modules: ModuleId[];
}

const TABS: Tab[] = [
  { label: 'Convertir', icon: 'convert', modules: ['convert'] },
  { label: 'Style', icon: 'pipette', modules: ['colors', 'fonts'] },
  { label: 'Scrap', icon: 'grab', modules: ['grab'] },
  { label: 'Lien', icon: 'link', modules: ['media'] },
];

const STYLE: { id: ModuleId; label: string; icon: IconName }[] = [
  { id: 'colors', label: 'Couleurs', icon: 'pipette' },
  { id: 'fonts', label: 'Typo', icon: 'type' },
];

const KEY = 'kotak.module';
const listeners = new Set<(m: ModuleId) => void>();
let current: ModuleId = 'convert';
/** Dernier côté ouvert dans Style : on y revient en cliquant sur l'onglet. */
let lastStyle: ModuleId = 'colors';
let tabButtons: HTMLButtonElement[] = [];
let styleButtons: HTMLButtonElement[] = [];
let styleBar: HTMLElement | null = null;

export function currentModule(): ModuleId {
  return current;
}

export function onModuleChange(fn: (m: ModuleId) => void) {
  listeners.add(fn);
}

export function showModule(id: ModuleId) {
  current = id;
  document.querySelectorAll<HTMLElement>('.module').forEach((el) => (el.hidden = el.dataset.module !== id));
  const isStyle = id === 'colors' || id === 'fonts';
  if (isStyle) lastStyle = id;
  if (styleBar) styleBar.hidden = !isStyle;
  const mark = (b: HTMLButtonElement, on: boolean) => {
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-selected', String(on));
  };
  tabButtons.forEach((b, i) => mark(b, TABS[i].modules.includes(id)));
  styleButtons.forEach((b, i) => mark(b, STYLE[i].id === id));
  document.body.dataset.module = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* stockage indisponible : sans conséquence */
  }
  listeners.forEach((fn) => fn(id));
  window.scrollTo(0, 0);
}

export function mountNav(root: HTMLElement, styleRoot: HTMLElement) {
  tabButtons = TABS.map((t) =>
    h('button', { type: 'button', class: 'tab', role: 'tab', onclick: () => showModule(t.modules.length > 1 ? lastStyle : t.modules[0]) }, icon(t.icon, 16), h('span', {}, t.label)),
  );
  root.append(...tabButtons);
  styleButtons = STYLE.map((m) =>
    h('button', { type: 'button', class: 'seg__btn', role: 'tab', onclick: () => showModule(m.id) }, icon(m.icon, 15), h('span', {}, m.label)),
  );
  styleBar = styleRoot;
  styleRoot.append(h('div', { class: 'seg seg--main', role: 'tablist', 'aria-label': 'Style' }, styleButtons));

  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    /* idem */
  }
  // L'ancien onglet Musique vit maintenant dans Lien.
  if (saved === 'music') saved = 'media';
  showModule(TABS.flatMap((t) => t.modules).find((m) => m === saved) ?? 'convert');
}
