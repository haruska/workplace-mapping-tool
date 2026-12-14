import { describe, expect, test } from "vitest";
import {
  GROUP_COLOR,
  PALETTE,
  currentAssessment,
  legend,
  nodeAppearance,
  relationships,
} from "./appearance";
import {
  edge,
  graph,
  group,
  log,
  person,
  selectField,
  workspace,
} from "./test-fixtures";

describe("currentAssessment", () => {
  test("picks the newest dated log, skipping newer logs without an assessment", () => {
    const ws = workspace({
      people: [person("p1", "Ada")],
      logs: [
        log("l3", "p1", null, "2026-01-03"),
        log("l2", "p1", 2, "2026-01-02"),
        log("l1", "p1", 1, "2026-01-01"),
      ],
    });
    expect(currentAssessment(ws, "p1")).toBe(2);
  });

  test("ignores deleted and other people's logs", () => {
    const ws = workspace({
      people: [person("p1", "Ada")],
      logs: [
        { ...log("l2", "p1", 2, "2026-01-02"), deleted: true },
        log("l1", "p2", 4, "2026-01-01"),
      ],
    });
    expect(currentAssessment(ws, "p1")).toBeNull();
  });
});

describe("nodeAppearance", () => {
  const team = selectField("Team", ["Sales", "Support", "Engineering"]);
  const tags = selectField("Tags", ["Red", "Blue"], "multiselect");

  test("colors by the current assessment", () => {
    const ws = workspace({
      people: [person("p1", "Ada"), person("p2", "Grace")],
      contactFields: [team],
      logs: [log("l2", "p1", null), log("l1", "p1", 1)],
    });
    expect(nodeAppearance(ws, graph("g1", "Map", { colorBy: "assessment" }), "p1")).toEqual({
      color: "#1a9850",
      shape: "rectangle",
    });
    expect(nodeAppearance(ws, graph("g1", "Map", { colorBy: "assessment" }), "p2")).toEqual({
      color: "#bdbdbd",
      shape: "rectangle",
    });
  });

  test("colors by a Select field option's rank in the palette", () => {
    const ws = workspace({
      people: [person("p1", "Ada", { Team: "Support" })],
      contactFields: [team],
    });
    expect(nodeAppearance(ws, graph("g1", "Map", { colorBy: "Team" }), "p1").color).toBe(
      PALETTE[2],
    );
  });

  test("uses the first selected option of a Multiselect field", () => {
    const ws = workspace({
      people: [person("p1", "Ada", { Tags: "Blue, Red" })],
      contactFields: [tags],
    });
    expect(nodeAppearance(ws, graph("g1", "Map", { colorBy: "Tags" }), "p1").color).toBe(
      PALETTE[0],
    );
  });

  test("treats a missing, unset, or unknown option as uncolored", () => {
    const ws = workspace({
      people: [person("p1", "Ada", { Team: "Gone" })],
      contactFields: [team],
    });
    const colored = graph("g1", "Map", { colorBy: "Team" });
    expect(nodeAppearance(ws, colored, "p1").color).toBe("#ffffff");
    expect(nodeAppearance(ws, colored, "p2").color).toBe("#ffffff");
    expect(
      nodeAppearance(ws, graph("g1", "Map", { colorBy: "Department" }), "p1").color,
    ).toBe("#ffffff");
  });

  test("shapes by a Select field's option rank", () => {
    const ws = workspace({
      people: [person("p1", "Ada", { Team: "Support" })],
      contactFields: [team],
    });
    expect(nodeAppearance(ws, graph("g1", "Map", { shapeBy: "Team" }), "p1").shape).toBe(
      "diamond",
    );
    expect(
      nodeAppearance(ws, graph("g1", "Map", { shapeBy: "Tags" }), "p1").shape,
    ).toBe("rectangle");
  });

  test("does not shape by a Multiselect field", () => {
    const ws = workspace({
      people: [person("p1", "Ada", { Tags: "Blue" })],
      contactFields: [tags],
    });
    expect(nodeAppearance(ws, graph("g1", "Map", { shapeBy: "Tags" }), "p1").shape).toBe(
      "rectangle",
    );
  });

  test("gives groups their type's shape and a neutral color", () => {
    const ws = workspace({
      groups: [group("grp1", "Evening", "type-department")],
    });
    expect(nodeAppearance(ws, graph("g1", "Map", { colorBy: "assessment" }), "grp1")).toEqual({
      color: GROUP_COLOR,
      shape: "ellipse",
    });
  });

  test("defaults to white and a rectangle", () => {
    const ws = workspace({ people: [person("p1", "Ada")] });
    expect(nodeAppearance(ws, graph("g1", "Map"), "p1")).toEqual({
      color: "#ffffff",
      shape: "rectangle",
    });
  });
});

describe("legend", () => {
  test("lists only relationships used on this graph, by name", () => {
    const map = graph("g1", "Map", { solid: "Knows", dashed: "", dotted: "Mentors" });
    const ws = workspace({
      graphs: [map, graph("g2", "Other")],
      edges: [
        edge("e1", "g1", "n1", "n2", { style: "dotted" }),
        edge("e2", "g1", "n1", "n3", { style: "dashed" }),
        edge("e3", "g1", "n2", "n3", { style: "solid", deleted: true }),
        edge("e4", "g2", "n4", "n5", { style: "solid" }),
      ],
    });
    // An edge whose style has no name keeps a plain label.
    expect(legend(ws, map).lines).toEqual([
      { style: "dashed", label: "Dashed line" },
      { style: "dotted", label: "Mentors" },
    ]);
    expect(legend(workspace({ graphs: [map] }), map).lines).toEqual([]);
  });
});

describe("relationships", () => {
  test("a graph that never named any uses the defaults; otherwise blanks are unused", () => {
    expect(relationships(graph("g1")).map((r) => r.name)).toEqual([
      "Works with",
      "Friends",
      "Influences",
    ]);
    expect(relationships(graph("g1", "Map", { solid: "Knows", dotted: "Mentors" }))).toEqual([
      { style: "solid", name: "Knows" },
      { style: "dotted", name: "Mentors" },
    ]);
  });

  test("lists a field's options with resolved colors and shapes", () => {
    const ws = workspace({
      contactFields: [selectField("Team", ["Sales", "Support", "Engineering"])],
    });
    expect(legend(ws, graph("g1", "Map", { colorBy: "Team" })).colors).toEqual([
      { label: "Engineering", color: PALETTE[0] },
      { label: "Sales", color: PALETTE[1] },
      { label: "Support", color: PALETTE[2] },
    ]);
    expect(legend(ws, graph("g1", "Map", { shapeBy: "Team" })).shapes).toEqual([
      { label: "Engineering", shape: "rectangle" },
      { label: "Sales", shape: "ellipse" },
      { label: "Support", shape: "diamond" },
    ]);
  });

  test("has no colors or shapes without color_by or shape_by", () => {
    const ws = workspace({});
    expect(legend(ws, graph("g1", "Map"))).toMatchObject({ colors: [], shapes: [] });
  });
});

