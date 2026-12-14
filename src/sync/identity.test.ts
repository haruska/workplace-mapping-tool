import { expect, it } from "vitest";
import { applyRepairs, resolveDuplicate } from "./identity";
import { loadWorkbook } from "./connect";
import { alice, bob, configured, file, ready, workbook } from "./test-fixtures";

it("copiedRowBecomesNewPerson", async () => {
  const api = workbook();
  const ws = await configured(api);
  api.copyRow(file, 1, 2, 4);
  const next = await ready(api);
  expect(next.people.map((p) => p.name)).toEqual(["Zoe", "Ada", "Zoe"]);
  expect(new Set(next.people.map((p) => p.id)).size).toBe(3);
  expect(next.people[0].id).toBe(ws.people[0].id);
});

it("cutPastedRowKeepsLinks", async () => {
  const api = workbook();
  const ws = await configured(api);
  const id = ws.people[0].id;
  await api.append(
    file,
    "WMT Logs",
    [["Zoe", "", "", "Original", "", alice, id]],
    "RAW",
  );
  api.cutPasteRow(file, 1, 2, 5);
  const next = await ready(api);
  expect(next.people.find((p) => p.id === id)).toMatchObject({
    row: 5,
    name: "Zoe",
  });
  expect(next.logs[0].personId).toBe(id);
  expect(next.issues).not.toContainEqual(
    expect.objectContaining({ kind: "missing-subject" }),
  );
});

it("editedIdCellIsRewritten", async () => {
  const api = workbook();
  const ws = await configured(api);
  api.setCell(file, 1, 2, 2, "edited");
  await ready(api);
  expect(api.getGrid(file, 1)[1][2]).toBe(ws.people[0].id);
});

it("newRowGetsIdAndTagConfirmedByName", async () => {
  const api = workbook();
  await configured(api);
  api.insertRow(file, 1, 4, ["Ari"]);
  const ws = await ready(api);
  expect(ws.people[2]).toMatchObject({ name: "Ari", row: 4 });
  expect(await api.tags(file, 1, "wmt-id")).toContainEqual(
    expect.objectContaining({ row: 4, value: ws.people[2].id }),
  );
});

it("failed confirmation removes only the newly installed identity", async () => {
  const api = workbook();
  await configured(api);
  api.insertRow(file, 1, 4, ["Ari"]);
  api.beforeNextWrite(() => api.sortSheet(file, 1, 0));
  const ws = await ready(api);
  expect(ws.issues).toContainEqual(
    expect.objectContaining({ kind: "untagged-row" }),
  );
  expect(
    api
      .getGrid(file, 1)
      .slice(1)
      .map((r) => [r[0], r[2] ?? ""]),
  ).toEqual([
    ["Ada", expect.any(String)],
    ["Ari", ""],
    ["Zoe", ws.people.find((p) => p.name === "Zoe")?.id],
  ]);
  expect(await api.tags(file, 1, "wmt-id")).toHaveLength(2);
});

it("tagLimitFallsBackToIdOnly", async () => {
  const api = workbook(
    Array.from({ length: 701 }, (_, i) => [`Person ${i + 1}`]),
  );
  const ws = await configured(api);
  expect(api.getGrid(file, 1)[701][2]).toMatch(/^[0-9a-f-]{36}$/);
  expect(await api.tags(file, 1, "wmt-id")).toHaveLength(700);
  expect(ws.issues).toContainEqual(
    expect.objectContaining({ kind: "tag-limit", row: 702 }),
  );
});

it("reports a new row when no temporary-anchor budget remains", async () => {
  const api = workbook(
    Array.from({ length: 714 }, (_, index) => [`Person ${index + 1}`]),
  );
  await configured(api);
  for (let index = 0; index < 14; index++)
    api.insertRow(file, 1, 716, [`New ${index}`]);
  const ws = await ready(api);
  expect(ws.issues).toContainEqual(
    expect.objectContaining({
      kind: "tag-limit",
      message: expect.stringMatching(/temporary-tag budget/),
    }),
  );
  const rows = api.getGrid(file, 1).slice(-14);
  expect(rows.filter((row) => row[2] === undefined)).toHaveLength(1);
});

it("records an ID-only fallback once and later loads do not retry it", async () => {
  const api = workbook(
    Array.from({ length: 701 }, (_, index) => [`Person ${index + 1}`]),
  );
  await configured(api);
  const id = api.getGrid(file, 1)[701][2];
  api.calls.length = 0;
  const next = await ready(api);
  expect(next.issues).toContainEqual(
    expect.objectContaining({ kind: "tag-limit", row: 702 }),
  );
  expect(next.people.some((person) => person.id === id)).toBe(true);
  expect(next.settings.tagFallbacks).toContain(id);
  expect(
    api.calls.filter((call) =>
      ["batch", "write", "writeByMetadataIds", "append"].includes(call),
    ),
  ).toEqual([]);
});

it("resolves duplicate tags only after a keeper is selected", async () => {
  const api = workbook();
  const ws = await configured(api);
  const id = ws.people[0].id;
  api.copyRow(file, 1, 2, 4);
  await api.batch(file, [
    {
      createDeveloperMetadata: {
        developerMetadata: {
          metadataKey: "wmt-id",
          metadataValue: id,
          visibility: "DOCUMENT",
          location: {
            dimensionRange: {
              sheetId: 1,
              dimension: "ROWS",
              startIndex: 3,
              endIndex: 4,
            },
          },
        },
      },
    },
  ]);
  const duplicates = await ready(api);
  expect(duplicates.people.some((p) => p.id === id)).toBe(false);
  await resolveDuplicate(api, file, duplicates, "contact", 4, id);
  expect((await ready(api)).people.find((p) => p.id === id)?.row).toBe(4);
});

it("viewer can load and inspect repairs without writes", async () => {
  const api = workbook();
  await configured(api);
  api.insertRow(file, 1, 4, ["Ari", "", bob]);
  api.canEdit = false;
  api.calls.length = 0;
  const result = await loadWorkbook(api, file);
  expect(result).toMatchObject({ kind: "ready", canEdit: false });
  if (result.kind !== "ready") throw new Error("Not ready");
  expect(result.workspace.people.some((p) => p.name === "Ari")).toBe(true);
  expect(await applyRepairs(api, file, result.workspace)).toEqual({
    applied: 0,
    failed: [],
  });
  expect(
    api.calls.filter((c) =>
      [
        "batch",
        "append",
        "write",
        "writeByTag",
        "writeByMetadataIds",
        "clearByTag",
        "clearByMetadataIds",
      ].includes(c),
    ),
  ).toEqual([]);
});

it("retags the original ID after the emptied row is deleted", async () => {
  const api = workbook();
  const ws = await configured(api);
  api.cutPasteRow(file, 1, 2, 4);
  await api.batch(file, [
    {
      deleteDimension: {
        range: { sheetId: 1, dimension: "ROWS", startIndex: 1, endIndex: 2 },
      },
    },
  ]);
  const next = await ready(api);
  expect(next.people.find((p) => p.name === "Zoe")?.id).toBe(ws.people[0].id);
  expect(await api.tags(file, 1, "wmt-id")).toContainEqual(
    expect.objectContaining({ row: 3, value: ws.people[0].id }),
  );
});

it("failed identity cleanup follows its tag through a second sort", async () => {
  const api = workbook();
  const initial = await configured(api);
  api.insertRow(file, 1, 4, ["Ari"]);
  api.beforeNextWrite(() => api.sortSheet(file, 1, 0));
  api.beforeNextWrite(() => api.sortSheet(file, 1, 0, false));
  await ready(api);
  expect(
    api
      .getGrid(file, 1)
      .slice(1)
      .map((r) => [r[0], r[2] ?? ""]),
  ).toEqual([
    ["Zoe", initial.people[0].id],
    ["Ari", ""],
    ["Ada", initial.people[1].id],
  ]);
});

it("removes the extra tag from a row with two distinct tags", async () => {
  const api = workbook();
  const ws = await configured(api);
  const keeper = ws.people[0].id;
  await api.batch(file, [
    {
      createDeveloperMetadata: {
        developerMetadata: {
          metadataKey: "wmt-id",
          metadataValue: alice,
          visibility: "DOCUMENT",
          location: {
            dimensionRange: {
              sheetId: 1,
              dimension: "ROWS",
              startIndex: 1,
              endIndex: 2,
            },
          },
        },
      },
    },
  ]);
  expect((await ready(api)).people[0].id).toBe(keeper);
  expect(
    (await api.tags(file, 1, "wmt-id")).filter((t) => t.row === 2),
  ).toMatchObject([{ value: keeper }]);
});

it("removes a discarded tag while the same row's edited ID is repaired", async () => {
  const api = workbook();
  const ws = await configured(api);
  const keeper = ws.people[0].id;
  api.setCell(file, 1, 2, 2, "edited");
  await api.batch(file, [
    {
      createDeveloperMetadata: {
        developerMetadata: {
          metadataKey: "wmt-id",
          metadataValue: "not-a-uuid",
          visibility: "DOCUMENT",
          location: {
            dimensionRange: {
              sheetId: 1,
              dimension: "ROWS",
              startIndex: 1,
              endIndex: 2,
            },
          },
        },
      },
    },
  ]);
  api.canEdit = false;
  const result = await loadWorkbook(api, file);
  if (result.kind !== "ready") throw new Error("Expected a configured workbook");
  expect(result.workspace.repairs.contact).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "remove-tag" }),
      expect.objectContaining({ kind: "rewrite-id-cell", id: keeper }),
    ]),
  );
  api.canEdit = true;
  expect(await applyRepairs(api, file, result.workspace)).toEqual({
    applied: 2,
    failed: [],
  });
  expect(api.getGrid(file, 1)[1][2]).toBe(keeper);
  expect(
    (await api.tags(file, 1, "wmt-id")).map((tag) => tag.value),
  ).not.toContain("not-a-uuid");
});

it("remove-tag re-verifies the retained tag before deleting another claim", async () => {
  const api = workbook();
  const ws = await configured(api);
  const keeper = ws.people[0].id;
  await api.batch(file, [
    {
      createDeveloperMetadata: {
        developerMetadata: {
          metadataKey: "wmt-id",
          metadataValue: alice,
          visibility: "DOCUMENT",
          location: {
            dimensionRange: {
              sheetId: 1,
              dimension: "ROWS",
              startIndex: 1,
              endIndex: 2,
            },
          },
        },
      },
    },
  ]);
  api.canEdit = false;
  const result = await loadWorkbook(api, file);
  if (result.kind !== "ready") throw new Error("Expected a configured workbook");
  api.canEdit = true;
  // A teammate removes the retained tag before the editor's repair runs.
  await api.batch(file, [
    {
      deleteDeveloperMetadata: {
        dataFilter: {
          developerMetadataLookup: { metadataKey: "wmt-id", metadataValue: keeper },
        },
      },
    },
  ]);
  expect(await applyRepairs(api, file, result.workspace)).toEqual({
    applied: 0,
    failed: [],
  });
  expect((await api.tags(file, 1, "wmt-id")).map((tag) => tag.value)).toContain(
    alice,
  );
});

it("leaves a blank tagged row alone and reports its orphaned log", async () => {
  const api = workbook();
  const ws = await configured(api);
  const id = ws.people[0].id;
  await api.append(
    file,
    "WMT Logs",
    [["Zoe", "", "", "Keep", "", alice, id]],
    "RAW",
  );
  await api.clearByTag(file, "wmt-id", id);
  const next = await ready(api);
  expect(next.issues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "blank-tagged-row", id }),
      expect.objectContaining({ kind: "missing-subject", tab: "logs" }),
    ]),
  );
  expect(next.logs[0]).toMatchObject({ notes: "Keep", deleted: false });
});

it("duplicate tag resolution refuses a sort without changing the chosen identities", async () => {
  const api = workbook();
  const ws = await configured(api);
  const id = ws.people[0].id;
  api.copyRow(file, 1, 2, 4);
  api.setCell(file, 1, 4, 0, "Ari");
  await api.batch(file, [
    {
      createDeveloperMetadata: {
        developerMetadata: {
          metadataKey: "wmt-id",
          metadataValue: id,
          visibility: "DOCUMENT",
          location: {
            dimensionRange: {
              sheetId: 1,
              dimension: "ROWS",
              startIndex: 3,
              endIndex: 4,
            },
          },
        },
      },
    },
  ]);
  const duplicates = await ready(api);
  api.beforeNextWrite(() => api.sortSheet(file, 1, 0));
  try {
    await resolveDuplicate(api, file, duplicates, "contact", 4, id);
  } catch {
    /* A conflict may abort. */
  }
  const tags = await api.tags(file, 1, "wmt-id");
  const grid = api.getGrid(file, 1);
  expect(grid[1]).toEqual(["Ada", "a@example.test", ws.people[1].id]);
  expect(tags.find((tag) => tag.value === ws.people[1].id)?.row).toBe(2);
  expect(
    tags.filter((tag) => tag.value === id).map((tag) => grid[tag.row - 1][0]),
  ).toContain("Ari");
});

it("shows newly typed rows to viewers without minting linkable identities", async () => {
  const api = workbook();
  await configured(api);
  api.insertRow(file, 1, 4, ["Ari"]);
  api.canEdit = false;
  const ws = await ready(api);
  expect(ws.people.find((p) => p.name === "Ari")).toMatchObject({
    row: 4,
    id: "untagged:contact:4",
  });
  expect(api.getGrid(file, 1)[3]).toEqual(["Ari"]);
});
