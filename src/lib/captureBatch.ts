/**
 * Bookkeeping for one save from the capture tray: what was saved, what was already in the Library and what
 * failed. The record outlives a single attempt, so a retry never saves the same quote, snip or image twice.
 */

export interface BatchTask {
  /** Stable for the same thing: the image address, "snip", or the quote's text. */
  key: string;
  /** Shown beside a failure, e.g. the image's host. */
  label: string;
  /** Saves it, or reports the Library item it already matches. Throws when it can't. */
  run: () => Promise<{ id: string; existing: boolean }>;
}

export interface BatchState {
  saved: Record<string, { id: string; existing: boolean }>;
  failed: Record<string, { label: string; error: string }>;
}

export interface BatchCounts {
  added: number;
  existing: number;
  failed: number;
}

export const emptyBatch: BatchState = { saved: {}, failed: {} };

export const quoteKey = (text: string) => `quote:${text.trim()}`;

/**
 * Runs the tasks one after another. Anything already saved in `prev` is skipped, never saved again. Failures
 * are recorded with their reason; tasks that fail earlier but aren't in this run keep their old failure.
 */
export async function runBatch(tasks: BatchTask[], prev: BatchState): Promise<BatchState> {
  const saved = { ...prev.saved };
  const failed = { ...prev.failed };
  for (const task of tasks) {
    if (saved[task.key]) {
      delete failed[task.key];
      continue;
    }
    try {
      saved[task.key] = await task.run();
      delete failed[task.key];
    } catch (e) {
      failed[task.key] = { label: task.label, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return { saved, failed };
}

/** Drops failures for things that are no longer wanted (unpicked, or text that was edited away). */
export function forgetFailed(state: BatchState, wanted: Iterable<string>): BatchState {
  const keep = new Set(wanted);
  const failed = Object.fromEntries(Object.entries(state.failed).filter(([k]) => keep.has(k)));
  return Object.keys(failed).length === Object.keys(state.failed).length ? state : { saved: state.saved, failed };
}

export function batchCounts(state: BatchState): BatchCounts {
  const saved = Object.values(state.saved);
  return {
    added: saved.filter((s) => !s.existing).length,
    existing: saved.filter((s) => s.existing).length,
    failed: Object.keys(state.failed).length,
  };
}

/** "Saved 3 new · 1 already in Library · 2 failed". Zero parts are left out. */
export function batchStatus(c: BatchCounts): string {
  const parts: string[] = [];
  if (c.added > 0) parts.push(`Saved ${c.added} new`);
  else if (!c.existing && !c.failed) parts.push("Nothing saved");
  else parts.push("Nothing new saved");
  if (c.existing > 0) parts.push(`${c.existing} already in Library`);
  if (c.failed > 0) parts.push(`${c.failed} failed`);
  return parts.join(" · ");
}

/** True when everything wanted is either saved or was already there, so the tray can close. */
export function batchComplete(state: BatchState, wanted: string[]): boolean {
  return wanted.length > 0 && wanted.every((k) => state.saved[k]) && Object.keys(state.failed).length === 0;
}
