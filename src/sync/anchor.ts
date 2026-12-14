import type { GoogleApi } from "../google/api";
import { TAG_KEY } from "../model/parse";
import { rowDimension } from "./tabs";

/** Short-lived row tags that pin a positional edit to the row it was confirmed on. */
export const ANCHOR_KEY = "wmt-anchor";
// Each anchor costs key + UUID characters of the tab's developer-metadata budget.
export const ANCHORS_PER_BATCH = 400;

export function createTag(
  sheetId: number,
  row: number,
  value: string,
  key = TAG_KEY,
) {
  return {
    createDeveloperMetadata: {
      developerMetadata: {
        metadataKey: key,
        metadataValue: value,
        visibility: "DOCUMENT",
        location: { dimensionRange: rowDimension(sheetId, row) },
      },
    },
  };
}

export function deleteTag(metadataId: number) {
  return {
    deleteDeveloperMetadata: {
      dataFilter: { developerMetadataLookup: { metadataId } },
    },
  };
}

interface CreatedMetadataReply {
  createDeveloperMetadata?: { developerMetadata?: { metadataId?: number } };
}

export function metadataId(reply: CreatedMetadataReply): number {
  const id = reply.createDeveloperMetadata?.developerMetadata?.metadataId;
  if (id === undefined)
    throw new Error("Sheets did not return the metadata ID.");
  return id;
}

/** Column-major cells for a tag write; columns without a value are left unchanged. */
export function tagColumns(values: Record<number, string>) {
  const last = Math.max(-1, ...Object.keys(values).map(Number));
  return Array.from({ length: last + 1 }, (_, i) => [values[i] ?? null]);
}

export interface AnchorTarget {
  sheetId: number;
  row: number;
  idCol: number;
  id: string;
  /** Extra condition the anchored row must meet, checked on the row read through the anchor. */
  accept?: (cells: string[]) => boolean;
}

export interface Anchored<T> {
  target: T;
  token: string;
  /** The exact tag created for this row; every write and clear addresses it. */
  metadataId: number;
}

/**
 * Tags each target row, reads every row back through its tag, and runs `act` only for rows
 * that still hold their WMT ID (and pass `accept`). Anchors move with their rows, so `act`
 * writes and clears by the anchor's metadata ID rather than by a remembered position.
 * Detected: a whole-tab sort between placement and the confirming read, because the tag
 * lands on a row that no longer holds the expected ID. Not detected: a same-cell edit made
 * after the confirming read but before `act`; the caller's expected-value check covers edits
 * that arrived before it, and the next change check reloads the rest.
 */
export async function withAnchors<T extends AnchorTarget>(
  api: GoogleApi,
  file: string,
  targets: T[],
  act: (confirmed: Anchored<T>[]) => Promise<void>,
): Promise<T[]> {
  const confirmedTargets: T[] = [];
  for (let start = 0; start < targets.length; start += ANCHORS_PER_BATCH) {
    const chunk = targets.slice(start, start + ANCHORS_PER_BATCH);
    const tokens = chunk.map(() => crypto.randomUUID());
    const replies = await api.batch(
      file,
      chunk.map((target, i) =>
        createTag(target.sheetId, target.row, tokens[i], ANCHOR_KEY),
      ),
    );
    const ids = replies.map(metadataId);
    try {
      const rows = await api.readByTag(file, ids);
      const confirmed = chunk.flatMap((target, i) => {
        const cells = rows.get(ids[i]);
        return cells &&
          cells[target.idCol]?.trim() === target.id &&
          (target.accept?.(cells) ?? true)
          ? [{ target, token: tokens[i], metadataId: ids[i] }]
          : [];
      });
      if (confirmed.length) await act(confirmed);
      confirmedTargets.push(...confirmed.map(({ target }) => target));
    } finally {
      await api.batch(file, ids.map(deleteTag));
    }
  }
  return confirmedTargets;
}

export interface AnchoredEdit extends AnchorTarget {
  raw: Record<number, string>;
  typed: Record<number, string>;
}

/** Writes each confirmed row by its anchor: RAW cells first, then USER_ENTERED cells. */
export function writeAnchored<T extends AnchoredEdit>(
  api: GoogleApi,
  file: string,
  edits: T[],
) {
  return withAnchors(api, file, edits, async (confirmed) => {
    for (const input of ["RAW", "USER_ENTERED"] as const) {
      const entries = confirmed.flatMap(({ target, metadataId }) => {
        const values = input === "RAW" ? target.raw : target.typed;
        return Object.keys(values).length
          ? [{ metadataId, columns: tagColumns(values) }]
          : [];
      });
      if (entries.length)
        await api.writeByMetadataIds(file, entries, input);
    }
  });
}

/** Clears every cell of each confirmed row by its anchor. The blank row stays in place. */
export function eraseAnchored<T extends AnchorTarget>(
  api: GoogleApi,
  file: string,
  targets: T[],
) {
  return withAnchors(api, file, targets, (confirmed) =>
    api.clearByMetadataIds(
      file,
      confirmed.map(({ metadataId }) => metadataId),
    ),
  );
}
