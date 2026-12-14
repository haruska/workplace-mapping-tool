import { expect, it, vi } from "vitest";
import { deletePerson, emptyTrash, markDeleted, restore } from "./trash";
import { alice, bob, configured, file, ready, workbook } from "./test-fixtures";

it("markDeletedIsAnEditAndRestoreClears", async () => {
  const api = workbook();
  const ws = await configured(api);
  expect(await markDeleted(api, file, ws, "graphs", [ws.graphs[0].id])).toBe(
    "saved",
  );
  expect((await ready(api)).graphs[0].deleted).toBe(true);
  expect(api.getGrid(file, ws.settings.tabs.graphs)).toHaveLength(2);
  expect(await restore(api, file, ws, "graphs", [ws.graphs[0].id])).toBe(
    "saved",
  );
  expect((await ready(api)).graphs[0].deleted).toBe(false);
});

it("deletePersonErasesRowAndCascades", async () => {
  const api = workbook();
  const ws = await configured(api);
  const [zoe, ada] = ws.people;
  const graph = ws.graphs[0].id;
  await api.append(
    file,
    "WMT Nodes",
    [
      ["Workplace", "Zoe", "1", "1", alice, graph, zoe.id],
      ["Workplace", "Ada", "2", "2", bob, graph, ada.id],
    ],
    "RAW",
  );
  await api.append(
    file,
    "WMT Edges",
    [
      [
        "Workplace",
        "Zoe",
        "Ada",
        "solid",
        "undirected",
        alice,
        graph,
        alice,
        bob,
      ],
    ],
    "RAW",
  );
  await api.append(
    file,
    "WMT Logs",
    [
      ["Zoe", "", "", "about Zoe", "", alice, zoe.id],
      ["Ada", "", "Zoe", "keep notes", "", bob, ada.id, zoe.id],
    ],
    "RAW",
  );
  api.beforeNextWrite(() => api.sortSheet(file, 1, 0));
  expect(await deletePerson(api, file, await ready(api), zoe.id)).toBe("saved");
  expect(api.calls).toContain("clearByMetadataIds");
  const contacts = api.getGrid(file, 1);
  expect(contacts).toHaveLength(3);
  expect(contacts.slice(1).filter((r) => r.length)).toEqual([
    ["Ada", "a@example.test", ada.id],
  ]);
  expect((await api.tags(file, 1, "wmt-id")).map((t) => t.value)).toEqual([
    ada.id,
  ]);
  const next = await ready(api);
  expect(next.logs).toMatchObject([
    { deleted: true },
    { deleted: false, organizerId: null, notes: "keep notes" },
  ]);
  expect(api.getGrid(file, ws.settings.tabs.logs)[2][2]).toBe("");
  expect(next.nodes.map((n) => n.deleted)).toEqual([true, false]);
  expect(next.edges[0].deleted).toBe(true);
});

it("deletePerson clears the confirmed row, not a duplicate tag value on another tab", async () => {
  const api = workbook();
  const ws = await configured(api);
  const zoe = ws.people[0];
  const archive = api.addSheet(file, {
    title: "Archive",
    grid: [
      ["Name", "WMT ID"],
      ["Zoe copy", zoe.id],
    ],
  });
  await api.batch(file, [
    {
      createDeveloperMetadata: {
        developerMetadata: {
          metadataKey: "wmt-id",
          metadataValue: zoe.id,
          visibility: "DOCUMENT",
          location: {
            dimensionRange: {
              sheetId: archive,
              dimension: "ROWS",
              startIndex: 1,
              endIndex: 2,
            },
          },
        },
      },
    },
  ]);
  expect(await deletePerson(api, file, await ready(api), zoe.id)).toBe("saved");
  expect(api.calls).toContain("clearByMetadataIds");
  expect(api.calls).not.toContain("clearByTag");
  expect(api.getGrid(file, archive)[1]).toEqual(["Zoe copy", zoe.id]);
  expect(api.getGrid(file, 1).slice(1).filter((row) => row.length)).toEqual([
    ["Ada", "a@example.test", ws.people[1].id],
  ]);
});

async function trashFixture() {
  const api = workbook();
  const ws = await configured(api);
  const sheet = ws.settings.tabs.logs;
  await api.append(
    file,
    "WMT Logs",
    [
      ["Zoe", "", "", "trash", "", alice, ws.people[0].id, "", "2026-12-09"],
      ["Ada", "", "", "live", "", bob, ws.people[1].id],
    ],
    "RAW",
  );
  return {
    api,
    ws,
    sheet,
    live: ["Ada", "", "", "live", "", bob, ws.people[1].id],
  };
}

it("emptyTrashErasesDeletedRowsOnly: a sort just before the clear leaves live rows and keeps blank rows", async () => {
  const { api, sheet, live } = await trashFixture();
  const next = await ready(api);
  const original = api.clearByMetadataIds.bind(api);
  vi.spyOn(api, "clearByMetadataIds").mockImplementationOnce(async (...args) => {
    api.sortSheet(file, sheet, 0);
    return original(...args);
  });
  expect(await emptyTrash(api, file, next)).toEqual({
    erased: 1,
    conflicts: 0,
  });
  const grid = api.getGrid(file, sheet);
  expect(grid).toHaveLength(3);
  expect(grid.slice(1).filter((r) => r.length)).toEqual([live]);
  expect(api.calls.filter((c) => c === "batch")).not.toHaveLength(0);
});

it("emptyTrash respects a Restore made before confirmation", async () => {
  const { api, sheet } = await trashFixture();
  const next = await ready(api);
  const original = api.readByTag.bind(api);
  vi.spyOn(api, "readByTag").mockImplementationOnce(async (...args) => {
    api.setCell(file, sheet, 2, 8, "");
    return original(...args);
  });
  expect(await emptyTrash(api, file, next)).toEqual({
    erased: 0,
    conflicts: 1,
  });
  expect(api.getGrid(file, sheet)[1][3]).toBe("trash");
});

it("deletePerson retried after a partial cascade completes it before clearing the contact", async () => {
  const api = workbook();
  const ws = await configured(api);
  const [zoe] = ws.people;
  const graph = ws.graphs[0].id;
  await api.append(
    file,
    "WMT Nodes",
    [["Workplace", "Zoe", "1", "1", alice, graph, zoe.id]],
    "RAW",
  );
  await api.append(
    file,
    "WMT Logs",
    [["Zoe", "", "", "about Zoe", "", bob, zoe.id]],
    "RAW",
  );
  const original = api.writeByMetadataIds.bind(api);
  vi.spyOn(api, "writeByMetadataIds").mockImplementationOnce(
    async (id, entries, input) => {
      await original(id, entries.slice(0, 1), input);
      throw new Error("network");
    },
  );
  await expect(
    deletePerson(api, file, await ready(api), zoe.id),
  ).rejects.toThrow("network");
  expect(api.getGrid(file, 1)[1][0]).toBe("Zoe");
  expect(await deletePerson(api, file, await ready(api), zoe.id)).toBe("saved");
  const next = await ready(api);
  expect(next.people.map((p) => p.name)).toEqual(["Ada"]);
  expect(next.nodes[0].deleted).toBe(true);
  expect(next.logs[0].deleted).toBe(true);
});
