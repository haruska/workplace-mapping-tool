import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TrashView } from "./TrashView";
import { fakeGoogle, openWorkspace, workspaceOf } from "./test-support";

async function deletedLog() {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email"],
      ["Ada", "ada@example.test"],
    ],
  });
  const store = await openWorkspace(api);
  const ada = workspaceOf(store).people[0];
  await store.actions.addLog({
    personId: ada.id,
    organizerId: null,
    date: "2026-12-05",
    notes: "Old chat",
    assessment: 4,
  });
  const log = workspaceOf(store).logs[0];
  await store.actions.deleteLog(log.id);
  return { workspace: workspaceOf(store), log };
}

it("trashRestoreAndEmpty", async () => {
  const { workspace, log } = await deletedLog();
  const restore = vi.fn();
  const empty = vi.fn();
  render(
    <TrashView workspace={workspace} canEdit onRestore={restore} onEmptyTrash={empty} />,
  );

  expect(screen.getByText("Log for Ada on 2026-12-05")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Restore Log for Ada on 2026-12-05" }));
  expect(restore).toHaveBeenCalledWith("logs", [log.id]);

  fireEvent.click(screen.getByRole("button", { name: "Empty Trash" }));
  expect(empty).not.toHaveBeenCalled();
  expect(screen.getByText(/blank rows/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Erase forever" }));
  expect(empty).toHaveBeenCalledOnce();
});

it("viewersCannotRestoreOrEmptyTrash", async () => {
  const { workspace } = await deletedLog();
  render(
    <TrashView
      workspace={workspace}
      canEdit={false}
      onRestore={vi.fn()}
      onEmptyTrash={vi.fn()}
    />,
  );

  expect(screen.queryByRole("button", { name: /Restore/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Empty Trash" })).toBeNull();
});
