import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vitest";
import type { Workspace } from "../model/types";
import type { WmtStore } from "../sync/store";
import { PersonPanel, type PersonPanelProps } from "./PersonPanel";
import { fakeGoogle, file, openWorkspace, workspaceOf } from "./test-support";

async function fieldWorkspace() {
  const api = fakeGoogle({
    grid: [
      ["Name", "Team", "Tags", "Start", "Score", "Office", "Badge"],
      ["Ada", "Red", "Red, Blue", "2026-12-01", "7", "North", ""],
    ],
    validations: {
      1: {
        condition: {
          type: "ONE_OF_LIST",
          values: [{ userEnteredValue: "Red" }, { userEnteredValue: "Blue" }],
        },
      },
      2: {
        condition: {
          type: "ONE_OF_LIST",
          values: [{ userEnteredValue: "Red" }, { userEnteredValue: "Blue" }],
        },
        multipleSelections: true,
      },
      5: {
        condition: {
          type: "ONE_OF_RANGE",
          values: [{ userEnteredValue: "=Options!A2:A" }],
        },
      },
    },
    numberFormats: { 3: { type: "DATE" }, 4: { type: "NUMBER" } },
    extraSheets: [{ sheetId: 2, title: "Options", grid: [["North"], ["South"]] }],
  });
  await api.write(file, [{ range: "'Contacts'!G2", values: [["=1+1"]] }], "USER_ENTERED");
  return { api, store: await openWorkspace(api, { name: "Name" }) };
}

function panel(
  workspace: Workspace,
  overrides: Partial<PersonPanelProps> = {},
) {
  return (
    <PersonPanel
      workspace={workspace}
      person={workspace.people[0]}
      fileId={file}
      canEdit
      meEmail={null}
      onClose={vi.fn()}
      onEditPerson={vi.fn().mockResolvedValue(undefined)}
      onDeletePerson={vi.fn()}
      onAddField={vi.fn()}
      onAddLogField={vi.fn()}
      onAddLogOption={vi.fn()}
      onAddOption={vi.fn()}
      onRenameField={vi.fn()}
      onRenameOption={vi.fn()}
      onRemoveOption={vi.fn()}
      onRenameLogField={vi.fn()}
      onRenameLogOption={vi.fn()}
      onRemoveLogOption={vi.fn()}
      onAddLog={vi.fn()}
      onEditLog={vi.fn().mockResolvedValue(undefined)}
      onDeleteLog={vi.fn()}
      {...overrides}
    />
  );
}

it("editFieldsByType", async () => {
  const workspace = workspaceOf((await fieldWorkspace()).store);
  const edit = vi.fn().mockResolvedValue(undefined);
  render(panel(workspace, { onEditPerson: edit }));
  const person = workspace.people[0];

  expect(
    screen.getByRole("link", { name: /Open row in Sheets/ }).getAttribute("href"),
  ).toBe(`https://docs.google.com/spreadsheets/d/${file}/edit#gid=1&range=A${person.row}`);

  const team = screen.getByLabelText("Team") as HTMLSelectElement;
  expect(team.tagName).toBe("SELECT");
  expect(team.value).toBe("Red");
  fireEvent.change(team, { target: { value: "Blue" } });
  expect(edit).toHaveBeenLastCalledWith(person.id, { Team: "Blue" });

  const red = screen.getByLabelText("Red") as HTMLInputElement;
  expect(red.checked).toBe(true);
  fireEvent.click(red);
  expect(edit).toHaveBeenLastCalledWith(person.id, { Tags: { option: "Red", checked: false } });

  const start = screen.getByLabelText("Start") as HTMLInputElement;
  expect(start.type).toBe("date");
  expect(start.value).toBe("2026-12-01");
  edit.mockClear();
  fireEvent.change(start, { target: { value: "2026-12-05" } });
  expect(start.value).toBe("2026-12-05");
  expect(edit).not.toHaveBeenCalled();
  fireEvent.blur(start);
  expect(edit).toHaveBeenLastCalledWith(person.id, { Start: "2026-12-05" });

  const score = screen.getByLabelText("Score") as HTMLInputElement;
  expect(score.type).toBe("number");
  expect(score.value).toBe("7");
  fireEvent.change(score, { target: { value: "9" } });
  fireEvent.blur(score);
  expect(edit).toHaveBeenLastCalledWith(person.id, { Score: "9" });

  expect(screen.queryByLabelText("Badge")).toBeNull();
  expect(screen.getByText("=1+1")).toBeTruthy();
  expect(screen.getByText(/Formula in Sheets/)).toBeTruthy();

  const name = screen.getByLabelText("Name") as HTMLInputElement;
  edit.mockClear();
  fireEvent.change(name, { target: { value: "  " } });
  fireEvent.blur(name);
  expect(name.value).toBe("Ada");
  expect(edit).not.toHaveBeenCalled();

  fireEvent.change(name, { target: { value: "  Ada  " } });
  fireEvent.blur(name);
  expect(edit).toHaveBeenLastCalledWith(person.id, { Name: "Ada" });

  const office = screen.getByLabelText("Office") as HTMLSelectElement;
  expect(Array.from(office.options).map((option) => option.text)).toContain("North");
  expect(screen.getByRole("link", { name: "Edit options in Sheets" }).getAttribute("href")).toBe(
    `https://docs.google.com/spreadsheets/d/${file}/edit`,
  );
  expect(screen.queryByLabelText("New option for Office")).toBeNull();
});

it("addFieldAndOption", async () => {
  const workspace = workspaceOf((await fieldWorkspace()).store);
  const addField = vi.fn();
  const addOption = vi.fn();
  render(panel(workspace, { onAddField: addField, onAddOption: addOption }));

  fireEvent.change(screen.getByLabelText("New option for Team"), { target: { value: "Green" } });
  fireEvent.click(screen.getByRole("button", { name: "Add option to Team" }));
  expect(addOption).toHaveBeenCalledWith("Team", "Green");

  fireEvent.change(screen.getByLabelText("Field name"), { target: { value: "Region" } });
  fireEvent.change(screen.getByLabelText("Field type"), { target: { value: "select" } });
  fireEvent.change(screen.getByLabelText("Field options"), {
    target: { value: "North, South" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add field" }));
  expect(addField).toHaveBeenCalledWith("Region", "select", ["North", "South"]);
});

it("renames fields and options from the panel", async () => {
  const { store } = await fieldWorkspace();
  const workspace = workspaceOf(store);
  render(
    panel(workspace, {
      onRenameOption: (header, from, to) =>
        store.actions.renameOption("contact", header, from, to),
      onRemoveOption: (header, option) =>
        store.actions.removeOption("contact", header, option),
      onRenameField: (header, to) =>
        store.actions.renameField("contact", header, to),
    }),
  );

  const redRow = screen.getByLabelText("Option Red of Team").closest("li");
  if (!redRow) throw new Error("The option row did not render");
  fireEvent.change(screen.getByLabelText("Option Red of Team"), {
    target: { value: "Crimson" },
  });
  fireEvent.click(within(redRow).getByRole("button", { name: "Rename option" }));
  await waitFor(() =>
    expect(
      workspaceOf(store).contactFields.find((field) => field.header === "Team")
        ?.options,
    ).toContain("Crimson"),
  );

  const blueRow = screen.getByLabelText("Option Blue of Team").closest("li");
  if (!blueRow) throw new Error("The Blue option row did not render");
  fireEvent.click(within(blueRow).getByRole("button", { name: "Remove option" }));
  await waitFor(() =>
    expect(
      workspaceOf(store).contactFields.find((field) => field.header === "Team")
        ?.options,
    ).not.toContain("Blue"),
  );

  const teamField = screen
    .getByLabelText("Field name: Team")
    .closest<HTMLElement>(".person-field");
  if (!teamField) throw new Error("The field did not render");
  fireEvent.change(screen.getByLabelText("Field name: Team"), {
    target: { value: "Crew" },
  });
  fireEvent.click(within(teamField).getByRole("button", { name: "Rename field" }));
  await waitFor(() =>
    expect(
      workspaceOf(store).contactFields.some((field) => field.header === "Crew"),
    ).toBe(true),
  );
});

it("a dropdown-less multiselect field is toggleable after reload", async () => {
  const { store } = await fieldWorkspace();
  await store.actions.addField("contact", "Skills", "multiselect", [
    "Rust",
    "Go",
  ]);
  function LivePanel() {
    const state = useSyncExternalStore(store.subscribe, store.get);
    return panel(state.workspace!, { onEditPerson: store.actions.editPerson });
  }
  render(<LivePanel />);

  const rust = (await screen.findByLabelText("Rust")) as HTMLInputElement;
  expect(rust.type).toBe("checkbox");
  fireEvent.click(rust);
  await waitFor(() =>
    expect(workspaceOf(store).people[0].values.Skills).toBe("Rust"),
  );
});

it("persists both multiselect toggles made before the first save resolves", async () => {
  const { store } = await fieldWorkspace();
  function LivePanel() {
    const state = useSyncExternalStore(store.subscribe, store.get);
    return panel(state.workspace!, { onEditPerson: store.actions.editPerson });
  }
  render(<LivePanel />);
  const red = screen.getByLabelText<HTMLInputElement>("Red");
  const blue = screen.getByLabelText<HTMLInputElement>("Blue");
  fireEvent.click(red);
  fireEvent.click(blue);
  expect(red.checked).toBe(false);
  expect(blue.checked).toBe(false);

  await act(async () => { await store.actions.reload(); });
  expect(workspaceOf(store).people[0].values.Tags ?? "").toBe("");
  expect(red.checked).toBe(false);
  expect(blue.checked).toBe(false);
});

it("reconciles a failed select save without undoing other queued edits", async () => {
  const { api, store } = await fieldWorkspace();
  function LivePanel() {
    const state = useSyncExternalStore(store.subscribe, store.get);
    return panel(state.workspace!, { onEditPerson: store.actions.editPerson });
  }
  render(<LivePanel />);
  api.beforeNextWrite(() => { throw new Error("Write rejected"); });
  const team = screen.getByLabelText<HTMLSelectElement>("Team");
  const office = screen.getByLabelText<HTMLSelectElement>("Office");
  fireEvent.change(team, { target: { value: "Blue" } });
  fireEvent.change(office, { target: { value: "South" } });
  expect(team.value).toBe("Blue");
  expect(office.value).toBe("South");

  await act(async () => { await store.actions.reload(); });
  expect(team.value).toBe("Red");
  expect(office.value).toBe("South");
  expect(workspaceOf(store).people[0].values).toMatchObject({ Team: "Red", Office: "South" });
});

it("reverts only the failed toggle when another option saves", async () => {
  const { api, store } = await fieldWorkspace();
  function LivePanel() {
    const state = useSyncExternalStore(store.subscribe, store.get);
    return panel(state.workspace!, { onEditPerson: store.actions.editPerson });
  }
  render(<LivePanel />);
  api.beforeNextWrite(() => { throw new Error("Write rejected"); });
  const red = screen.getByLabelText<HTMLInputElement>("Red");
  const blue = screen.getByLabelText<HTMLInputElement>("Blue");
  fireEvent.click(red);
  fireEvent.click(blue);
  expect(red.checked).toBe(false);
  expect(blue.checked).toBe(false);
  await act(async () => { await store.actions.reload(); });
  expect(workspaceOf(store).people[0].values.Tags).toBe("Red");
  expect(red.checked).toBe(true);
  expect(blue.checked).toBe(false);
});

async function deleteWorkspace(): Promise<{ store: WmtStore; workspace: Workspace }> {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email"],
      ["Ada", "ada@example.test"],
      ["Grace", "grace@example.test"],
    ],
  });
  const store = await openWorkspace(api);
  const start = workspaceOf(store);
  const ada = start.people.find((person) => person.name === "Ada");
  const grace = start.people.find((person) => person.name === "Grace");
  if (!ada || !grace) throw new Error("People did not load");
  const graphId = start.graphs[0].id;
  await store.actions.addNode(graphId, ada.id, 0, 0);
  await store.actions.addNode(graphId, grace.id, 200, 0);
  const nodes = workspaceOf(store).nodes;
  const adaNode = nodes.find((node) => node.subjectId === ada.id);
  const graceNode = nodes.find((node) => node.subjectId === grace.id);
  if (!adaNode || !graceNode) throw new Error("Nodes did not load");
  await store.actions.addEdge(graphId, adaNode.id, graceNode.id);
  await store.actions.addLog({
    personId: ada.id,
    organizerId: null,
    date: "2026-12-01",
    notes: "First",
    assessment: null,
  });
  await store.actions.addLog({
    personId: ada.id,
    organizerId: null,
    date: "2026-12-02",
    notes: "Second",
    assessment: null,
  });
  return { store, workspace: workspaceOf(store) };
}

it("deletePersonConfirmsCounts", async () => {
  const { workspace } = await deleteWorkspace();
  const ada = workspace.people.find((person) => person.name === "Ada");
  if (!ada) throw new Error("Ada did not load");
  const remove = vi.fn();
  render(
    panel(workspace, {
      person: ada,
      onDeletePerson: remove,
    }),
  );

  fireEvent.click(screen.getByRole("button", { name: "Delete person" }));
  expect(remove).not.toHaveBeenCalled();
  expect(screen.getByText(/2 logs/)).toBeTruthy();
  expect(screen.getByText(/1 node/)).toBeTruthy();
  expect(screen.getByText(/1 edge/)).toBeTruthy();
  expect(screen.getByText(/blank row/)).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Delete it" }));
  expect(remove).toHaveBeenCalledWith(ada.id);
});
