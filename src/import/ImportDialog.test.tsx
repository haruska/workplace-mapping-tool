import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, describe, expect, test } from "vitest";
import type { WmtStore } from "../sync/store";
import { fakeGoogle, openWorkspace, workspaceOf } from "../ui/test-support";
import { ImportDialog } from "./ImportDialog";

afterEach(cleanup);

function Harness({ store }: { store: WmtStore }) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return state.workspace ? (
    <ImportDialog
      workspace={state.workspace}
      canEdit={state.canEdit}
      actions={store.actions}
    />
  ) : null;
}

const writes = [
  "write",
  "append",
  "writeByTag",
  "writeByTags",
  "writeByMetadataIds",
  "clearByTag",
  "clearByMetadataIds",
  "batch",
];

async function open() {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email"],
      ["Ada", "ada@example.test"],
    ],
  });
  const store = await openWorkspace(api);
  const view = render(<Harness store={store} />);
  api.calls.length = 0;
  return { api, store, view };
}

function paste(text: string) {
  fireEvent.change(screen.getByLabelText(/Cells from Google Sheets or Excel/), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Use pasted cells" }));
}

describe("ImportDialog", () => {
  test("previewShowsRowErrorsBeforeWriting", async () => {
    const { api, store } = await open();

    paste(
      [
        "Name,Email",
        "New Person,new@example.test",
        ",missing@example.test",
      ].join("\n"),
    );

    expect(await screen.findByText("People created: 1")).toBeTruthy();
    expect(await screen.findByText("Rows to import (1)")).toBeTruthy();
    expect(await screen.findByText("New person: New Person")).toBeTruthy();
    expect(await screen.findByText("Rows that will be skipped (1)")).toBeTruthy();
    expect(await screen.findByText("Row 3: name is required")).toBeTruthy();
    // Previewing is pure: no API writes happen until the editor confirms.
    expect(api.calls.filter((call) => writes.includes(call))).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Import" }));

    await waitFor(() =>
      expect(workspaceOf(store).people.map((person) => person.name)).toContain(
        "New Person",
      ),
    );
    expect(api.calls.filter((call) => call === "append").length).toBeGreaterThan(0);
  });

  test("creates new contact fields for unmapped columns", async () => {
    const { store } = await open();

    paste(
      [
        "Name,Email,Department",
        "New Person,new@example.test,Front desk",
      ].join("\n"),
    );
    expect(await screen.findByText("Fields created: 1")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Import" }));

    await waitFor(() =>
      expect(
        workspaceOf(store).people.find((person) => person.name === "New Person")
          ?.values.Department,
      ).toBe("Front desk"),
    );
    expect(
      workspaceOf(store).contactFields.find(
        (field) => field.header === "Department",
      )?.type,
    ).toBe("text");
  });

  test("reports success as a status, not an alert, when no handler takes it", async () => {
    await open();
    paste(["Name,Email", "New Person,new@example.test"].join("\n"));
    await screen.findByText("People created: 1");
    fireEvent.click(screen.getByRole("button", { name: "Import" }));

    const status = await screen.findByRole("status");
    expect(status.textContent).toMatch(/1 person created/);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("a revoked permission is reported as not applied and keeps the input", async () => {
    const { api, store } = await open();

    paste(["Name,Email", "New Person,new@example.test"].join("\n"));
    await screen.findByText("People created: 1");
    api.canEdit = false;
    fireEvent.click(screen.getByRole("button", { name: "Import" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Import was not applied/);
    expect(alert.textContent).toMatch(/read-only/);
    expect(
      (screen.getByLabelText(
        /Cells from Google Sheets or Excel/,
      ) as HTMLTextAreaElement).value,
    ).toContain("New Person");
    expect(workspaceOf(store).people.map((person) => person.name)).not.toContain(
      "New Person",
    );
  });

  test("a row changed after preview is reported and the input is kept", async () => {
    const { api, store } = await open();
    await store.actions.addField("contact", "Department", "text");
    const column = api.getGrid("workbook", 1)[0].indexOf("Department");
    if (column < 0) throw new Error("Department was not created");

    paste(["Name,Department", "Ada,New department"].join("\n"));
    await screen.findByText("People updated: 1");
    api.setCell("workbook", 1, 2, column, "Changed in Sheets");
    fireEvent.click(screen.getByRole("button", { name: "Import" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Imported 0 of 1 row/);
    expect(alert.textContent).toMatch(/changed in Sheets/);
    expect(api.getGrid("workbook", 1)[1][column]).toBe("Changed in Sheets");
    expect(
      (screen.getByLabelText(
        /Cells from Google Sheets or Excel/,
      ) as HTMLTextAreaElement).value,
    ).toContain("Ada,New department");
  });

  test("flags a formula-backed target before creating a new field", async () => {
    const { api, store } = await open();
    await store.actions.addField("contact", "Notes", "text");
    const column = api.getGrid("workbook", 1)[0].indexOf("Notes");
    if (column < 0) throw new Error("Notes was not created");
    await api.batch("workbook", [
      {
        updateCells: {
          start: { sheetId: 1, rowIndex: 1, columnIndex: column },
          fields: "userEnteredValue",
          rows: [{ values: [{ userEnteredValue: { formulaValue: "=1+1" } }] }],
        },
      },
    ]);
    await store.actions.reload();

    paste(
      ["Name,Notes,Department", "Ada,updated,Front desk"].join("\n"),
    );

    await screen.findByText("Row 2: Notes is a formula and cannot be updated");
    expect(screen.queryByText("Fields created: 1")).toBeNull();
    const importButton = screen.getByRole("button", { name: "Import" });
    expect((importButton as HTMLButtonElement).disabled).toBe(true);
  });

  test("rendersMarkupLiterally in the preview", async () => {
    await open();

    paste(["Person,Date", "<b>Mallory</b>,2026-12-01"].join("\n"));
    fireEvent.click(screen.getByLabelText("Conversations"));

    const error = await screen.findByText(
      "Row 2: person not found: <b>Mallory</b>",
    );
    expect(error.textContent).toBe("Row 2: person not found: <b>Mallory</b>");
    expect(screen.getByRole("region", { name: "Import preview" }).querySelector("b")).toBeNull();
  });
});
