import { expect, it, vi } from "vitest";
import { watchChanges } from "./watch";
import { file, workbook } from "./test-fixtures";

it("watchReloadsOnlyOnMarkerChange and pauses while hidden", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const api = workbook();
  const reload = vi.fn();
  const stop = watchChanges(api, file, reload);
  try {
    await vi.advanceTimersByTimeAsync(30_000);
    expect(reload).not.toHaveBeenCalled();
    api.setCell(file, 1, 2, 0, "Changed");
    hidden.mockReturnValue(true);
    const checks = api.calls.filter((c) => c === "changeMarker").length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.calls.filter((c) => c === "changeMarker")).toHaveLength(checks);
    hidden.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    hidden.mockRestore();
    vi.useRealTimers();
  }
});

it("a failed reload keeps the marker so the next check retries", async () => {
  vi.useFakeTimers();
  const api = workbook();
  const reload = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const stop = watchChanges(api, file, reload);
  try {
    await vi.advanceTimersByTimeAsync(0);
    api.setCell(file, 1, 2, 0, "Changed");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reload).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reload).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    vi.useRealTimers();
  }
});
