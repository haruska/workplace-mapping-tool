import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { EdgePanel } from "./EdgePanel";
import { edge, graph } from "./test-fixtures";

afterEach(cleanup);

const map = graph("g1", "Map", {
  solid: "Knows",
  dashed: "Trusts",
  dotted: "Greets",
});

function panel(canEdit = true) {
  const style = vi.fn();
  const direction = vi.fn();
  render(
    <EdgePanel
      graph={map}
      edge={edge("e1", "g1", "n1", "n2")}
      canEdit={canEdit}
      onStyle={style}
      onDirection={direction}
    />,
  );
  return { style, direction };
}

describe("EdgePanel", () => {
  test("shows this graph's style names and saves style and direction", () => {
    const { style, direction } = panel();
    fireEvent.click(screen.getByLabelText("Trusts"));
    expect(style).toHaveBeenCalledWith("dashed");
    fireEvent.click(screen.getByLabelText("Two-way"));
    expect(direction).toHaveBeenCalledWith("bidirected");
  });

  test("disables editing for viewers", () => {
    panel(false);
    expect((screen.getByLabelText("Knows") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText("Two-way") as HTMLInputElement).disabled).toBe(true);
  });
});
