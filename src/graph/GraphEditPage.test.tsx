import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { GraphEditPage } from "./GraphEditPage";
import { graph, selectField, workspace } from "./test-fixtures";

afterEach(cleanup);

const ws = workspace({
  contactFields: [
    selectField("Team", ["Sales", "Support"]),
    selectField("Tags", ["Red", "Blue"], "multiselect"),
  ],
});
const map = graph("g1", "Map", { solid: "Knows" });

function page(overrides: Partial<ComponentProps<typeof GraphEditPage>> = {}) {
  const props = {
    workspace: ws,
    graph: map,
    onRename: vi.fn(),
    onAppearance: vi.fn(),
    onDelete: vi.fn(),
    onDone: vi.fn(),
    ...overrides,
  };
  render(<GraphEditPage {...props} />);
  return props;
}

describe("GraphEditPage", () => {
  test("saves only changed settings, then returns to the graph", async () => {
    const { onRename, onAppearance, onDone } = page();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: " Renamed " } });
    fireEvent.change(screen.getByLabelText("Dashed line"), { target: { value: "Trusts" } });
    fireEvent.change(screen.getByLabelText("Color by"), { target: { value: "assessment" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(onRename).toHaveBeenCalledWith("Renamed");
    expect(onAppearance).toHaveBeenCalledWith({ dashed: "Trusts", colorBy: "assessment" });
  });

  test("an unchanged save and Cancel write nothing", async () => {
    const { onRename, onAppearance, onDone } = page();
    fireEvent.change(screen.getByLabelText("Solid line"), { target: { value: "Other" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalledOnce();

    fireEvent.change(screen.getByLabelText("Solid line"), { target: { value: "Knows" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(2));
    expect(onRename).not.toHaveBeenCalled();
    expect(onAppearance).not.toHaveBeenCalled();
  });

  test("only offers Select or Multiselect fields for color and Select for shape", () => {
    page();
    const color = screen.getByLabelText("Color by") as HTMLSelectElement;
    const shape = screen.getByLabelText("Shape by") as HTMLSelectElement;
    expect([...color.options].map((option) => option.value)).toEqual([
      "",
      "assessment",
      "Team",
      "Tags",
    ]);
    expect([...shape.options].map((option) => option.value)).toEqual(["", "Team"]);
  });

  test("deletes the graph only after confirmation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { onDelete, onDone } = page();
    fireEvent.click(screen.getByRole("button", { name: "Delete graph" }));
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete graph" }));
    expect(onDelete).toHaveBeenCalledOnce();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    confirm.mockRestore();
  });
});
