import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vitest";
import type { Workspace } from "../model/types";
import { localDate } from "./localDate";
import { LogsList, type LogsListProps } from "./LogsList";
import { fakeGoogle, file, openWorkspace, workspaceOf } from "./test-support";

const people = [
  ["Name", "Email"],
  ["Ada", "ada@example.test"],
  ["Grace", "grace@example.test"],
];

async function logsWorkspace() {
  const api = fakeGoogle({ grid: people });
  const store = await openWorkspace(api);
  const start = workspaceOf(store);
  const ada = start.people.find((person) => person.name === "Ada");
  const grace = start.people.find((person) => person.name === "Grace");
  if (!ada || !grace) throw new Error("People did not load");
  await store.actions.addLog({
    personId: grace.id,
    organizerId: ada.id,
    date: "2026-12-01",
    notes: "First chat",
    assessment: 3,
  });
  return { api, store, ada, grace };
}

function list(workspace: Workspace, graceId: string, overrides: Partial<LogsListProps> = {}) {
  return (
    <LogsList
      logs={workspace.logs}
      logFields={workspace.logFields}
      people={workspace.people}
      personId={graceId}
      canEdit
      meEmail="ada@example.test"
      fileId="workbook"
      onAdd={vi.fn()}
      onEdit={vi.fn().mockResolvedValue(undefined)}
      onDelete={vi.fn()}
      onAddField={vi.fn()}
      onAddOption={vi.fn()}
      onRenameField={vi.fn()}
      onRenameOption={vi.fn()}
      onRemoveOption={vi.fn()}
      {...overrides}
    />
  );
}

it("logsAddEditDeleteWithOrganizerPreselectedByEmail", async () => {
  const { store, ada, grace } = await logsWorkspace();
  const workspace = workspaceOf(store);
  const log = workspace.logs[0];
  const add = vi.fn();
  const edit = vi.fn().mockResolvedValue(undefined);
  const remove = vi.fn();
  render(list(workspace, grace.id, { onAdd: add, onEdit: edit, onDelete: remove }));

  fireEvent.click(screen.getByRole("button", { name: "Log conversation" }));
  expect(add).toHaveBeenCalledWith({
    personId: grace.id,
    organizerId: ada.id,
    date: localDate(new Date()),
    notes: "",
    assessment: null,
  });

  const assessment = screen.getByLabelText("Assessment") as HTMLSelectElement;
  fireEvent.change(assessment, { target: { value: "5" } });
  expect(edit).toHaveBeenLastCalledWith(log.id, expect.objectContaining({ assessment: 5 }));

  const notes = screen.getByLabelText("Notes") as HTMLTextAreaElement;
  fireEvent.change(notes, { target: { value: "Followed up" } });
  fireEvent.blur(notes);
  expect(edit).toHaveBeenLastCalledWith(log.id, expect.objectContaining({ notes: "Followed up" }));

  const organizer = screen.getByLabelText("Organizer") as HTMLSelectElement;
  fireEvent.change(organizer, { target: { value: "" } });
  expect(edit).toHaveBeenLastCalledWith(log.id, expect.objectContaining({ organizerId: null }));

  fireEvent.click(screen.getByRole("button", { name: "Delete log" }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Delete it" }));
  expect(remove).toHaveBeenCalledWith(log.id);
});

it("logCustomFields", async () => {
  const { store, grace } = await logsWorkspace();
  await store.actions.addField("logs", "Outcome", "select", ["Warm", "Cold"]);
  await store.actions.addLog({
    personId: grace.id,
    organizerId: null,
    date: "2026-12-02",
    notes: "Second chat",
    assessment: null,
    values: { Outcome: "Warm" },
  });
  const workspace = workspaceOf(store);
  const custom = workspace.logs.find((entry) => entry.notes === "Second chat");
  if (!custom) throw new Error("The custom log did not load");
  const edit = vi.fn().mockResolvedValue(undefined);
  const addField = vi.fn();
  render(list(workspace, grace.id, { onEdit: edit, onAddField: addField }));

  const outcome = screen.getAllByLabelText("Outcome")[0] as HTMLSelectElement;
  expect(outcome.value).toBe("Warm");
  fireEvent.change(outcome, { target: { value: "Cold" } });
  expect(edit).toHaveBeenLastCalledWith(
    custom.id,
    expect.objectContaining({ values: expect.objectContaining({ Outcome: "Cold" }) }),
  );

  fireEvent.change(screen.getByLabelText("Log field name"), {
    target: { value: "Follow-up" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add log field" }));
  expect(addField).toHaveBeenCalledWith("Follow-up", "text", []);
});

it("preserves rapid log edits across queued saves and reload", async () => {
  const { api, store, grace } = await logsWorkspace();
  await store.actions.addField("logs", "Outcome", "select", ["Warm", "Cold"]);
  const { logs, settings } = workspaceOf(store);
  const write = api.writeByMetadataIds.bind(api);
  // These gates use the Promise constructor to stay within the project's ES2022 lib.
  let releaseFirst!: () => void;
  let releaseSecond!: () => void;
  const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const second = new Promise<void>((resolve) => { releaseSecond = resolve; });
  const writes = vi.spyOn(api, "writeByMetadataIds")
    .mockImplementationOnce(async (...args) => { await first; await write(...args); })
    .mockImplementationOnce(async (...args) => { await second; await write(...args); });
  function LiveList() {
    const state = useSyncExternalStore(store.subscribe, store.get);
    return list(state.workspace!, grace.id, { onEdit: store.actions.editLog });
  }
  render(<LiveList />);

  const assessment = screen.getByLabelText<HTMLSelectElement>("Assessment");
  const organizer = screen.getByLabelText<HTMLSelectElement>("Organizer");
  fireEvent.change(assessment, { target: { value: "5" } });
  fireEvent.change(organizer, { target: { value: grace.id } });
  const outcome = screen.getByLabelText<HTMLSelectElement>("Outcome");
  fireEvent.change(outcome, { target: { value: "Warm" } });
  expect(assessment.value).toBe("5");
  expect(organizer.value).toBe(grace.id);
  expect(outcome.value).toBe("Warm");

  // A sheet edit to an untouched cell must not be rewritten by a queued UI edit.
  api.setCell(file, settings.tabs.logs, logs[0].row, 3, "Edited in Sheets");
  await act(async () => { releaseFirst(); });
  expect(writes).toHaveBeenCalledTimes(2);
  expect(organizer.value).toBe(grace.id);
  expect(outcome.value).toBe("Warm");
  await act(async () => { releaseSecond(); await store.actions.reload(); });
  expect(workspaceOf(store).logs[0]).toMatchObject({
    assessment: 5,
    organizerId: grace.id,
    notes: "Edited in Sheets",
    values: { Outcome: "Warm" },
  });
});

it("drops a draft when the same cell changes in Sheets", async () => {
  const { api, store, grace } = await logsWorkspace();
  const logsSheet = workspaceOf(store).settings.tabs.logs;
  function LiveList() {
    const state = useSyncExternalStore(store.subscribe, store.get);
    return list(state.workspace!, grace.id, { onEdit: store.actions.editLog });
  }
  render(<LiveList />);

  fireEvent.change(screen.getByLabelText("Notes"), {
    target: { value: "mine" },
  });
  api.setCell("workbook", logsSheet, 2, 3, "theirs");
  await act(async () => {
    await store.actions.reload();
  });

  expect(screen.getByLabelText<HTMLTextAreaElement>("Notes").value).toBe(
    "theirs",
  );
  fireEvent.blur(screen.getByLabelText("Notes"));
  await act(async () => {
    await store.actions.reload();
  });
  expect(workspaceOf(store).logs[0].notes).toBe("theirs");
});

it("renders log field administration once for all logs", async () => {
  const { store, grace } = await logsWorkspace();
  await store.actions.addField("logs", "Outcome", "select", ["Warm"]);
  await store.actions.addLog({
    personId: grace.id,
    organizerId: null,
    date: "2026-12-02",
    notes: "Second",
    assessment: null,
  });
  const workspace = workspaceOf(store);
  render(list(workspace, grace.id));
  expect(screen.getAllByLabelText("Field name: Outcome")).toHaveLength(1);
});

it("renames a custom log field from the list", async () => {
  const { store, grace } = await logsWorkspace();
  await store.actions.addField("logs", "Outcome", "select", ["Warm", "Cold"]);
  const workspace = workspaceOf(store);
  render(
    list(workspace, grace.id, {
      onRenameField: (header, to) =>
        store.actions.renameField("logs", header, to),
    }),
  );

  const input = screen.getByLabelText("Field name: Outcome");
  const admin = input.closest<HTMLElement>(".field-admin");
  if (!admin) throw new Error("The field admin did not render");
  fireEvent.change(input, { target: { value: "Result" } });
  fireEvent.click(within(admin).getByRole("button", { name: "Rename field" }));

  await waitFor(() =>
    expect(workspaceOf(store).logFields.some((field) => field.header === "Result")).toBe(
      true,
    ),
  );
});

it("keeps an in-progress notes draft across an unrelated refresh", async () => {
  const { api, store, grace } = await logsWorkspace();
  const logsSheet = workspaceOf(store).settings.tabs.logs;
  function LiveList() {
    const state = useSyncExternalStore(store.subscribe, store.get);
    return list(state.workspace!, grace.id, { onEdit: store.actions.editLog });
  }
  render(<LiveList />);

  const notes = screen.getByLabelText<HTMLTextAreaElement>("Notes");
  fireEvent.change(notes, { target: { value: "still typing" } });

  // A teammate changes another cell; the refresh must not discard the draft.
  api.setCell(file, logsSheet, 2, 4, "5");
  await act(async () => {
    await store.actions.reload();
  });

  expect(screen.getByLabelText<HTMLTextAreaElement>("Notes").value).toBe(
    "still typing",
  );
  fireEvent.blur(screen.getByLabelText("Notes"));
  await act(async () => {
    await store.actions.reload();
  });
  expect(workspaceOf(store).logs[0].notes).toBe("still typing");
  expect(workspaceOf(store).logs[0].assessment).toBe(5);
});

it("keeps a log date draft until Enter and does not save again on blur", async () => {
  const { store, grace } = await logsWorkspace();
  const workspace = workspaceOf(store);
  const saves: unknown[] = [];
  render(list(workspace, grace.id, {
    onEdit: (id, changes) => {
      saves.push(changes);
      return store.actions.editLog(id, changes);
    },
  }));
  const date = screen.getByLabelText<HTMLInputElement>("Date");
  fireEvent.change(date, { target: { value: "2026-12-02" } });
  fireEvent.change(date, { target: { value: "2026-12-03" } });
  expect(saves).toEqual([]);
  expect(date.value).toBe("2026-12-03");

  fireEvent.keyDown(date, { key: "Enter" });
  fireEvent.blur(date);
  expect(saves).toEqual([{ date: "2026-12-03" }]);
  await act(async () => { await store.actions.reload(); });
  expect(workspaceOf(store).logs[0].date).toBe("2026-12-03");
});

it("requires a real calendar date for the built-in log date", async () => {
  const api = fakeGoogle({ grid: people });
  const store = await openWorkspace(api);
  const grace = workspaceOf(store).people.find((person) => person.name === "Grace");
  if (!grace) throw new Error("Grace did not load");
  // A locale-formatted date read back from Sheets.
  await store.actions.addLog({
    personId: grace.id,
    organizerId: null,
    date: "12/5/2026",
    notes: "Localized date",
    assessment: null,
  });
  const workspace = workspaceOf(store);
  const saves: unknown[] = [];
  render(
    list(workspace, grace.id, {
      onEdit: (id, changes) => {
        saves.push(changes);
        return store.actions.editLog(id, changes);
      },
    }),
  );

  const date = screen.getByLabelText<HTMLInputElement>("Date");
  expect(date.type).toBe("text");
  expect(date.value).toBe("12/5/2026");

  fireEvent.change(date, { target: { value: "not a date" } });
  fireEvent.blur(date);
  expect(saves).toEqual([]);
  expect(date.value).toBe("12/5/2026");

  fireEvent.change(date, { target: { value: "2026-02-31" } });
  fireEvent.keyDown(date, { key: "Enter" });
  expect(saves).toEqual([]);
  expect(date.value).toBe("12/5/2026");

  await act(async () => {
    await store.actions.reload();
  });
  expect(workspaceOf(store).logs[0].date).toBe("12/5/2026");

  fireEvent.change(date, { target: { value: "2026-12-06" } });
  fireEvent.keyDown(date, { key: "Enter" });
  expect(saves).toEqual([{ date: "2026-12-06" }]);

  await act(async () => {
    await store.actions.reload();
  });
  expect(workspaceOf(store).logs[0].date).toBe("2026-12-06");
});
