import { describe, expect, it } from "vitest";
import { TAG_KEY } from "../model/parse";
import { FakeGoogle } from "./fake";

const FILE = "sheet-1";
const SHEET = 11;

const people = [
  ["Name", "WMT ID"],
  ["Ann", "id-ann"],
  ["Bob", "id-bob"],
  ["Cat", "id-cat"],
];

function tagRequest(sheetId: number, rowIndex: number, value: string) {
  return {
    createDeveloperMetadata: {
      developerMetadata: {
        metadataKey: TAG_KEY,
        metadataValue: value,
        visibility: "DOCUMENT",
        location: {
          dimensionRange: {
            sheetId,
            dimension: "ROWS",
            startIndex: rowIndex,
            endIndex: rowIndex + 1,
          },
        },
      },
    },
  };
}

function addPeopleFile(): FakeGoogle {
  return new FakeGoogle({
    files: [{ id: FILE, name: "Workplace", sheets: [{ sheetId: SHEET, title: "People", grid: people }] }],
  });
}

async function taggedRows(fake: FakeGoogle): Promise<Array<[string, number]>> {
  return (await fake.tags(FILE, SHEET, TAG_KEY)).map((tag) => [tag.value, tag.row]);
}


it("skips null tag-write cells without clearing formulas or trailing cells", async () => {
  const fake = addPeopleFile();
  await fake.batch(FILE, [tagRequest(SHEET, 1, "id-ann")]);
  await fake.write(FILE, [{range: "'People'!A2", values: [["=A3"]]}], "USER_ENTERED");
  await fake.writeByTag(FILE, TAG_KEY, "id-ann", [[null], ["changed"]], "RAW");
  const [tag] = await fake.tags(FILE, SHEET, TAG_KEY);
  expect((await fake.readByTag(FILE, [tag.metadataId])).get(tag.metadataId)).toEqual(["=A3", "changed"]);
  expect((await fake.columns(FILE, SHEET, 2))[0].formulas[0]).toBe(true);
});

it("inserts a column without moving row tags or losing existing rules", async () => {
  const fake = addPeopleFile();
  await fake.batch(FILE, [tagRequest(SHEET, 1, "id-ann"), {
    setDataValidation: {range: {sheetId: SHEET, startColumnIndex: 1, endColumnIndex: 2}, rule: {condition: {type: "ONE_OF_LIST"}}},
  }, {
    insertDimension: {range: {sheetId: SHEET, dimension: "COLUMNS", startIndex: 1, endIndex: 2}},
  }, {
    repeatCell: {range: {sheetId: SHEET, startColumnIndex: 1, endColumnIndex: 2}, fields: "userEnteredFormat.numberFormat", cell: {userEnteredFormat: {numberFormat: {type: "DATE"}}}},
  }]);
  expect(fake.getGrid(FILE, SHEET)[1]).toEqual(["Ann", "", "id-ann"]);
  expect(await taggedRows(fake)).toEqual([["id-ann", 2]]);
  expect((await fake.columns(FILE, SHEET, 3)).slice(1)).toMatchObject([{numberFormat: {type: "DATE"}}, {validation: {condition: {type: "ONE_OF_LIST"}}}]);
});
describe("FakeGoogle row tags", () => {
  it("tagsFollowSortInsertDeleteMove", async () => {
    const fake = addPeopleFile();
    await fake.batch(
      FILE,
      ["id-ann", "id-bob", "id-cat"].map((value, index) => tagRequest(SHEET, index + 1, value)),
    );

    fake.sortSheet(FILE, SHEET, 0, false);
    expect(await taggedRows(fake)).toEqual([
      ["id-cat", 2],
      ["id-bob", 3],
      ["id-ann", 4],
    ]);

    fake.insertRow(FILE, SHEET, 2, ["Zed", ""]);
    expect(await taggedRows(fake)).toEqual([
      ["id-cat", 3],
      ["id-bob", 4],
      ["id-ann", 5],
    ]);

    await fake.batch(FILE, [
      {
        deleteDimension: {
          range: { sheetId: SHEET, dimension: "ROWS", startIndex: 2, endIndex: 3 },
        },
      },
    ]);
    expect(await taggedRows(fake)).toEqual([
      ["id-bob", 3],
      ["id-ann", 4],
    ]);

    await fake.batch(FILE, [
      {
        moveDimension: {
          source: { sheetId: SHEET, dimension: "ROWS", startIndex: 3, endIndex: 4 },
          destinationIndex: 1,
        },
      },
    ]);
    expect(await taggedRows(fake)).toEqual([
      ["id-ann", 2],
      ["id-bob", 4],
    ]);
  });

  it("copyDoesNotCopyTag", async () => {
    const fake = addPeopleFile();
    await fake.batch(FILE, [tagRequest(SHEET, 1, "id-ann")]);

    fake.copyRow(FILE, SHEET, 2, 5);

    const [rows] = await fake.read(FILE, ["'People'!A1:B5"]);
    expect(rows[4]).toEqual(["Ann", "id-ann"]);
    expect(await taggedRows(fake)).toEqual([["id-ann", 2]]);
  });

  it("cutPasteLeavesTagBehind", async () => {
    const fake = addPeopleFile();
    await fake.batch(FILE, [tagRequest(SHEET, 1, "id-ann")]);

    fake.cutPasteRow(FILE, SHEET, 2, 5);

    const [rows] = await fake.read(FILE, ["'People'!A1:B5"]);
    expect(rows[1]).toEqual([]);
    expect(rows[4]).toEqual(["Ann", "id-ann"]);
    expect(await taggedRows(fake)).toEqual([["id-ann", 2]]);
  });

  it("writeByTagHitsMovedRow", async () => {
    const fake = addPeopleFile();
    await fake.batch(
      FILE,
      ["id-ann", "id-bob", "id-cat"].map((value, index) => tagRequest(SHEET, index + 1, value)),
    );
    fake.sortSheet(FILE, SHEET, 0, false);

    await fake.writeByTag(FILE, TAG_KEY, "id-ann", [["Annie"]], "RAW");

    const [rows] = await fake.read(FILE, ["'People'!A1:B4"]);
    expect(rows[1]).toEqual(["Cat", "id-cat"]);
    expect(rows[3]).toEqual(["Annie", "id-ann"]);
    expect(fake.calls).toContain("writeByTag");
  });

  it("tagBudgetRejectsAt30000Chars", async () => {
    const grid = [
      ["Name", "WMT ID"],
      ...Array.from({ length: 715 }, (_, index) => [`P${index}`, ""]),
    ];
    const fake = new FakeGoogle({
      files: [{ id: FILE, name: "Workplace", sheets: [{ sheetId: SHEET, title: "People", grid }] }],
    });
    const requests = Array.from({ length: 714 }, (_, index) =>
      tagRequest(SHEET, index + 1, String(index).padStart(36, "0")),
    );
    await fake.batch(FILE, requests);
    expect(await fake.tags(FILE, SHEET, TAG_KEY)).toHaveLength(714);

    await expect(
      fake.batch(FILE, [tagRequest(SHEET, 715, "123456789012345678901234567890123456")]),
    ).rejects.toMatchObject({ status: 400 });
    expect(await fake.tags(FILE, SHEET, TAG_KEY)).toHaveLength(714);
  });

  it("reads an open-ended row range across populated rows", async () => {
    const fake = addPeopleFile();

    expect(await fake.read(FILE, ["'People'!A2:D"])).toEqual([
      [
        ["Ann", "id-ann"],
        ["Bob", "id-bob"],
        ["Cat", "id-cat"],
      ],
    ]);
  });

  it("copyPasteSnapshotsOverlappingSourcesWithoutCopyingTags", async () => {
    const fake = new FakeGoogle({
      files: [
        {
          id: FILE,
          name: "Workplace",
          sheets: [
            {
              sheetId: SHEET,
              title: "People",
              grid: [
                ["Name", "WMT ID"],
                ["A", "id-a"],
                ["B", "id-b"],
                ["C", "id-c"],
                ["D", "id-d"],
              ],
            },
          ],
        },
      ],
    });
    await fake.batch(
      FILE,
      ["id-a", "id-b", "id-c", "id-d"].map((value, index) =>
        tagRequest(SHEET, index + 1, value),
      ),
    );

    await fake.batch(FILE, [
      {
        copyPaste: {
          source: {
            sheetId: SHEET,
            startRowIndex: 1,
            endRowIndex: 5,
            startColumnIndex: 0,
            endColumnIndex: 2,
          },
          destination: {
            sheetId: SHEET,
            startRowIndex: 2,
            endRowIndex: 6,
            startColumnIndex: 0,
            endColumnIndex: 2,
          },
          pasteType: "PASTE_NORMAL",
        },
      },
    ]);

    const [rows] = await fake.read(FILE, ["'People'!A1:B6"]);
    expect(rows).toEqual([
      ["Name", "WMT ID"],
      ["A", "id-a"],
      ["A", "id-a"],
      ["B", "id-b"],
      ["C", "id-c"],
      ["D", "id-d"],
    ]);
    expect(await taggedRows(fake)).toEqual([
      ["id-a", 2],
      ["id-b", 3],
      ["id-c", 4],
      ["id-d", 5],
    ]);
  });

  it("copyPasteTreatsAnOmittedSourceEndAsThroughTheLastRow", async () => {
    const fake = new FakeGoogle({
      files: [
        {
          id: FILE,
          name: "Workplace",
          sheets: [
            {
              sheetId: SHEET,
              title: "People",
              grid: [
                ["Name", "WMT ID"],
                ["A", "id-a"],
                ["B", "id-b"],
                ["C", "id-c"],
                ["D", "id-d"],
              ],
            },
          ],
        },
      ],
    });

    await fake.batch(FILE, [
      {
        copyPaste: {
          source: { sheetId: SHEET, startRowIndex: 1, endColumnIndex: 2 },
          destination: { sheetId: SHEET, startRowIndex: 5 },
          pasteType: "PASTE_NORMAL",
        },
      },
    ]);
    const [unbounded] = await fake.read(FILE, ["'People'!A6:B9"]);
    expect(unbounded).toEqual([
      ["A", "id-a"],
      ["B", "id-b"],
      ["C", "id-c"],
      ["D", "id-d"],
    ]);

    await fake.batch(FILE, [
      {
        copyPaste: {
          source: { sheetId: SHEET, startRowIndex: 1, endColumnIndex: 2 },
          destination: { sheetId: SHEET, startRowIndex: 10, endRowIndex: 12 },
          pasteType: "PASTE_NORMAL",
        },
      },
    ]);
    const [bounded] = await fake.read(FILE, ["'People'!A11:B12"]);
    expect(bounded).toEqual([
      ["A", "id-a"],
      ["B", "id-b"],
    ]);
    const [beyond] = await fake.read(FILE, ["'People'!A13:B13"]);
    expect(beyond).toEqual([]);
  });

  it("writeRejectsWhenCannotEdit", async () => {
    const fake = addPeopleFile();
    fake.canEdit = false;

    await expect(
      fake.write(FILE, [{ range: "'People'!A2", values: [["Changed"]] }], "RAW"),
    ).rejects.toMatchObject({ status: 403 });
    expect((await fake.file(FILE)).canEdit).toBe(false);
    expect(await fake.read(FILE, ["'People'!A2"])).toEqual([[["Ann"]]]);
  });
});

describe("FakeGoogle columns", () => {
  it("reads the first data row's validation and format plus per-row formulas", async () => {
    const fake = new FakeGoogle({
      files: [
        {
          id: FILE,
          name: "Workplace",
          sheets: [
            {
              sheetId: SHEET,
              title: "People",
              grid: [
                ["Name", "Dept", "Score", "Office"],
                ["Ann", "Eng", "=A1", "x"],
                ["Bob", "Ops", "12", "y"],
              ],
              validations: {
                1: {
                  condition: {
                    type: "ONE_OF_LIST",
                    values: [{ userEnteredValue: "Eng" }, { userEnteredValue: "Ops" }],
                  },
                },
                3: {
                  condition: {
                    type: "ONE_OF_RANGE",
                    values: [{ userEnteredValue: "'Options'!A1:A2" }],
                  },
                },
              },
              numberFormats: { 2: { type: "NUMBER" } },
            },
          ],
        },
      ],
    });
    fake.addSheet(FILE, { sheetId: 12, title: "Options", grid: [["Eng"], ["Ops"]] });
    await fake.write(FILE, [{ range: "'People'!C2", values: [["=A1"]] }], "USER_ENTERED");

    const columns = await fake.columns(FILE, SHEET, 4);

    expect(columns[0].validation).toBeNull();
    expect(columns[1].validation).toEqual({
      condition: {
        type: "ONE_OF_LIST",
        values: [{ userEnteredValue: "Eng" }, { userEnteredValue: "Ops" }],
      },
    });
    expect(columns[1].formulas).toEqual([false, false]);
    expect(columns[2].numberFormat).toEqual({ type: "NUMBER" });
    expect(columns[2].formulas).toEqual([true, false]);
    expect(columns[3].rangeValues).toEqual(["Eng", "Ops"]);
    expect(columns[0].rangeValues).toBeNull();
  });

  it("distinguishes a RAW literal starting with = from a USER_ENTERED formula", async () => {
    const fake = new FakeGoogle({
      files: [
        {
          id: FILE,
          name: "Workplace",
          sheets: [
            {
              sheetId: SHEET,
              title: "People",
              grid: [
                ["Kind", "Flag"],
                ["literal", "=pending"],
                ["formula", "=pending"],
              ],
            },
          ],
        },
      ],
    });
    await fake.write(FILE, [{ range: "'People'!B2", values: [["=pending"]] }], "RAW");
    await fake.write(FILE, [{ range: "'People'!B3", values: [["=pending"]] }], "USER_ENTERED");

    const columns = await fake.columns(FILE, SHEET, 2);

    expect(columns[1].formulas).toEqual([false, true]);
  });
});

describe("FakeGoogle batched discovery and tag operations", () => {
  it("discovers sheet markers and row tags in one call", async () => {
    const fake = addPeopleFile();
    await fake.batch(FILE, [
      tagRequest(SHEET, 2, "id-bob"),
      {
        createDeveloperMetadata: {
          developerMetadata: {
            metadataKey: "wmt-settings",
            visibility: "DOCUMENT",
            location: { sheetId: SHEET },
          },
        },
      },
    ]);
    fake.calls.length = 0;
    const found = await fake.discover(FILE, TAG_KEY);
    expect(found.sheets).toEqual([
      { sheetId: SHEET, title: "People", hidden: false, metadataKeys: ["wmt-settings"] },
    ]);
    expect(found.tags[SHEET]).toMatchObject([{ value: "id-bob", row: 3 }]);
    expect(fake.calls).toEqual(["discover"]);
  });

  it("reads column info for several ranges in one call", async () => {
    const fake = addPeopleFile();
    await fake.write(FILE, [{ range: "'People'!B3", values: [["=A3"]] }], "USER_ENTERED");
    const [info] = await fake.grid(FILE, ["'People'!A2:ZZZ"]);
    expect(info.map((column) => column.formulas)).toEqual([
      [false, false, false],
      [false, true, false],
    ]);
  });

  it("writes and clears several tagged rows per call", async () => {
    const fake = addPeopleFile();
    await fake.batch(FILE, [tagRequest(SHEET, 1, "a"), tagRequest(SHEET, 2, "b"), tagRequest(SHEET, 3, "c")]);
    await fake.writeByTags(
      FILE,
      TAG_KEY,
      [
        { value: "a", columns: [["Annie"]] },
        { value: "b", columns: [[null], ["x"]] },
      ],
      "RAW",
    );
    await fake.clearByTags(FILE, TAG_KEY, ["c"]);
    expect(fake.getGrid(FILE, SHEET).slice(1)).toEqual([["Annie", "id-ann"], ["Bob", "x"], []]);
  });

  it("parses USER_ENTERED values like Sheets: apostrophes force text and formats apply", async () => {
    const fake = addPeopleFile();
    fake.userEnteredFormat = (value) => (value === "2026-12-09" ? "12/9/2026" : value);
    await fake.append(FILE, "People", [["'2026-12-09", "2026-12-09"]], "USER_ENTERED");
    expect(fake.getGrid(FILE, SHEET)[4]).toEqual(["2026-12-09", "12/9/2026"]);
  });
});
