import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { setupWorkbook } from "../sync/connect";
import { fakeGoogle, file, openApp } from "./test-support";

it("connectConfirmsGuessedColumns", async () => {
  const api = fakeGoogle({
    grid: [
      ["Full Name", "E-mail Address", "Cell", "Dept"],
      ["Ada", "ada@example.test", "555-0100", "Ops"],
      ["Grace", "grace@example.test", "555-0101", "Sales"],
    ],
  });
  await openApp(api);

  const name = (await screen.findByLabelText("Name column")) as HTMLSelectElement;
  expect(name.value).toBe("Full Name");
  expect((screen.getByLabelText("Email column") as HTMLSelectElement).value).toBe(
    "E-mail Address",
  );
  expect((screen.getByLabelText("Phone column") as HTMLSelectElement).value).toBe("Cell");
  expect(screen.getByText("Ada, Grace")).toBeTruthy();
  expect(screen.getByText(/Sort the whole contact sheet/)).toBeTruthy();

  const connect = screen.getByRole("button", { name: "Connect sheet" }) as HTMLButtonElement;
  expect(connect.disabled).toBe(false);
  fireEvent.change(name, { target: { value: "" } });
  expect(connect.disabled).toBe(true);
  fireEvent.change(name, { target: { value: "Full Name" } });
  expect(connect.disabled).toBe(false);

  fireEvent.click(connect);
  await screen.findByRole("button", { name: "Ada" });
  const [contact] = (await api.sheets(file)).filter((sheet) => sheet.title === "Contacts");
  expect(api.getGrid(file, contact.sheetId)[0]).toContain("WMT ID");
});

it("connectRemapsMissingHeader", async () => {
  const api = fakeGoogle({ grid: [["Name", "Email"], ["Ada", "ada@example.test"]] });
  await setupWorkbook(api, file, { sheetId: 1, mapping: { name: "Name", email: "Email" } });
  api.setCell(file, 1, 1, 0, "Full Name");

  await openApp(api);

  const name = await screen.findByLabelText("Name column");
  expect(screen.getByRole("option", { name: "Name (missing)" })).toBeTruthy();
  fireEvent.change(name, { target: { value: "Full Name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save column mapping" }));

  await screen.findByRole("button", { name: "Ada" });
  expect(screen.queryByText(/missing from the contact tab/)).toBeNull();
});

it("viewerSeesUnmappedHeaderNotice", async () => {
  const api = fakeGoogle({ grid: [["Name", "Email"], ["Ada", "ada@example.test"]] });
  await setupWorkbook(api, file, { sheetId: 1, mapping: { name: "Name", email: "Email" } });
  api.setCell(file, 1, 1, 0, "Full Name");
  api.canEdit = false;

  await openApp(api);

  await screen.findByText(/restore the headers WMT needs/);
  expect(screen.queryByRole("button", { name: "Save column mapping" })).toBeNull();
});
