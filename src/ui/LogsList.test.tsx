import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { expect, it } from "vitest";
import { createStore, type WmtStore } from "../sync/store";
import { localDate } from "./localDate";
import { LogsList } from "./LogsList";
import { fakeGoogle, file, openWorkspace, workspaceOf } from "./test-support";

async function logsWorkspace() {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email"],
      ["Ada", "ada@example.test"],
      ["Grace", "grace@example.test"],
    ],
  });
  const store = await openWorkspace(api);
  const start = workspaceOf(store);
  const ada = start.people.find((person) => person.name === "Ada")!;
  const grace = start.people.find((person) => person.name === "Grace")!;
  await store.actions.addLog({
    personId: grace.id,
    organizerId: ada.id,
    date: "2026-12-01",
    notes: "First chat",
    assessment: 3,
  });
  return { api, store, ada, grace };
}

function Live({ store, personId }: { store: WmtStore; personId: string }) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  const ws = state.workspace;
  return ws ? (
    <LogsList
      logs={ws.logs}
      logFields={ws.logFields}
      people={ws.people}
      personId={personId}
      canEdit
      meEmail="ada@example.test"
      onAdd={store.actions.addLog}
      onEdit={store.actions.editLog}
      onDelete={store.actions.deleteLog}
    />
  ) : null;
}

const logsOf = (store: WmtStore, personId: string) =>
  workspaceOf(store).logs.filter((log) => !log.deleted && log.personId === personId);

it("logs a conversation in one step with today's date and the signed-in organizer", async () => {
  const { store, ada, grace } = await logsWorkspace();
  render(<Live store={store} personId={grace.id} />);

  fireEvent.click(screen.getByRole("button", { name: "Log conversation" }));
  const notes = screen.getByLabelText("Notes");
  expect(document.activeElement).toBe(notes);
  fireEvent.change(notes, { target: { value: "Talked about shifts" } });
  fireEvent.click(screen.getByLabelText("Supporter"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(logsOf(store, grace.id)).toHaveLength(2));
  expect(logsOf(store, grace.id).find((log) => log.notes === "Talked about shifts")).toMatchObject({
    date: localDate(new Date()),
    assessment: 2,
    organizerId: ada.id,
  });
  expect(screen.queryByLabelText("Notes")).toBeNull();
  expect(screen.getByText("Talked about shifts").closest("li")?.className).toContain("log-new");
});

it("cancel discards a new conversation", async () => {
  const { store, grace } = await logsWorkspace();
  render(<Live store={store} personId={grace.id} />);
  fireEvent.click(screen.getByRole("button", { name: "Log conversation" }));
  fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Never mind" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByLabelText("Notes")).toBeNull();
  expect(logsOf(store, grace.id)).toHaveLength(1);
});

it("edits and deletes a conversation in place, persisted across reload", async () => {
  const { api, store, grace } = await logsWorkspace();
  render(<Live store={store} personId={grace.id} />);

  fireEvent.click(screen.getByRole("button", { name: "Edit conversation on 2026-12-01" }));
  fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Second thoughts" } });
  fireEvent.click(screen.getByLabelText("Opposed"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Second thoughts");

  const fresh = createStore(api, file);
  await fresh.actions.reload();
  expect(logsOf(fresh, grace.id)[0]).toMatchObject({ notes: "Second thoughts", assessment: 5, date: "2026-12-01" });

  fireEvent.click(screen.getByRole("button", { name: "Edit conversation on 2026-12-01" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete conversation" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete it" }));
  await waitFor(() => expect(logsOf(store, grace.id)).toHaveLength(0));
});

it("saves custom log fields from the form", async () => {
  const { store, grace } = await logsWorkspace();
  await store.actions.addField("logs", "Outcome", "select", ["Warm", "Cold"]);
  render(<Live store={store} personId={grace.id} />);

  fireEvent.click(screen.getByRole("button", { name: "Log conversation" }));
  fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "Warm" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(logsOf(store, grace.id).some((log) => log.values.Outcome === "Warm")).toBe(true),
  );
});
