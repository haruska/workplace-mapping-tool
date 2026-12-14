import { useCallback, useMemo, useRef, useState } from "react";

/**
 * Local edits shown on screen while their Sheet write runs. Each entry stays until its own
 * write settles; by then the store has re-read the sheet, so the saved value replaces it
 * without a gap. A newer edit to the same key outlives an older one's write.
 */
export function usePending<V>() {
  const [entries, setEntries] = useState<ReadonlyMap<string, { value: V; token: number }>>(
    () => new Map(),
  );
  const next = useRef(0);

  const track = useCallback((key: string, value: V, work: unknown) => {
    const token = ++next.current;
    setEntries((current) => new Map(current).set(key, { value, token }));
    const clear = () =>
      setEntries((current) => {
        if (current.get(key)?.token !== token) return current;
        const remaining = new Map(current);
        remaining.delete(key);
        return remaining;
      });
    void Promise.resolve(work).then(clear, clear);
  }, []);

  const values = useMemo(
    () => new Map([...entries].map(([key, entry]) => [key, entry.value])),
    [entries],
  );
  return [values, track] as const;
}
