import { expect, it } from "vitest";
import { createStore } from "./store";
import {
  alice,
  bob,
  callsTo,
  configured,
  file,
  sheetsReads,
  workbook,
} from "./test-fixtures";

it("viewerNeverWrites through any mutation action", async () => {
  const api = workbook();
  await configured(api);
  api.canEdit = false;
  api.calls.length = 0;
  const store = createStore(api, file);
  await store.actions.reload();
  expect(store.get()).toMatchObject({ status: "ready", canEdit: false });
  for (const [name, action] of Object.entries(store.actions)) {
    if (name !== "reload") await Reflect.apply(action, null, []);
  }
  expect(
    api.calls.filter((c) =>
      [
        "write",
        "append",
        "writeByTag",
        "writeByMetadataIds",
        "clearByTag",
        "clearByMetadataIds",
        "batch",
      ].includes(c),
    ),
  ).toEqual([]);
});

it("publishes saved and failed states from the sheet, not optimistic edits", async () => {
  const api = workbook();
  await configured(api);
  const store = createStore(api, file);
  const seen: string[] = [];
  const unsubscribe = store.subscribe(() => seen.push(store.get().saving));
  await store.actions.reload();
  await store.actions.addPerson({ Name: "Ari" });
  expect(store.get().workspace?.people.map((p) => p.name)).toContain("Ari");
  await store.actions.editPerson("not-an-id", { Name: "Wrong" });
  expect(seen).toContain("saving");
  expect(seen).toContain("saved");
  expect(store.get()).toMatchObject({ status: "ready", saving: "failed" });
  expect(store.get().workspace?.people.map((p) => p.name)).not.toContain(
    "Wrong",
  );
  unsubscribe();
});

it("applies an edge import with references to newly created nodes", async () => {
  const api = workbook();
  const ws = await configured(api);
  const store = createStore(api, file);
  await store.actions.reload();
  const graphId = ws.graphs[0].id;
  await store.actions.applyImport({
    apply: [
      {
        kind: "addNode",
        key: "from",
        graphId,
        subjectId: ws.people[0].id,
        x: 0,
        y: 1,
      },
      {
        kind: "addNode",
        key: "to",
        graphId,
        subjectId: ws.people[1].id,
        x: 2,
        y: 3,
      },
      {
        kind: "addEdge",
        graphId,
        from: { created: "from" },
        to: { created: "to" },
        style: "dashed",
      },
    ],
  });
  const next = store.get().workspace!;
  expect(next.nodes.map((n) => n.subjectId)).toEqual(
    ws.people.map((p) => p.id),
  );
  expect(next.edges).toMatchObject([
    {
      fromNodeId: next.nodes[0].id,
      toNodeId: next.nodes[1].id,
      style: "dashed",
    },
  ]);
});

it("persists independent graph, node, edge, group and custom log edits", async () => {
  const api = workbook();
  const ws = await configured(api);
  const store = createStore(api, file);
  await store.actions.reload();
  const actions = store.actions;
  const group = (await actions.addGroup(
    "Evening",
    ws.settings.groupTypes[1].id,
  ))!;
  const graph = (await actions.createGraph("Second"))!;
  await actions.setGraphAppearance(graph, {
    solid: "Knows",
    colorBy: "assessment",
  });
  const a = (await actions.addNode(graph, ws.people[0].id, 2, 4))!;
  const b = (await actions.addNode(graph, group, 6, 8))!;
  const edge = (await actions.addEdge(graph, a, b))!;
  await actions.moveNode(a, 3, 5);
  await actions.setEdgeMidpoint(edge, -2, 4);
  await actions.setEdgeDirection(edge, "directed");
  await actions.renameGraph(graph, "Renamed");
  await actions.addField("logs", "Topic", "text");
  const log = (await actions.addLog({
    personId: ws.people[0].id,
    organizerId: null,
    date: "2026-12-09",
    notes: "=not a formula",
    assessment: 2,
    values: { Topic: "Support" },
  }))!;
  let next = store.get().workspace!;
  expect(next.graphs.find((g) => g.id === graph)).toMatchObject({
    title: "Renamed",
    solid: "Knows",
    colorBy: "assessment",
  });
  expect(next.nodes.find((n) => n.id === a)).toMatchObject({ x: 3, y: 5 });
  expect(next.edges.find((e) => e.id === edge)).toMatchObject({
    dx: -2,
    dy: 4,
    direction: "directed",
  });
  expect(next.logs.find((l) => l.id === log)).toMatchObject({
    notes: "=not a formula",
    values: { Topic: "Support" },
  });
  expect(
    (await api.columns(file, ws.settings.tabs.logs, 6))[3].formulas[0],
  ).toBe(false);
  await actions.deleteGroup(group);
  next = store.get().workspace!;
  expect(next.edges.find((e) => e.id === edge)?.deleted).toBe(true);
  expect(next.nodes.find((n) => n.id === b)?.deleted).toBe(true);
  expect(next.nodes.find((n) => n.id === a)?.deleted).toBe(false);
});

it("a stale person edit does not overwrite a newer Sheet edit", async () => {
  const api = workbook();
  const initial = await configured(api);
  const store = createStore(api, file);
  await store.actions.reload();
  api.setCell(file, 1, 2, 1, "newer@example.test");
  await store.actions.editPerson(initial.people[0].id, {
    Email: "stale@example.test",
  });
  expect(api.getGrid(file, 1)[1][1]).toBe("newer@example.test");
  expect(store.get()).toMatchObject({ saving: "failed" });
});

it("a ready reload makes at most three Sheets reads", async () => {
  const api = workbook();
  await configured(api);
  const store = createStore(api, file);
  await store.actions.reload();
  api.calls.length = 0;
  expect(await store.actions.reload()).toBe(true);
  expect(sheetsReads(api)).toBeLessThanOrEqual(3);
});

it("a log edit adds at most three Sheets reads to the reload", async () => {
  const api = workbook();
  const ws = await configured(api);
  await api.append(
    file,
    "WMT Logs",
    [["Zoe", "", "", "old", "", alice, ws.people[0].id]],
    "RAW",
  );
  const store = createStore(api, file);
  await store.actions.reload();
  api.calls.length = 0;
  await store.actions.editLog(alice, { notes: "new" });
  // readTabs + the write-time formula read + the anchor confirmation, plus the reload.
  expect(sheetsReads(api)).toBeLessThanOrEqual(6);
  api.calls.length = 0;
  await store.actions.editLog(alice, { assessment: 3 });
  expect(store.get().saving).toBe("saved");
  expect(api.getGrid(file, ws.settings.tabs.logs)[1][3]).toBe("new");
  expect(store.get().workspace?.logs[0].assessment).toBe(3);
  expect(sheetsReads(api)).toBeLessThanOrEqual(6);
});

it("a same-cell log edit after load is a conflict, not an overwrite", async () => {
  const api = workbook();
  const ws = await configured(api);
  await api.append(
    file,
    "WMT Logs",
    [["Zoe", "", "", "old", "", alice, ws.people[0].id]],
    "RAW",
  );
  const store = createStore(api, file);
  await store.actions.reload();
  api.setCell(file, ws.settings.tabs.logs, 2, 3, "edited in Sheets");
  await store.actions.editLog(alice, { notes: "mine" });
  expect(api.getGrid(file, ws.settings.tabs.logs)[1][3]).toBe(
    "edited in Sheets",
  );
  expect(store.get()).toMatchObject({ saving: "failed" });
  expect(store.get().workspace?.logs[0].notes).toBe("edited in Sheets");
});

it("a 20-row people import appends once and reloads once", async () => {
  const api = workbook();
  await configured(api);
  const store = createStore(api, file);
  await store.actions.reload();
  api.calls.length = 0;
  await store.actions.applyImport({
    apply: Array.from({ length: 20 }, (_, i) => ({
      kind: "addPerson" as const,
      values: { Name: `Imported ${i}` },
    })),
  });
  expect(store.get().saving).toBe("saved");
  expect(store.get().workspace?.people).toHaveLength(22);
  expect(callsTo(api, "append")).toBe(1);
  // One header read, the three-read reload, and one read confirming the new rows' tags.
  expect(sheetsReads(api)).toBeLessThanOrEqual(5);
});

it("emptying a three-row trash adds at most two Sheets reads", async () => {
  const api = workbook();
  const ws = await configured(api);
  const rows = [alice, bob, "00000000-0000-4000-8000-000000000003"].map(
    (id) => ["Zoe", "", "", "", "", id, ws.people[0].id, "", "2026-12-09"],
  );
  await api.append(file, "WMT Logs", rows, "RAW");
  const store = createStore(api, file);
  await store.actions.reload();
  api.calls.length = 0;
  await store.actions.emptyTrash();
  expect(store.get().saving).toBe("saved");
  expect(store.get().workspace?.logs).toEqual([]);
  expect(sheetsReads(api)).toBeLessThanOrEqual(5);
});
