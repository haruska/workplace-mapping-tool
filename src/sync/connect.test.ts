import { expect, it, vi } from "vitest";
import { TAB_HEADERS } from "../model/parse";
import { serializeSettings } from "../model/settings";
import { FakeGoogle } from "../google/fake";
import { loadWorkbook, setupWorkbook } from "./connect";
import { configured, file, ready, workbook } from "./test-fixtures";

it("setupCreatesTabsTagsAndIds", async () => {
  const api = workbook();
  const batch = vi.spyOn(api, "batch");
  const ws = await configured(api);
  expect(ws.settings.groupTypes.map((t) => t.name)).toEqual([
    "Department",
    "Shift",
    "Committee",
  ]);
  expect(ws.graphs.map((g) => g.title)).toEqual(["Workplace"]);
  expect(api.getGrid(file, 1)[0]).toEqual(["Name", "Email", "WMT ID"]);
  expect(await api.tags(file, 1, "wmt-id")).toMatchObject(
    ws.people.map((p) => ({ row: p.row, value: p.id })),
  );
  expect(ws.people).toHaveLength(2);
  const sheets = await api.sheets(file);
  expect(sheets.find((s) => s.title === "WMT Settings")).toMatchObject({
    hidden: true,
    metadataKeys: ["wmt-settings"],
  });
  const requests = batch.mock.calls.flatMap(([, requests]) => requests);
  for (const [tab, id] of Object.entries(ws.settings.tabs)) {
    const headers = TAB_HEADERS[tab as keyof typeof TAB_HEADERS];
    const deleted = String.fromCharCode(65 + headers.indexOf("Deleted"));
    expect(api.getGrid(file, id)[0]).toEqual(headers);
    expect(requests).toContainEqual(
      expect.objectContaining({
        addConditionalFormatRule: expect.objectContaining({
          rule: expect.objectContaining({
            ranges: [
              expect.objectContaining({ sheetId: id, startRowIndex: 1 }),
            ],
            booleanRule: expect.objectContaining({
              condition: {
                type: "CUSTOM_FORMULA",
                values: [{ userEnteredValue: `=$${deleted}2<>""` }],
              },
            }),
          }),
        }),
      }),
    );
  }
});

it("a sort between discovery and the values read never publishes a wrong identity", async () => {
  const api = workbook();
  const initial = await configured(api);
  const discover = api.discover.bind(api);
  let sorts = 0;
  vi.spyOn(api, "discover").mockImplementation(async (...args) => {
    const result = await discover(...args);
    // The first discovery is followed by a whole-tab sort before the values read.
    if (sorts++ === 0) api.sortSheet(file, 1, 0);
    return result;
  });
  const ws = await ready(api);
  const zoe = initial.people.find((person) => person.name === "Zoe")!;
  const ada = initial.people.find((person) => person.name === "Ada")!;
  expect(ws.people.find((person) => person.id === zoe.id)?.name).toBe("Zoe");
  expect(ws.people.find((person) => person.id === ada.id)?.name).toBe("Ada");
  expect(ws.people.map((person) => [person.name, person.email])).toEqual([
    ["Ada", "a@example.test"],
    ["Zoe", "z@example.test"],
  ]);
});

it("a sort that keeps racing the reads fails visibly instead of publishing", async () => {
  const api = workbook();
  await configured(api);
  const discover = api.discover.bind(api);
  let sorts = 0;
  vi.spyOn(api, "discover").mockImplementation(async (...args) => {
    const result = await discover(...args);
    api.sortSheet(file, 1, 0, sorts++ % 2 === 0);
    return result;
  });
  await expect(loadWorkbook(api, file)).rejects.toThrow(
    "The sheet changed while loading. Reload the page to try again.",
  );
});

it("setupCreatesContactsTabWhenEmpty", async () => {
  const api = new FakeGoogle({
    files: [{ id: file, sheets: [{ title: "Sheet1" }] }],
  });
  expect((await loadWorkbook(api, file)).kind).toBe("needs-setup");
  await setupWorkbook(api, file, "create");
  const ws = await ready(api);
  expect(api.getGrid(file, ws.settings.contactSheetId)).toEqual([
    ["Name", "Email", "Phone", "WMT ID"],
  ]);
  expect((await api.sheets(file)).map((s) => s.title)).toContain("Contacts");
});

it("doubleSetupKeepsLowestSettingsSheet and never deletes the other set", async () => {
  const api = workbook();
  api.addSheet(file, { sheetId: 2, title: "Renamed settings", hidden: true });
  const create = (sheetId: number) => ({
    createDeveloperMetadata: {
      developerMetadata: {
        metadataKey: "wmt-settings",
        visibility: "DOCUMENT",
        location: { sheetId },
      },
    },
  });
  const settings = {
    formatVersion: 1 as const,
    contactSheetId: 1,
    mapping: { name: "Name" },
    groupTypes: [],
    multiselectColumns: [],
    tabs: { groups: 11, graphs: 12, nodes: 13, edges: 14, logs: 15 },
  };
  for (const [tab, id] of Object.entries(settings.tabs))
    api.addSheet(file, {
      sheetId: id,
      title: `winner ${tab}`,
      grid: [TAB_HEADERS[tab as keyof typeof TAB_HEADERS]],
    });
  const loser = {
    ...settings,
    tabs: { groups: 21, graphs: 22, nodes: 23, edges: 24, logs: 25 },
  };
  for (const [tab, id] of Object.entries(loser.tabs))
    api.addSheet(file, {
      sheetId: id,
      title: `loser ${tab}`,
      grid: [
        TAB_HEADERS[tab as keyof typeof TAB_HEADERS],
        ...(id === 25 ? [["keep"]] : []),
      ],
    });
  api.addSheet(file, {
    sheetId: 3,
    title: "WMT Settings",
    grid: serializeSettings(loser),
  });
  api.getGrid(file, 1);
  await api.write(
    file,
    [
      { range: "'Renamed settings'!A1", values: serializeSettings(settings) },
      { range: "'Team''s Contacts'!C1", values: [["WMT ID"]] },
    ],
    "RAW",
  );
  await api.batch(file, [create(3), create(2)]);
  const original = api.read.bind(api);
  vi.spyOn(api, "read").mockImplementation(async (...args) => {
    const result = await original(...args);
    if (api.getGrid(file, 21).length === 1) api.setCell(file, 21, 2, 0, "late");
    return result;
  });
  await setupWorkbook(api, file, { sheetId: 1, mapping: { name: "Name" } });
  const ws = await ready(api);
  expect(ws.settings.tabs).toEqual(settings.tabs);
  expect(api.getGrid(file, 21)[1]).toEqual(["late"]);
  expect(api.getGrid(file, 25)[1]).toEqual(["keep"]);
  expect(ws.issues).toContainEqual(
    expect.objectContaining({
      tab: "WMT Settings",
      message: expect.stringMatching(/Renamed settings|WMT Settings/),
    }),
  );
});
