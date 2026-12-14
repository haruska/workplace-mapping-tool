import { describe, expect, test } from "vitest";
import {
  ASSESSMENT_COLORS,
  ASSESSMENT_LABELS,
  GROUP_COLOR,
  PALETTE,
  currentAssessment,
  defaultOptionColor,
  defaultOptionShape,
  legend,
  nodeAppearance,
  textColor,
} from "./appearance";
import {
  graph,
  group,
  log,
  person,
  selectField,
  workspace,
} from "./test-fixtures";

describe("defaultOptionColor", () => {
  test("walks the palette in order and wraps around", () => {
    expect(defaultOptionColor(0)).toBe(PALETTE[0]);
    expect(defaultOptionColor(9)).toBe(PALETTE[9]);
    expect(defaultOptionColor(10)).toBe(PALETTE[0]);
    expect(defaultOptionColor(12)).toBe(PALETTE[2]);
  });
});

describe("assessment styling", () => {
  test("names and colours every assessment level", () => {
    expect(ASSESSMENT_LABELS).toEqual({
      1: "Leader / OC",
      2: "Supporter",
      3: "Undecided",
      4: "Leaning against",
      5: "Opposed",
    });
    expect(ASSESSMENT_COLORS).toEqual({
      1: "#1a9850",
      2: "#91cf60",
      3: "#fee08b",
      4: "#fc8d59",
      5: "#d73027",
      none: "#bdbdbd",
    });
  });

  test("defaultOptionShape walks the shapes and wraps around", () => {
    expect(defaultOptionShape(0)).toBe("rectangle");
    expect(defaultOptionShape(1)).toBe("ellipse");
    expect(defaultOptionShape(2)).toBe("diamond");
    expect(defaultOptionShape(3)).toBe("rectangle");
  });
});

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
  test("lists this graph's line meanings, including defaults", () => {
    const ws = workspace({ graphs: [graph("g1", "Map")] });
    const map = graph("g1", "Map", {
      solid: "Knows",
      dashed: "Trusts",
      dotted: "",
    });
    expect(legend(ws, map).lines).toEqual([
      { style: "solid", label: "Knows" },
      { style: "dashed", label: "Trusts" },
      { style: "dotted", label: "Dotted" },
    ]);
  });

  test("lists the five assessment labels and no assessment", () => {
    const ws = workspace({});
    const { colors, shapes } = legend(ws, graph("g1", "Map", { colorBy: "assessment" }));
    expect(colors).toEqual([
      { label: "Leader / OC", color: "#1a9850" },
      { label: "Supporter", color: "#91cf60" },
      { label: "Undecided", color: "#fee08b" },
      { label: "Leaning against", color: "#fc8d59" },
      { label: "Opposed", color: "#d73027" },
      { label: "No assessment", color: "#bdbdbd" },
    ]);
    expect(shapes).toEqual([]);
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

describe("textColor", () => {
  test("uses dark text on light colors and white text on dark colors", () => {
    expect(textColor("#ffffff")).toBe("#000000");
    expect(textColor("#fee08b")).toBe("#000000");
    expect(textColor("#1a9850")).toBe("#ffffff");
    expect(textColor("#d73027")).toBe("#ffffff");
  });
});
