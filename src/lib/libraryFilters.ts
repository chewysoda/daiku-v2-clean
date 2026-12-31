/** The Library's filters live in the address (kind, human, credited, colour) beside the search phrase q. */

export const FILTER_PARAMS = ["kind", "human", "credited", "colour"] as const;

/** A kind from the address, or "all" when it is missing or isn't one of the tabs. */
export function parseKind<K extends string>(value: string | null, valid: readonly K[]): K | "all" {
  return value && (valid as readonly string[]).includes(value) ? (value as K) : "all";
}

export interface FilterState {
  kind: string;
  humanOnly: boolean;
  creditedOnly: boolean;
  colour: string | null;
  /** A project (or "no project") is picked, or files are hidden because their projects aren't current. */
  scopeNarrowed: boolean;
}

export const hasActiveFilters = (f: FilterState) =>
  f.kind !== "all" || f.humanOnly || f.creditedOnly || !!f.colour || f.scopeNarrowed;

/** The search without any filter params, keeping q and everything else. */
export function withoutFilterParams(search: string): string {
  const p = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  for (const key of FILTER_PARAMS) p.delete(key);
  const s = p.toString();
  return s ? `?${s}` : "";
}
