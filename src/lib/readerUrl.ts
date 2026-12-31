/** The Reader panel lives in "?read=<id>". Opening or closing it must leave every other param alone. */

const clean = (search: string) => new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
const asSearch = (p: URLSearchParams) => {
  const s = p.toString();
  return s ? `?${s}` : "";
};

/** The search string with `read` set to this id (added or replaced), other params kept as they were. */
export function withReadParam(search: string, id: string): string {
  const p = clean(search);
  p.set("read", id);
  return asSearch(p);
}

/** The search string without `read`, other params kept. Empty when nothing else is left. */
export function withoutReadParam(search: string): string {
  const p = clean(search);
  p.delete("read");
  return asSearch(p);
}

/** The address that opens a source in the panel, keeping the current screen and its filters. */
export const readerHref = (pathname: string, search: string, id: string) => `${pathname}${withReadParam(search, id)}`;

/** The address that closes the panel, keeping the current screen and its filters. */
export const closedReaderHref = (pathname: string, search: string) => `${pathname}${withoutReadParam(search)}`;

/** What had focus when the Reader opened, so closing can hand focus back. */
let opener: { el: Element | null; id: string } | null = null;

export function rememberOpener(id: string, el: Element | null = typeof document === "undefined" ? null : document.activeElement) {
  opener = { el: el && el !== document.body ? el : null, id };
}

/** Focuses the card (or whatever) that opened the Reader, if it is still on the page. */
export function restoreOpenerFocus() {
  const o = opener;
  opener = null;
  if (!o || typeof document === "undefined") return;
  const target =
    o.el && o.el.isConnected
      ? o.el
      : document.querySelector(`[data-asset-id="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(o.id) : o.id}"]`);
  if (target instanceof HTMLElement) target.focus();
}
