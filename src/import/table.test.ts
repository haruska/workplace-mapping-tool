import { describe, expect, test } from "vitest";
import { decodeUtf8, parseTable } from "./table";

describe("decodeUtf8", () => {
  test("decodes UTF-8 and refuses other encodings", () => {
    expect(
      decodeUtf8(
        new Uint8Array([0xef, 0xbb, 0xbf, 0x4a, 0x6f, 0x73, 0xc3, 0xa9]),
      ),
    ).toBe("José");
    // 0xE9 is "é" in Windows-1252 and invalid on its own in UTF-8.
    expect(() =>
      decodeUtf8(
        new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0x0a, 0x4a, 0x6f, 0x73, 0xe9, 0x0a]),
      ),
    ).toThrow(
      'File is not UTF-8 — re-save it as "CSV UTF-8" and try again',
    );
  });
});

describe("parseTable", () => {
  test("parses csv with a bom and quotes", () => {
    const table = parseTable(
      '\uFEFFName,Notes\r\n"Doe, Jane","said ""hi"""\r\n',
    );
    expect(table.headers).toEqual(["Name", "Notes"]);
    expect(table.rows).toEqual([["Doe, Jane", 'said "hi"']]);
  });

  test("parses tsv with a quoted newline", () => {
    const table = parseTable('Name\tNotes\nEvan\t"line1\nline2"\n');
    expect(table.rows[0][1]).toBe("line1\nline2");
  });

  test("detects a tab after a quoted newline in the first header", () => {
    const table = parseTable('"Start\nDate"\tName\n2026-01-01\tEvan\n');
    expect(table.headers).toEqual(["Start\nDate", "Name"]);
    expect(table.rows).toEqual([["2026-01-01", "Evan"]]);

    // An escaped quote does not end the quoted header early.
    const escaped = parseTable('"Say ""hi\nthere"""\tName\nx\ty\n');
    expect(escaped.headers).toEqual(['Say "hi\nthere"', "Name"]);
  });

  test("parses crlf tsv and truncates long rows", () => {
    const table = parseTable("a\tb\r\n1\t2\r\n3\t4\t5\r\n");
    expect(table.headers).toEqual(["a", "b"]);
    expect(table.rows).toEqual([
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  test("a tab on a later line does not make csv a tsv", () => {
    const table = parseTable("a,b\n1\t2,3\n");
    expect(table.headers).toEqual(["a", "b"]);
    expect(table.rows).toEqual([["1\t2", "3"]]);
  });

  test("an unterminated quote swallows the rest into one header", () => {
    const table = parseTable('"Name\tNotes\nEvan\tx\n');
    expect(table.headers).toEqual(["Name\tNotes\nEvan\tx"]);
    expect(table.rows).toEqual([]);
  });

  test("a mid-field quote does not hide the header line break", () => {
    const table = parseTable('Height 5",Name\nx,a\tb\n');
    expect(table.headers).toEqual(['Height 5"', "Name"]);
    expect(table.rows).toEqual([["x", "a\tb"]]);
  });

  test("a tab inside a quoted header cell keeps csv", () => {
    const table = parseTable('"a\nb\tc",d\n1,2\n');
    expect(table.headers).toEqual(["a\nb\tc", "d"]);
    expect(table.rows).toEqual([["1", "2"]]);
  });

  test("tsv with a comma quote in the header stays tsv", () => {
    const table = parseTable('Name,"Role\tDept"\nAlice\tDev\n');
    expect(table.headers).toEqual(["Name,\"Role", 'Dept"']);
    expect(table.rows).toEqual([["Alice", "Dev"]]);
  });

  test("pads short rows and keeps blank records", () => {
    const table = parseTable("a,b,c\n1\n,,\n2,3,4,5\n");
    expect(table.rows).toEqual([
      ["1", "", ""],
      ["", "", ""],
      ["2", "3", "4"],
    ]);
  });

  test("trims header cells and keeps whitespace in rows", () => {
    const table = parseTable(" Name , Notes \n  , \t \nA,B\n");
    expect(table.headers).toEqual(["Name", "Notes"]);
    expect(table.rows).toEqual([
      ["  ", " \t "],
      ["A", "B"],
    ]);
  });

  test("empty input is an error", () => {
    expect(() => parseTable("")).toThrow("No header row");
    expect(() => parseTable("\n")).toThrow("No header row");
  });
});
