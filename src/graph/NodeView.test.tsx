import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { NodeView } from "./NodeView";
import { group, person } from "./test-fixtures";
import type { FlowNode } from "./toFlow";

afterEach(cleanup);

function view(node: ReactElement) {
  return render(<ReactFlowProvider>{node}</ReactFlowProvider>);
}

function props(data: FlowNode["data"], selected = false): NodeProps<FlowNode> {
  return {
    id: "n1",
    type: "subject",
    data,
    selected,
    isConnectable: true,
  } as NodeProps<FlowNode>;
}

describe("NodeView", () => {
  test("rendersMarkupLiterally", () => {
    const onOpen = vi.fn();
    view(
      <NodeView
        {...props({
          subject: person("p1", "<b>Ann</b>"),
          kind: "person",
          color: "#ffffff",
          shape: "rectangle",
          onOpen,
        })}
      />,
    );

    const node = screen.getByRole("button", { name: "<b>Ann</b>" });
    expect(document.querySelector("b")).toBeNull();
    // A mouse click reaches the panel through React Flow's onNodeClick, not the node itself.
    fireEvent.click(node);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.keyDown(node, { key: "Enter" });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  test("viewers still get both handles so edges render, but cannot connect", () => {
    view(
      <NodeView
        {...props({
          subject: person("p1", "Ann"),
          kind: "person",
          color: "#ffffff",
          shape: "rectangle",
          canEdit: false,
        })}
      />,
    );

    const handles = [...document.querySelectorAll(".react-flow__handle")];
    expect(handles).toHaveLength(2);
    expect(handles.filter((handle) => handle.classList.contains("source"))).toHaveLength(1);
    expect(handles.filter((handle) => handle.classList.contains("target"))).toHaveLength(1);
    for (const handle of handles)
      expect(handle.classList.contains("connectable")).toBe(false);
  });

  test("editors get connectable handles", () => {
    view(
      <NodeView
        {...props({
          subject: person("p1", "Ann"),
          kind: "person",
          color: "#ffffff",
          shape: "rectangle",
          canEdit: true,
        })}
      />,
    );
    const source = document.querySelector(".react-flow__handle.source");
    expect(source?.classList.contains("connectable")).toBe(true);
  });

  test("renders a group's name literally without opening a person", () => {
    const onOpen = vi.fn();
    view(
      <NodeView
        {...props({
          subject: group("g1", "<i>Evening</i>", "type-shift"),
          kind: "group",
          color: "#e2e8f0",
          shape: "ellipse",
          onOpen,
        })}
      />,
    );

    expect(screen.getByText("<i>Evening</i>")).toBeTruthy();
    expect(document.querySelector("i")).toBeNull();
    fireEvent.click(screen.getByText("<i>Evening</i>"));
    expect(onOpen).not.toHaveBeenCalled();
  });
});
