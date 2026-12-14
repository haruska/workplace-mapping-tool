import { describe, expect, it, vi } from "vitest";
import type { Workspace } from "../model/types";
import {
  addField,
  addOption,
  renameOption,
  removeOption,
  editRow,
  updateById,
  writeSubject,
} from "./write";
import { ANCHOR_KEY } from "./anchor";
import { alice, bob, configured, file, ready, workbook } from "./test-fixtures";

it("personEditLandsByTagAfterSort", async () => {
  const api = workbook();
  const ws = await configured(api);
  api.beforeNextWrite(() => api.sortSheet(file, 1, 0));
  await writeSubject(api, file, ws, ws.people[0].id, {
    Email: "new@example.test",
  });
  expect(api.getGrid(file, 1).slice(1)).toEqual([
    ["Ada", "a@example.test", ws.people[1].id],
    ["Zoe", "new@example.test", ws.people[0].id],
  ]);
});

async function logs() {
  const api = workbook();
  const ws = await configured(api);
  await api.append(
    file,
    "WMT Logs",
    [
      ["Zoe", "", "", "old Zoe", "", alice, ws.people[0].id],
      ["Ada", "", "", "old Ada", "", bob, ws.people[1].id],
    ],
    "RAW",
  );
  return { api, ws, sheet: ws.settings.tabs.logs };
}

it("updateByIdNeverClobbersConcurrentEdit: a sort before anchoring writes nothing", async () => {
  const { api, sheet } = await logs();
  const before = api.getGrid(file, sheet);
  api.beforeNextWrite(() => api.sortSheet(file, sheet, 0));
  api.calls.length = 0;
  expect(await updateById(api, file, "WMT Logs", 5, alice, { 3: "mine" })).toBe(
    "conflict",
  );
  expect(api.calls.filter((c) => /^write/.test(c))).toEqual([]);
  expect(
    api
      .getGrid(file, sheet)
      .slice(1)
      .map((r) => r[3])
      .sort(),
  ).toEqual(
    before
      .slice(1)
      .map((r) => r[3])
      .sort(),
  );
});

it("updateById leaves a row that independently acquired the value alone", async () => {
  const { api, sheet } = await logs();
  let injected = false;
  for (const method of ["write", "writeByMetadataIds"] as const) {
    const original = api[method].bind(api) as (
      ...args: unknown[]
    ) => Promise<void>;
    vi.spyOn(api, method).mockImplementation(async (...args: unknown[]) => {
      await original(...args);
      if (injected) return;
      injected = true;
      api.setCell(file, sheet, 2, 3, "other");
      api.setCell(file, sheet, 3, 3, "mine");
    });
  }
  expect(await updateById(api, file, "WMT Logs", 5, alice, { 3: "mine" })).toBe(
    "saved",
  );
  expect(api.getGrid(file, sheet)[2][3]).toBe("mine");
});

it("writeSubject edits only the confirmed tag, not a duplicate on another tab", async () => {
  const api = workbook();
  const ws = await configured(api);
  const zoe = ws.people[0];
  const archive = api.addSheet(file, {
    title: "Archive",
    grid: [
      ["Name", "WMT ID"],
      [zoe.name, zoe.id],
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

  await writeSubject(api, file, ws, zoe.id, { Email: "new@example.test" });

  expect(api.getGrid(file, 1)[1][1]).toBe("new@example.test");
  expect(api.getGrid(file, archive)[1][1]).toBe(zoe.id);
  expect(api.calls).toContain("writeByMetadataIds");
  expect(api.calls).not.toContain("writeByTags");
});

it("a USER_ENTERED value that Sheets reformats is saved", async () => {
  const { api, ws, sheet } = await logs();
  await addField(api, file, ws, "logs", "Met", "date", []);
  api.userEnteredFormat = (value) =>
    value.replace(
      /^(\d{4})-(\d{2})-(\d{2})$/,
      (_, y, m, d) => `${Number(m)}/${Number(d)}/${y}`,
    );
  const next = await ready(api);
  expect(
    await editRow(api, file, next, "logs", alice, { Met: "2026-12-09" }),
  ).toBe("saved");
  expect(api.getGrid(file, sheet)[1][5]).toBe("12/9/2026");
});

it("refuses a cell that became a formula after load", async () => {
  const { api, ws, sheet } = await logs();
  await api.batch(file, [
    {
      updateCells: {
        start: { sheetId: sheet, rowIndex: 1, columnIndex: 3 },
        fields: "userEnteredValue",
        rows: [
          { values: [{ userEnteredValue: { formulaValue: "=1+1" } }] },
        ],
      },
    },
  ]);
  await expect(
    editRow(api, file, ws, "logs", alice, { Notes: "mine" }),
  ).rejects.toThrow("Formula cells are read-only.");
  expect(api.getGrid(file, sheet)[1][3]).toBe("=1+1");
});

it("addFieldCreatesDropdownBeforeWmtId", async () => {
  const api = workbook();
  const ws = await configured(api);
  await addField(api, file, ws, "contact", "Shift", "select", ["Day", "Night"]);
  expect(api.getGrid(file, 1)[0]).toEqual(["Name", "Email", "Shift", "WMT ID"]);
  expect(
    (await ready(api)).contactFields.find((f) => f.header === "Shift"),
  ).toMatchObject({ options: ["Day", "Night"], type: "select" });
});

it("persists a dropdown-less multiselect field's options", async () => {
  const api = workbook();
  const ws = await configured(api);
  await addField(api, file, ws, "logs", "Topics", "multiselect", [
    "Rust",
    "Go",
  ]);
  const field = (await ready(api)).logFields.find(
    (candidate) => candidate.header === "Topics",
  );
  expect(field).toMatchObject({
    type: "multiselect",
    options: ["Rust", "Go"],
    optionsFromRange: false,
  });
});

it("multiselect fields use a plain column and persist their type", async () => {
  const api = workbook();
  const ws = await configured(api);
  await addField(api, file, ws, "logs", "Topics", "multiselect", []);
  expect(
    (await api.columns(file, ws.settings.tabs.logs, 6))[5].validation,
  ).toBeNull();
  expect(
    (await ready(api)).logFields.find((f) => f.header === "Topics")?.type,
  ).toBe("multiselect");
});

it("renameOptionRewritesCells and removeOptionRefusedWhileUsed", async () => {
  const api = workbook();
  const ws = await configured(api);
  await addField(api, file, ws, "contact", "Shift", "select", ["Day", "Night"]);
  api.setCell(file, 1, 2, 2, "Night");
  const next = await ready(api);
  await expect(
    removeOption(api, file, next, "contact", "Shift", "Night"),
  ).rejects.toThrow(/used/i);
  expect(
    await renameOption(api, file, next, "contact", "Shift", "Night", "Evening"),
  ).toBe("saved");
  expect(
    (await ready(api)).contactFields.find((f) => f.header === "Shift")?.options,
  ).toEqual(["Day", "Evening"]);
  expect(api.getGrid(file, 1)[1][2]).toBe("Evening");
});

it("rangeBackedOptionsAreReadOnly", async () => {
  const api = workbook();
  api.addSheet(file, { title: "Options", grid: [["Day"], ["Night"]] });
  await api.batch(file, [
    {
      setDataValidation: {
        range: {
          sheetId: 1,
          startRowIndex: 1,
          startColumnIndex: 1,
          endColumnIndex: 2,
        },
        rule: {
          condition: {
            type: "ONE_OF_RANGE",
            values: [{ userEnteredValue: "=Options!A1:A2" }],
          },
        },
      },
    },
  ]);
  const ws = await configured(api);
  expect(ws.contactFields.find((f) => f.header === "Email")).toMatchObject({
    optionsFromRange: true,
    options: ["Day", "Night"],
  });
  await expect(
    addOption(api, file, ws, "contact", "Email", "Other"),
  ).rejects.toThrow(/range/i);
  await expect(
    renameOption(api, file, ws, "contact", "Email", "Day", "Other"),
  ).rejects.toThrow(/range/i);
});

it("formulaCellsAreNotWritten", async () => {
  const api = workbook();
  const stale = await configured(api);
  await api.write(
    file,
    [{ range: "'Team''s Contacts'!B2", values: [["=A2"]] }],
    "USER_ENTERED",
  );
  // A formula typed after load fails the loaded-value check; one present at load is refused outright.
  await expect(
    writeSubject(api, file, stale, stale.people[0].id, { Email: "new" }),
  ).rejects.toThrow();
  const ws = await ready(api);
  await expect(
    writeSubject(api, file, ws, ws.people[0].id, { Email: "new" }),
  ).rejects.toThrow(/formula/i);
  expect(api.getGrid(file, 1)[1][1]).toBe("=A2");
});

it("an editor load heals readable copies left stale by a rename; viewers never write them", async () => {
  const api = workbook();
  const ws = await configured(api);
  const [person] = ws.people;
  const graph = ws.graphs[0].id;
  await api.append(
    file,
    "WMT Nodes",
    [["Workplace", person.name, "0", "0", alice, graph, person.id]],
    "RAW",
  );
  await api.append(
    file,
    "WMT Edges",
    [
      [
        "Workplace",
        person.name,
        person.name,
        "solid",
        "undirected",
        bob,
        graph,
        alice,
        alice,
      ],
    ],
    "RAW",
  );
  await api.append(
    file,
    "WMT Logs",
    [[person.name, "", person.name, "", "", alice, person.id, person.id]],
    "RAW",
  );
  await ready(api);
  api.setCell(file, 1, 2, 0, "Zoey");
  api.setCell(file, ws.settings.tabs.graphs, 2, 0, "Renamed");
  api.canEdit = false;
  api.calls.length = 0;
  await ready(api);
  expect(
    api.calls.filter((c) =>
      [
        "batch",
        "write",
        "writeByTag",
        "writeByTags",
        "writeByMetadataIds",
        "clearByMetadataIds",
        "append",
      ].includes(c),
    ),
  ).toEqual([]);
  expect(api.getGrid(file, ws.settings.tabs.nodes)[1][1]).toBe("Zoe");
  api.canEdit = true;
  await ready(api);
  expect(api.getGrid(file, ws.settings.tabs.nodes)[1].slice(0, 2)).toEqual([
    "Renamed",
    "Zoey",
  ]);
  expect(api.getGrid(file, ws.settings.tabs.edges)[1].slice(0, 3)).toEqual([
    "Renamed",
    "Zoey",
    "Zoey",
  ]);
  expect(
    api.getGrid(file, ws.settings.tabs.logs)[1].filter((v) => v === "Zoey"),
  ).toHaveLength(2);
});

it("migrates log select options by ID without changing notes", async () => {
  const { api, ws, sheet } = await logs();
  await addField(api, file, ws, "logs", "Shift", "select", ["Day", "Night"]);
  api.setCell(file, sheet, 2, 5, "Night");
  api.setCell(file, sheet, 3, 5, "Day");
  expect(
    await renameOption(
      api,
      file,
      await ready(api),
      "logs",
      "Shift",
      "Night",
      "Evening",
    ),
  ).toBe("saved");
  expect(
    api
      .getGrid(file, sheet)
      .slice(1)
      .map((row) => row.slice(3, 7)),
  ).toEqual([
    ["old Zoe", "", "Evening", alice],
    ["old Ada", "", "Day", bob],
  ]);
});

it("an interrupted option rename resumes from a fresh workspace", async () => {
  const { api, ws, sheet } = await logs();
  await addField(api, file, ws, "logs", "Shift", "select", ["Day", "Night"]);
  api.setCell(file, sheet, 2, 5, "Night");
  api.setCell(file, sheet, 3, 5, "Night");
  const original = api.batch.bind(api);
  let injected = false;
  vi.spyOn(api, "batch").mockImplementation(async (id, requests) => {
    if (!injected && JSON.stringify(requests).includes(ANCHOR_KEY)) {
      injected = true;
      api.insertRow(file, sheet, 3, []);
    }
    return original(id, requests);
  });
  expect(
    await renameOption(
      api,
      file,
      await ready(api),
      "logs",
      "Shift",
      "Night",
      "Evening",
    ),
  ).toBe("conflict");
  expect(
    api.getGrid(file, sheet).filter((r) => r[5] === "Evening"),
  ).toHaveLength(1);
  expect(
    await renameOption(
      api,
      file,
      await ready(api),
      "logs",
      "Shift",
      "Night",
      "Evening",
    ),
  ).toBe("saved");
  expect(
    api
      .getGrid(file, sheet)
      .slice(1)
      .filter((r) => r.length)
      .map((r) => r[5]),
  ).toEqual(["Evening", "Evening"]);
  expect(
    (await ready(api)).logFields.find((f) => f.header === "Shift")?.options,
  ).toEqual(["Day", "Evening"]);
});

describe("multiselect option edits match comma-separated parts", () => {
  const cases = [
    {
      where: "contact" as const,
      sheet: (ws: Workspace) => ws.settings.contactSheetId,
      row: 2,
      col: 2,
    },
    {
      where: "logs" as const,
      sheet: (ws: Workspace) => ws.settings.tabs.logs,
      row: 2,
      col: 5,
    },
  ];
  for (const { where, sheet, row, col } of cases) {
    it(`renames and refuses removal on a ${where} multiselect field`, async () => {
      const { api, ws } = await logs();
      await addField(api, file, ws, where, "Shift", "select", ["Day", "Night"]);
      await api.append(
        file,
        "WMT Settings",
        [["multiselectColumn", "Shift"]],
        "RAW",
      );
      api.setCell(file, sheet(ws), row, col, "Night, Day");
      const next = await ready(api);
      expect(
        (where === "contact" ? next.contactFields : next.logFields).find(
          (f) => f.header === "Shift",
        )?.type,
      ).toBe("multiselect");
      await expect(
        removeOption(api, file, next, where, "Shift", "Night"),
      ).rejects.toThrow(/used/i);
      expect(
        await renameOption(api, file, next, where, "Shift", "Night", "Evening"),
      ).toBe("saved");
      expect(api.getGrid(file, sheet(ws))[row - 1][col]).toBe("Evening, Day");
      const after = await ready(api);
      expect(
        (where === "contact" ? after.contactFields : after.logFields).find(
          (f) => f.header === "Shift",
        )?.options,
      ).toEqual(["Day", "Evening"]);
    });
  }
});
