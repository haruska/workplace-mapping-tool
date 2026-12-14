import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { WmtStore } from "../sync/store";
import { GroupsView } from "./GroupsView";
import { fakeGoogle, openWorkspace, workspaceOf } from "./test-support";

afterEach(cleanup);

function Harness({ store, canEdit = true }: { store: WmtStore; canEdit?: boolean }) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return state.workspace ? (
    <GroupsView workspace={state.workspace} canEdit={canEdit} actions={store.actions} />
  ) : null;
}

async function groupsStore() {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email"],
      ["Ada", "ada@example.test"],
    ],
  });
  return { api, store: await openWorkspace(api) };
}

describe("GroupsView", () => {
  test("groupsAndGroupTypesCrud", async () => {
    const { store } = await groupsStore();
    render(<Harness store={store} />);

    fireEvent.change(await screen.findByLabelText("New type name"), {
      target: { value: "Region" },
    });
    fireEvent.change(screen.getByLabelText("New type shape"), {
      target: { value: "diamond" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add group type" }));
    await screen.findByLabelText("Type name: Region");

    const typeRow = screen.getByLabelText("Type name: Region").closest("li");
    if (!typeRow) throw new Error("The group type row did not render.");
    fireEvent.change(screen.getByLabelText("Type name: Region"), {
      target: { value: "Territory" },
    });
    fireEvent.change(screen.getByLabelText("Shape: Region"), {
      target: { value: "ellipse" },
    });
    fireEvent.click(within(typeRow).getByRole("button", { name: "Save type" }));
    await screen.findByLabelText("Type name: Territory");
    expect(
      workspaceOf(store).settings.groupTypes.find((type) => type.name === "Territory")?.shape,
    ).toBe("ellipse");

    fireEvent.change(screen.getByLabelText("New group name"), {
      target: { value: "North" },
    });
    fireEvent.change(screen.getByLabelText("New group type"), {
      target: { value: workspaceOf(store).settings.groupTypes.find((type) => type.name === "Territory")!.id },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    await screen.findByLabelText("Group name: North");

    fireEvent.change(screen.getByLabelText("Group name: North"), {
      target: { value: "Northern" },
    });
    fireEvent.blur(screen.getByLabelText("Group name: North"));
    await screen.findByLabelText("Group name: Northern");

    fireEvent.change(screen.getByLabelText("Group type: Northern"), {
      target: { value: workspaceOf(store).settings.groupTypes[0].id },
    });
    await waitFor(() =>
      expect(workspaceOf(store).groups[0].typeId).toBe(
        workspaceOf(store).settings.groupTypes[0].id,
      ),
    );

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete group: Northern" }));
    await waitFor(() =>
      expect(screen.queryByLabelText("Group name: Northern")).toBeNull(),
    );
    expect(workspaceOf(store).groups[0].deleted).toBe(true);

    const territoryRow = screen.getByLabelText("Type name: Territory").closest("li");
    if (!territoryRow) throw new Error("The group type row disappeared.");
    fireEvent.click(within(territoryRow).getByRole("button", { name: "Remove type" }));
    await waitFor(() =>
      expect(
        workspaceOf(store).settings.groupTypes.some((type) => type.name === "Territory"),
      ).toBe(false),
    );
    confirm.mockRestore();
  });

  test("a teammate's rename survives a shape-only type edit", async () => {
    const { api, store } = await groupsStore();
    render(<Harness store={store} />);
    const type = workspaceOf(store).settings.groupTypes[0];
    const settings = (await api.sheets("workbook")).find((sheet) =>
      sheet.metadataKeys?.includes("wmt-settings"),
    );
    if (!settings) throw new Error("Settings sheet missing");
    const grid = api.getGrid("workbook", settings.sheetId);
    const row =
      grid.findIndex(
        (line) => line[0] === "groupType" && line[1] === type.id,
      ) + 1;
    api.setCell("workbook", settings.sheetId, row, 2, "Renamed by teammate");

    fireEvent.change(await screen.findByLabelText(`Shape: ${type.name}`), {
      target: { value: "diamond" },
    });
    const typeRow = screen
      .getByLabelText(`Type name: ${type.name}`)
      .closest("li");
    if (!typeRow) throw new Error("The group type row did not render.");
    fireEvent.click(within(typeRow).getByRole("button", { name: "Save type" }));

    await waitFor(() =>
      expect(
        workspaceOf(store).settings.groupTypes.find(
          (candidate) => candidate.id === type.id,
        ),
      ).toMatchObject({ name: "Renamed by teammate", shape: "diamond" }),
    );
    expect(api.getGrid("workbook", settings.sheetId)[row - 1][2]).toBe(
      "Renamed by teammate",
    );
  });

  test("a teammate's same-cell change wins over the editor's save", async () => {
    const { api, store } = await groupsStore();
    const type = workspaceOf(store).settings.groupTypes[0];
    const settings = (await api.sheets("workbook")).find((sheet) =>
      sheet.metadataKeys?.includes("wmt-settings"),
    );
    if (!settings) throw new Error("Settings sheet missing");
    const grid = api.getGrid("workbook", settings.sheetId);
    const row =
      grid.findIndex(
        (line) => line[0] === "groupType" && line[1] === type.id,
      ) + 1;
    api.setCell("workbook", settings.sheetId, row, 3, "ellipse");

    await store.actions.editGroupType(type.id, { shape: "diamond" });

    expect(store.get().saving).toBe("failed");
    expect(api.getGrid("workbook", settings.sheetId)[row - 1][3]).toBe(
      "ellipse",
    );
  });

  test("groupNamesRenderLiterally", async () => {
    const { store } = await groupsStore();
    render(<Harness store={store} />);

    fireEvent.change(await screen.findByLabelText("New group name"), {
      target: { value: "<b>Night</b>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));

    const field = (await screen.findByLabelText("Group name: <b>Night</b>")) as HTMLInputElement;
    expect(field.value).toBe("<b>Night</b>");
    expect(document.querySelector("b")).toBeNull();
  });

  test("viewersCannotChangeGroupsOrTypes", async () => {
    const { store } = await groupsStore();
    render(<Harness store={store} canEdit={false} />);

    await screen.findByText("Group types");
    expect(screen.queryByLabelText("New group name")).toBeNull();
    expect(screen.queryByLabelText("New type name")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add group" })).toBeNull();
  });
});
