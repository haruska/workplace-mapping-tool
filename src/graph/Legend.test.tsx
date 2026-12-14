import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { Legend } from "./Legend";
import { graph, selectField, workspace } from "./test-fixtures";

afterEach(cleanup);

describe("Legend", () => {
  test("legendShowsThisGraphsLineMeanings", () => {
    const ws = workspace({
      graphs: [
        graph("g1", "First", { solid: "Knows", dashed: "Trusts", dotted: "Greets" }),
        graph("g2", "Second", { solid: "Reports to", dashed: "Mentors", dotted: "Reviews" }),
      ],
    });

    const { unmount } = render(<Legend workspace={ws} graph={ws.graphs[0]} />);
    expect(screen.getByText("Knows")).toBeTruthy();
    expect(screen.getByText("Trusts")).toBeTruthy();
    expect(screen.getByText("Greets")).toBeTruthy();
    expect(screen.queryByText("Reports to")).toBeNull();
    unmount();

    render(<Legend workspace={ws} graph={ws.graphs[1]} />);
    expect(screen.getByText("Reports to")).toBeTruthy();
    expect(screen.queryByText("Knows")).toBeNull();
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
