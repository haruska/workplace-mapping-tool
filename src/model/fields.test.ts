import { describe, expect, it } from "vitest";
import { fieldFromSheet } from "./fields";

const column = 2;
const noFormulas: boolean[] = [];

describe("fieldFromSheet", () => {
  it("reads a dropdown list as a select field with its options", () => {
    expect(
      fieldFromSheet(
        "Dept",
        column,
        {
          condition: {
            type: "ONE_OF_LIST",
            values: [{ userEnteredValue: "Engineering" }, { userEnteredValue: "Ops" }],
          },
        },
        undefined,
        noFormulas,
        [],
      ),
    ).toEqual({
      header: "Dept",
      column,
      type: "select",
      options: ["Engineering", "Ops"],
      optionsFromRange: false,
      formula: [],
    });
  });

  it("marks a range-backed dropdown and leaves its options to the sheet", () => {
    const field = fieldFromSheet(
      "Dept",
      column,
      {
        condition: {
          type: "ONE_OF_RANGE",
          values: [{ userEnteredValue: "Options!A2:A" }],
        },
      },
      undefined,
      noFormulas,
      [],
    );

    expect(field.type).toBe("select");
    expect(field.optionsFromRange).toBe(true);
    expect(field.options).toEqual([]);
  });

  it("reads a multi-selection dropdown as multiselect", () => {
    const field = fieldFromSheet(
      "Skills",
      column,
      {
        condition: {
          type: "ONE_OF_LIST",
          values: [{ userEnteredValue: "Rust" }, { userEnteredValue: "TypeScript" }],
        },
        multipleSelections: true,
      },
      undefined,
      noFormulas,
      [],
    );

    expect(field).toMatchObject({ type: "multiselect", options: ["Rust", "TypeScript"] });
  });

  it("reads a column recorded in settings as multiselect", () => {
    const field = fieldFromSheet(
      "Skills",
      column,
      {
        condition: {
          type: "ONE_OF_LIST",
          values: [{ userEnteredValue: "Rust" }],
        },
      },
      undefined,
      noFormulas,
      ["Skills"],
    );

    expect(field.type).toBe("multiselect");
  });

  it("reads a dropdown-less multiselect field with persisted options", () => {
    expect(
      fieldFromSheet(
        "Skills",
        column,
        undefined,
        undefined,
        noFormulas,
        ["Skills"],
        ["Rust", "Go"],
      ),
    ).toMatchObject({
      header: "Skills",
      type: "multiselect",
      options: ["Rust", "Go"],
      optionsFromRange: false,
    });
  });

  it("reads a number format as numeric", () => {
    expect(
      fieldFromSheet("Headcount", column, undefined, { type: "NUMBER" }, noFormulas, []).type,
    ).toBe("numeric");
  });

  it("reads a date format or date rule as date", () => {
    expect(
      fieldFromSheet("Started", column, undefined, { type: "DATE" }, noFormulas, []).type,
    ).toBe("date");
    expect(
      fieldFromSheet(
        "Started",
        column,
        { condition: { type: "DATE_IS_VALID" } },
        undefined,
        noFormulas,
        [],
      ).type,
    ).toBe("date");
  });

  it("falls back to text and preserves formula flags", () => {
    expect(
      fieldFromSheet("Notes", column, undefined, { type: "TEXT" }, [false, true], []),
    ).toEqual({
      header: "Notes",
      column,
      type: "text",
      options: [],
      optionsFromRange: false,
      formula: [false, true],
    });
  });
});
