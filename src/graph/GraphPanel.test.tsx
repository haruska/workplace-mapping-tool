import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { GraphPanel } from "./GraphPanel";
import { graph, selectField, workspace } from "./test-fixtures";

afterEach(cleanup);

const ws = workspace({
  contactFields: [
    selectField("Team", ["Sales", "Support"]),
    selectField("Tags", ["Red", "Blue"], "multiselect"),
  ],
});

function panel(overrides: Partial<ComponentProps<typeof GraphPanel>> = {}) {
  return (
    <GraphPanel
      workspace={ws}
      graph={ws.graphs[0] ?? graph("g1", "Map")}
      canEdit
      onRename={vi.fn()}
      onAppearance={vi.fn()}
      onDelete={vi.fn()}
      {...overrides}
    />
  );
}

describe("GraphPanel", () => {
  test("renames by title and saves each line meaning and appearance setting", () => {
    const rename = vi.fn();
    const appearance = vi.fn();
    render(panel({ onRename: rename, onAppearance: appearance }));

    const title = screen.getByLabelText("Title") as HTMLInputElement;
    fireEvent.change(title, { target: { value: "Renamed" } });
    fireEvent.blur(title);
    expect(rename).toHaveBeenCalledWith("Renamed");

    const solid = screen.getByLabelText("Solid means") as HTMLInputElement;
    fireEvent.change(solid, { target: { value: "Knows" } });
    fireEvent.blur(solid);
    expect(appearance).toHaveBeenCalledWith({ solid: "Knows" });

    fireEvent.change(screen.getByLabelText("Color by"), {
      target: { value: "assessment" },
    });
    expect(appearance).toHaveBeenCalledWith({ colorBy: "assessment" });

    fireEvent.change(screen.getByLabelText("Shape by"), {
      target: { value: "Team" },
    });
    expect(appearance).toHaveBeenCalledWith({ shapeBy: "Team" });
  });

  test("only offers Select or Multiselect fields for color and Select for shape", () => {
    render(panel());
    const color = screen.getByLabelText("Color by") as HTMLSelectElement;
    const shape = screen.getByLabelText("Shape by") as HTMLSelectElement;
    expect([...color.options].map((option) => option.text)).toEqual([
      "None",
      "Assessment",
      "Team",
      "Tags",
    ]);
    expect([...shape.options].map((option) => option.text)).toEqual(["None", "Team"]);
  });

  test("deletes the graph after confirmation", () => {
    const remove = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(panel({ onDelete: remove }));
    fireEvent.click(screen.getByRole("button", { name: "Delete graph" }));
    expect(confirm).toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
  });
});
