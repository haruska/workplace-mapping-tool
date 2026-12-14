import { fireEvent, render, screen } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vitest";
import type { Workspace } from "../model/types";
import { createStore, type WmtStore } from "../sync/store";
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
      onOpenPerson={vi.fn()}
      onOpenGroups={vi.fn()}
      onEditPerson={vi.fn().mockResolvedValue(undefined)}
      onDeletePerson={vi.fn()}
      onAddLog={vi.fn()}
      onEditLog={vi.fn().mockResolvedValue(undefined)}
      onDeleteLog={vi.fn()}
      {...overrides}
    />
  );
}

function Live({ store }: { store: WmtStore }) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return state.workspace
    ? panel(state.workspace, { onEditPerson: store.actions.editPerson })
    : null;
}

it("opening a person shows values only, no inputs", async () => {
  const workspace = workspaceOf((await fieldWorkspace()).store);
  render(panel(workspace));

  expect(screen.queryAllByRole("textbox")).toHaveLength(0);
  expect(screen.queryAllByRole("combobox")).toHaveLength(0);
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  expect(screen.getByText("Team")).toBeTruthy();
});

it("edit saves to the Sheet on Save and discards on Cancel", async () => {
  const { api, store } = await fieldWorkspace();
  render(<Live store={store} />);

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Team"), { target: { value: "Blue" } });
  fireEvent.click(screen.getByLabelText("Red"));
  const score = screen.getByLabelText("Score");
  fireEvent.change(score, { target: { value: "9" } });
  fireEvent.blur(score);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await screen.findByRole("button", { name: "Edit" });
  const fresh = createStore(api, file);
  await fresh.actions.reload();
  expect(workspaceOf(fresh).people[0].values).toMatchObject({ Team: "Blue", Tags: "Blue", Score: "9" });

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Team"), { target: { value: "Red" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryAllByRole("combobox")).toHaveLength(0);
  await fresh.actions.reload();
  expect(workspaceOf(fresh).people[0].values.Team).toBe("Blue");
});

it("does not save a blank name", async () => {
  const workspace = workspaceOf((await fieldWorkspace()).store);
  const edit = vi.fn().mockResolvedValue(undefined);
  render(panel(workspace, { onEditPerson: edit }));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const name = screen.getByLabelText("Name");
  fireEvent.change(name, { target: { value: "  " } });
  fireEvent.blur(name);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(edit).not.toHaveBeenCalled();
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

it("deletes a person from the edit page after confirmation", async () => {
  const { workspace } = await deleteWorkspace();
  const ada = workspace.people.find((person) => person.name === "Ada");
  if (!ada) throw new Error("Ada did not load");
  const remove = vi.fn();
  render(panel(workspace, { person: ada, onDeletePerson: remove }));

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete person" }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Delete it" }));
  expect(remove).toHaveBeenCalledWith(ada.id);
});
