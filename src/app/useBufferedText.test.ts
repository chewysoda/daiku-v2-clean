// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBufferedText } from "./useBufferedText";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useBufferedText", () => {
  it("writes once typing pauses, not on every keystroke", () => {
    const write = vi.fn();
    const { result } = renderHook(() => useBufferedText("d1", "", write));
    act(() => {
      result.current.setText("h");
      result.current.setText("he");
      result.current.setText("hey");
    });
    expect(result.current.text).toBe("hey");
    expect(write).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(300));
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("d1", "hey");
  });

  it("writes what's waiting when the screen closes", () => {
    const write = vi.fn();
    const { result, unmount } = renderHook(() => useBufferedText("d1", "", write));
    act(() => result.current.setText("unsaved"));
    unmount();
    expect(write).toHaveBeenCalledWith("d1", "unsaved");
  });

  it("writes the old record's text to the old record when switching", () => {
    const write = vi.fn();
    const { result, rerender } = renderHook(({ id, stored }) => useBufferedText(id, stored, write), { initialProps: { id: "n1", stored: "one" } });
    act(() => result.current.setText("one, edited"));
    rerender({ id: "n2", stored: "two" });
    expect(write).toHaveBeenCalledWith("n1", "one, edited");
    expect(result.current.text).toBe("two");
  });

  it("shows a change made elsewhere", () => {
    const { result, rerender } = renderHook(({ stored }) => useBufferedText("d1", stored, vi.fn()), { initialProps: { stored: "a" } });
    rerender({ stored: "restored" });
    expect(result.current.text).toBe("restored");
  });
});
