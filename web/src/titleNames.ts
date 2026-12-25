// The pages say the 店長's / 主管's names instead of the titles. The page code
// keeps writing 店長 / 主管 (as does the server, in labels and messages); a
// watcher rewrites the text as it lands on the page. What people type is left
// alone in form fields; the names come from the server (viewer.titles).
import { NO_NAMES, personalize, type TitleNames } from '../../src/app/titleNames';

let names: TitleNames = NO_NAMES;
let observer: MutationObserver | null = null;

const TITLE = /店長|主管/;
const SHOWN_ATTRIBUTES = ['placeholder', 'title', 'aria-label', 'alt'];
/** Text inside these is data being edited or code, not something shown. */
const SKIP = new Set(['TEXTAREA', 'SCRIPT', 'STYLE']);
/** On an element whose text names the roles, not the two people (店長、主管說明 in the menu): its titles stay. */
export const KEEP_TITLES = 'data-keep-titles';

/**
 * What this module last wrote, per node and attribute: a name may itself
 * contain a title (e.g. 示範主管), so text already rewritten is not rewritten
 * again (that would loop through the watcher).
 */
const written = new WeakMap<Node, Map<string, string>>();

function rewrite(node: Node, key: string, value: string, set: (v: string) => void): void {
  if (!TITLE.test(value) || written.get(node)?.get(key) === value) return;
  const next = personalize(value, names);
  if (!written.has(node)) written.set(node, new Map());
  written.get(node)!.set(key, next);
  if (next !== value) set(next);
}

function fixText(node: Text): void {
  const parent = node.parentElement;
  if (!parent || SKIP.has(parent.tagName) || parent.isContentEditable || parent.hasAttribute(KEEP_TITLES)) return;
  rewrite(node, '', node.data, (v) => (node.data = v));
}

function fixElement(el: Element): void {
  for (const a of SHOWN_ATTRIBUTES) {
    const v = el.getAttribute(a);
    if (v) rewrite(el, a, v, (next) => el.setAttribute(a, next));
  }
  // Buttons written as <input type="button" value="…"> show their value.
  if (el instanceof HTMLInputElement && (el.type === 'button' || el.type === 'submit')) {
    rewrite(el, 'value', el.value, (next) => (el.value = next));
  }
}

/** The names in use ('' = the title stays). */
export const currentTitleNames = (): TitleNames => names;

/** Rewrites the titles under `root` now (the watcher does it for later changes). */
export function applyTitleNames(root: Node): void {
  if (!names.manager && !names.owner) return;
  if (root instanceof Text) return fixText(root);
  if (root instanceof Element) fixElement(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n instanceof Text) fixText(n);
    else if (n instanceof Element) fixElement(n);
  }
}

/** Sets the names (from the signed-in viewer) and keeps the page rewritten from now on. */
export function setTitleNames(next: TitleNames | undefined): void {
  const value = next ?? NO_NAMES;
  const changed = value.manager !== names.manager || value.owner !== names.owner;
  names = value;
  if (!changed) return;
  applyTitleNames(document.body);
  document.title = personalize(document.title, names);
  if (observer) return;
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') applyTitleNames(r.target);
      else if (r.type === 'attributes') fixElement(r.target as Element);
      else r.addedNodes.forEach((n) => applyTitleNames(n));
    }
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: SHOWN_ATTRIBUTES,
  });
}
