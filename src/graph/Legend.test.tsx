import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { Legend } from "./Legend";
import { edge, graph, selectField, workspace } from "./test-fixtures";

afterEach(cleanup);

describe("Legend", () => {
  test("shows this graph's used relationships and nothing when none are used", () => {
    const ws = workspace({
      graphs: [
        graph("g1", "First", { solid: "Knows", dashed: "Trusts", dotted: "Greets" }),
        graph("g2", "Second", { solid: "Reports to", dashed: "Mentors", dotted: "Reviews" }),
      ],
      edges: [edge("e1", "g1", "n1", "n2", { style: "dashed" })],
    });

    const { unmount } = render(<Legend workspace={ws} graph={ws.graphs[0]} />);
    expect(screen.getByText("Trusts")).toBeTruthy();
    expect(screen.queryByText("Knows")).toBeNull();
    unmount();

    const { container } = render(<Legend workspace={ws} graph={ws.graphs[1]} />);
    expect(container.textContent).toBe("");
  });

  test("shows color and shape meanings for its own graph settings", () => {
    const ws = workspace({
      contactFields: [selectField("Team", ["Sales", "Support"])],
      graphs: [
        graph("g1", "First", { colorBy: "Team", shapeBy: "Team" }),
        graph("g2", "Second", { colorBy: "assessment" }),
      ],
    });

    const { unmount } = render(<Legend workspace={ws} graph={ws.graphs[0]} />);
    expect(screen.getAllByText("Sales").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Support").length).toBeGreaterThan(0);
    expect(screen.queryByText("Leader / OC")).toBeNull();
    unmount();

    render(<Legend workspace={ws} graph={ws.graphs[1]} />);
    expect(screen.getByText("Leader / OC")).toBeTruthy();
    expect(screen.queryAllByText("Sales")).toHaveLength(0);
  });
});
