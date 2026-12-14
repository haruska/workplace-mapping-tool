import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vitest";
import { planImport, suggestColumns } from "../import/importModel";
import { parseTable } from "../import/table";
import { derivedGroups } from "../model/groups";
import { createStore, type WmtStore } from "../sync/store";
import { GroupsView } from "./GroupsView";
import { fakeGoogle, file, openWorkspace, workspaceOf } from "./test-support";

function Harness({ store, onOpenPerson }: { store: WmtStore; onOpenPerson: (id: string) => void }) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return state.workspace ? <GroupsView workspace={state.workspace} onOpenPerson={onOpenPerson} /> : null;
}

async function departments() {
  const api = fakeGoogle({
    grid: [
      ["Name", "Department", "Shift"],
      ["Ada", "Kitchen", "Day"],
      ["Grace", "Front desk", "Night"],
      ["Lin", "Kitchen", "Night"],
    ],
    validations: {
      1: { condition: { type: "ONE_OF_LIST", values: [{ userEnteredValue: "Kitchen" }, { userEnteredValue: "Front desk" }] } },
      2: { condition: { type: "ONE_OF_LIST", values: [{ userEnteredValue: "Day" }, { userEnteredValue: "Night" }] } },
    },
  });
  return { api, store: await openWorkspace(api, { name: "Name" }) };
}

function members(store: WmtStore, field: string, name: string) {
  return derivedGroups(workspaceOf(store))
    .find((section) => section.field.header === field)
    ?.groups.find((group) => group.name === name)
    ?.members.map((person) => person.name);
}

it("groups come from dropdown fields and follow edits to a person", async () => {
  const { store } = await departments();
  expect(members(store, "Department", "Kitchen")).toEqual(["Ada", "Lin"]);
  expect(members(store, "Shift", "Night")).toEqual(["Grace", "Lin"]);

  const lin = workspaceOf(store).people.find((person) => person.name === "Lin")!;
  await store.actions.editPerson(lin.id, { Department: "Front desk" });
  expect(members(store, "Department", "Kitchen")).toEqual(["Ada"]);
  expect(members(store, "Department", "Front desk")).toEqual(["Grace", "Lin"]);
});

it("a grouping field can be turned off and the setting survives reload", async () => {
  const { api, store } = await departments();
  await store.actions.setGroupingField("Shift", false);
  const fresh = createStore(api, file);
  await fresh.actions.reload();
  expect(derivedGroups(workspaceOf(fresh)).map((section) => section.field.header)).toEqual(["Department"]);

  await fresh.actions.setGroupingField("Shift", true);
  expect(derivedGroups(workspaceOf(fresh)).map((section) => section.field.header)).toEqual(["Department", "Shift"]);
});

it("a group page lists its members and opens a person", async () => {
  const { store } = await departments();
  const open = vi.fn();
  render(<Harness store={store} onOpenPerson={open} />);

  fireEvent.click(screen.getByRole("button", { name: /^Kitchen/ }));
  fireEvent.click(screen.getByRole("button", { name: "Lin" }));
  expect(open).toHaveBeenCalledWith(workspaceOf(store).people.find((person) => person.name === "Lin")!.id);
  expect(screen.queryAllByRole("textbox")).toHaveLength(0);
});

it("importing the sample CSV yields Department and Shift groups", async () => {
  const api = fakeGoogle({ grid: [["Name", "Email", "Phone"]] });
  const store = await openWorkspace(api, { name: "Name", email: "Email", phone: "Phone" });
  const table = parseTable(readFileSync("public/samples/roster.csv", "utf8"));
  const columns = suggestColumns("people", table.headers, workspaceOf(store));
  const plan = planImport(workspaceOf(store), "people", table, columns);
  expect((await store.actions.applyImport({ apply: plan.apply }))?.status).toBe("done");

  const fields = derivedGroups(workspaceOf(store)).map((section) => section.field.header);
  expect(fields).toEqual(expect.arrayContaining(["Department", "Shift"]));
  const total = derivedGroups(workspaceOf(store))
    .find((section) => section.field.header === "Department")!
    .groups.reduce((sum, group) => sum + group.members.length, 0);
  expect(total).toBe(table.rows.filter((row) => row.some((cell) => cell.trim())).length);
});

it("plain text columns with shared values are groups; unique or long text is not", async () => {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email", "Department", "Badge", "Notes"],
      ["Ada", "ada@example.test", "Kitchen", "A1", "x".repeat(80)],
      ["Grace", "grace@example.test", "Front desk", "B2", "x".repeat(80)],
      ["Lin", "lin@example.test", "Kitchen", "C3", ""],
    ],
  });
  const store = await openWorkspace(api, { name: "Name", email: "Email" });
  expect(derivedGroups(workspaceOf(store)).map((section) => section.field.header)).toEqual(["Department"]);
  expect(members(store, "Department", "Kitchen")).toEqual(["Ada", "Lin"]);
});
