import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A long text field that types into local state and writes to the store a moment later, so a keystroke
 * doesn't upsert the whole record and re-render everything that reads `records`. The pending text is
 * written when typing pauses, on blur (call `flush`), when the record changes, on unmount and when the
 * window closes. A change made elsewhere (undo, a restore, another pane) replaces what's shown.
 */
export function useBufferedText(id: string | undefined, stored: string, write: (id: string, text: string) => void, delay = 300) {
  const [state, setState] = useState({ id, text: stored, base: stored });
  const pending = useRef<{ id: string; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const writeRef = useRef(write);
  useEffect(() => {
    writeRef.current = write;
  });

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const p = pending.current;
    pending.current = null;
    if (!p) return;
    // Recorded first, so the store echoing this back isn't taken for a change made elsewhere.
    setState((s) => (s.id === p.id ? { ...s, base: p.text } : s));
    writeRef.current(p.id, p.text);
  }, []);

  let current = state;
  if (state.id !== id || stored !== state.base) {
    current = { id, text: stored, base: stored };
    setState(current);
  }

  // Leaving a record (or the screen) writes what was still waiting; it carries its own id.
  useEffect(() => () => flush(), [id, flush]);
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
    };
  }, [flush]);

  const setText = useCallback(
    (text: string) => {
      if (!id) return;
      setState((s) => ({ ...s, text }));
      pending.current = { id, text };
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, delay);
    },
    [id, delay, flush],
  );

  return { text: current.text, setText, flush };
}
