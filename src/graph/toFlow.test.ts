import { describe, expect, test } from "vitest";
import { GROUP_COLOR } from "./appearance";
import { canConnect, toFlow } from "./toFlow";
import {
  edge,
  graph,
  group,
  log,
  node,
  person,
  selectField,
  workspace,
} from "./test-fixtures";

describe("toFlow", () => {
  test("filters nodes and edges by graph and joins each subject", () => {
    const ws = workspace({
      people: [person("p1", "Alice"), person("p2", "Bob")],
      graphs: [graph("g1", "Map"), graph("g2", "Other")],
      nodes: [
        node("n1", "g1", "p1", 10, 20),
        node("n2", "g1", "p2", 30, 40),
        node("n3", "g2", "p1", 0, 0),
      ],
      edges: [
        edge("e1", "g1", "n1", "n2", { style: "dashed" }),
        edge("e2", "g2", "n3", "n3"),
      ],
    });

    const { nodes, edges } = toFlow(ws, "g1");
    expect(nodes.map((item) => item.id)).toEqual(["n1", "n2"]);
    expect(nodes[0]).toMatchObject({
      type: "subject",
      position: { x: 10, y: 20 },
      data: {
        subject: ws.people[0],
        kind: "person",
        color: "#ffffff",
        shape: "rectangle",
      },
    });
    expect(edges).toEqual([
      {
        id: "e1",
        type: "midpoint",
        source: "n1",
        target: "n2",
        data: { edge: ws.edges[0] },
      },
    ]);
  });

  test("applies the graph's color_by and shape_by to each person node", () => {
    const ws = workspace({
      people: [person("p1", "Alice", { Shift: "Night" }), person("p2", "Bob")],
      contactFields: [selectField("Shift", ["Day", "Night"])],
      graphs: [graph("g1", "Map", { colorBy: "assessment", shapeBy: "Shift" })],
      logs: [log("l1", "p1", 3)],
      nodes: [
        node("n1", "g1", "p1", 10, 20),
        node("n2", "g1", "p2", 30, 40),
      ],
    });

    const { nodes } = toFlow(ws, "g1");
    expect(nodes[0].data).toMatchObject({
      subject: ws.people[0],
      color: "#fee08b",
      shape: "ellipse",
    });
    expect(nodes[1].data).toMatchObject({
      subject: ws.people[1],
      color: "#bdbdbd",
      shape: "rectangle",
    });
  });

  test("groupNodesUseTypeShapeAndNeutralColor", () => {
    const ws = workspace({
      groups: [group("grp1", "Evening", "type-department")],
      graphs: [graph("g1", "Map")],
      nodes: [node("n1", "g1", "grp1", 5, 6)],
    });

    const { nodes } = toFlow(ws, "g1");
    expect(nodes[0].data).toMatchObject({
      subject: ws.groups[0],
      kind: "group",
      color: GROUP_COLOR,
      shape: "ellipse",
    });
  });

  test("omits deleted rows, orphaned subjects, and edges to missing nodes", () => {
    const ws = workspace({
      people: [person("p1", "Alice"), person("p2", "Bob")],
      graphs: [graph("g1", "Map")],
      nodes: [
        node("n1", "g1", "p1", 0, 0),
        { ...node("n2", "g1", "p2", 0, 0), deleted: true },
        node("n3", "g1", "gone", 0, 0),
      ],
      edges: [
        edge("e1", "g1", "n1", "n2"),
        { ...edge("e2", "g1", "n1", "n1"), deleted: true },
      ],
    });

    const { nodes, edges } = toFlow(ws, "g1");
    expect(nodes.map((item) => item.id)).toEqual(["n1", "auto:p2"]);
    expect(edges).toEqual([]);
  });
});

describe("canConnect", () => {
  test("rejects self-loops and nulls", () => {
    expect(canConnect("a", "a")).toBe(false);
    expect(canConnect(null, "a")).toBe(false);
    expect(canConnect("a", null)).toBe(false);
    expect(canConnect(null, null)).toBe(false);
    expect(canConnect("a", "b")).toBe(true);
  });
});
