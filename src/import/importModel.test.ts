import { describe, expect, test } from "vitest";
import { graph, log, node, person, workspace } from "../graph/test-fixtures";
import type { Field, Person, Workspace } from "../model/types";
import type { ImportStep } from "../sync/store";
import {
  importGraph,
  NEW_GRAPH_ID,
  planImport,
  retargetGraph,
  suggestColumns,
  type ColumnTarget,
  type ImportKind,
} from "./importModel";
import { parseTable } from "./table";

const textField = (header: string, column: number): Field => ({
  header,
  column,
  type: "text",
  options: [],
  optionsFromRange: false,
  formula: [],
});

function mapped(overrides: Partial<Workspace> = {}): Workspace {
  const base = workspace(overrides);
  return {
    ...base,
    settings: {
      ...base.settings,
      mapping: { name: "Name", email: "Email", phone: "Phone" },
    },
    contactFields: [
      textField("Name", 0),
      textField("Email", 1),
      textField("Phone", 2),
    ],
    ...overrides,
  };
}

const peopleColumns: ColumnTarget[] = [
  { type: "field", name: "name" },
  { type: "field", name: "email" },
  { type: "field", name: "phone" },
];

const withIdentity = (
  id: string,
  name: string,
  email?: string,
  phone?: string,
): Person => ({
  ...person(id, name, {
    Name: name,
    ...(email ? { Email: email } : {}),
    ...(phone ? { Phone: phone } : {}),
  }),
  ...(email ? { email } : {}),
  ...(phone ? { phone } : {}),
});

describe("people import", () => {
  test("peopleImportMatchesByEmailThenName", () => {
    const ws = mapped({
      people: [
        withIdentity("p1", "Ada Lovelace", "ada@example.test"),
        withIdentity("p2", "Grace Hopper"),
      ],
    });
    const table = parseTable(
      [
        "Name,Email,Phone",
        "Ada Byron,ada@example.test,",
        "Grace Hopper,grace@example.test,+1555",
        "New Person,new@example.test,",
        "Ada Again,ada@example.test,",
      ].join("\n"),
    );

    const plan = planImport(ws, "people", table, peopleColumns);

    // Ada was found by email despite the changed name; Grace was found by name
    // because her unknown email does not belong to anyone yet.
    expect(plan.creates).toBe(1);
    expect(plan.updates).toBe(2);
    expect(plan.errors).toEqual([]);

    const created = plan.apply.find(
      (step): step is Extract<ImportStep, { kind: "addPerson" }> =>
        step.kind === "addPerson",
    );
    expect(created?.values).toEqual({
      Name: "New Person",
      Email: "new@example.test",
    });

    const edits = plan.apply.filter(
      (step): step is Extract<ImportStep, { kind: "editPerson" }> =>
        step.kind === "editPerson",
    );
    expect(edits).toMatchObject([
      { id: "p1", values: { Name: "Ada Again" } },
      {
        id: "p2",
        values: { Email: "grace@example.test", Phone: "+1555" },
      },
    ]);
  });

  test("ambiguous and nameless rows are skipped with row errors", () => {
    const ws = mapped({
      people: [
        withIdentity("p1", "Sam Lee"),
        withIdentity("p2", "Sam Lee"),
        withIdentity("p3", "Ada", "ada@example.test"),
      ],
    });
    const table = parseTable(
      ["Name,Email,Phone", "Sam Lee,,", ",missing@example.test,"].join("\n"),
    );

    const plan = planImport(ws, "people", table, peopleColumns);
    expect(plan.creates).toBe(0);
    expect(plan.updates).toBe(0);
    expect(plan.errors).toEqual([
      { row: 2, message: "ambiguous person: Sam Lee" },
      { row: 3, message: "name is required" },
    ]);
  });
});

describe("logs import", () => {
  test("logsImportResolvesPeopleAndAssessment", () => {
    const ws = mapped({
      people: [
        withIdentity("p1", "Ada Lovelace", "ada@example.test"),
        withIdentity("p2", "Grace Hopper"),
      ],
      logs: [log("l1", "p1", 4, "2026-12-01")],
    });
    const table = parseTable(
      [
        "Person,Date,Assessment,Notes",
        "Ada Lovelace,2026-12-01,4,",
        "Grace Hopper,12/02/2026,5,Intro call",
        "Unknown,2026-12-03,3,",
        "Ada Lovelace,not-a-date,2,",
        "Grace Hopper,2026-12-04,9,",
      ].join("\n"),
    );
    const columns: ColumnTarget[] = [
      { type: "field", name: "person" },
      { type: "field", name: "date" },
      { type: "field", name: "assessment" },
      { type: "field", name: "notes" },
    ];

    const plan = planImport(ws, "logs", table, columns);

    // The first row duplicates an existing log and is skipped without an error;
    // the three following rows each have a problem.
    expect(plan.creates).toBe(1);
    expect(plan.updates).toBe(0);
    expect(plan.errors).toEqual([
      { row: 4, message: "person not found: Unknown" },
      { row: 5, message: "invalid date: not-a-date" },
      { row: 6, message: "invalid assessment: 9" },
    ]);
    expect(plan.apply).toEqual([
      {
        kind: "addLog",
        log: {
          personId: "p2",
          organizerId: null,
          date: "2026-12-02",
          notes: "Intro call",
          assessment: 5,
        },
      },
    ]);
  });
});

describe("duplicate detection", () => {
  test("logs that differ only in a custom field both import", () => {
    const ws = mapped({
      people: [withIdentity("p1", "Ada")],
      logFields: [textField("Outcome", 6)],
    });
    const table = parseTable(
      [
        "Person,Date,Notes,Outcome",
        "Ada,2026-12-01,Met,Warm",
        "Ada,2026-12-01,Met,Cold",
      ].join("\n"),
    );
    const columns: ColumnTarget[] = [
      { type: "field", name: "person" },
      { type: "field", name: "date" },
      { type: "field", name: "notes" },
      { type: "column", header: "Outcome" },
    ];

    const plan = planImport(ws, "logs", table, columns);

    expect(plan.creates).toBe(2);
    expect(plan.errors).toEqual([]);
    expect(
      plan.apply.map((step) =>
        step.kind === "addLog" ? step.log.values?.Outcome : undefined,
      ),
    ).toEqual(["Warm", "Cold"]);
  });

  test("opposite-direction edges both import", () => {
    const ws = mapped({
      people: [withIdentity("p1", "Ada"), withIdentity("p2", "Grace")],
      graphs: [graph("g1", "Map")],
      nodes: [node("n1", "g1", "p1", 0, 0), node("n2", "g1", "p2", 200, 0)],
    });
    const table = parseTable(
      ["From,To,Direction", "Ada,Grace,directed", "Grace,Ada,directed"].join(
        "\n",
      ),
    );
    const columns: ColumnTarget[] = [
      { type: "field", name: "from" },
      { type: "field", name: "to" },
      { type: "field", name: "direction" },
    ];

    const plan = planImport(ws, "edges", table, columns, { graphId: "g1" });

    expect(plan.creates).toBe(2);
    expect(
      plan.apply.filter((step) => step.kind === "addEdge").map((step) => step),
    ).toMatchObject([
      { from: "n1", to: "n2", direction: "directed" },
      { from: "n2", to: "n1", direction: "directed" },
    ]);
  });
});

describe("edges import", () => {
  test("edgesImportAddsMissingNodesToChosenGraph", () => {
    const ws = mapped({
      people: [
        withIdentity("p1", "Ada Lovelace"),
        withIdentity("p2", "Grace Hopper"),
        withIdentity("p3", "Alan Turing"),
      ],
      graphs: [graph("g1", "Map"), graph("g2", "Other")],
      nodes: [
        node("n1", "g1", "p1", 100, 20),
        // Grace is on another graph, so the chosen graph still needs her node.
        node("n2", "g2", "p2", 0, 0),
      ],
    });
    const table = parseTable(
      [
        "From,To,Style",
        "Ada Lovelace,Grace Hopper,dashed",
        "Grace Hopper,Alan Turing,",
        "Ada Lovelace,Nobody,",
      ].join("\n"),
    );
    const columns: ColumnTarget[] = [
      { type: "field", name: "from" },
      { type: "field", name: "to" },
      { type: "field", name: "style" },
    ];

    const plan = planImport(ws, "edges", table, columns, { graphId: "g1" });

    expect(plan.creates).toBe(2);
    expect(plan.updates).toBe(0);
    expect(plan.errors).toEqual([
      { row: 4, message: "person not found: Nobody" },
    ]);
    expect(plan.summary).toMatchObject({ nodesCreated: 2, edgesCreated: 2 });

    const nodes = plan.apply.filter(
      (step): step is Extract<ImportStep, { kind: "addNode" }> =>
        step.kind === "addNode",
    );
    expect(nodes).toMatchObject([
      { graphId: "g1", subjectId: "p2", x: 320, y: 0 },
      { graphId: "g1", subjectId: "p3", x: 320, y: 110 },
    ]);
    const [grace, alan] = nodes.map((step) => step.key);

    expect(plan.apply.filter((step) => step.kind === "addEdge")).toEqual([
      {
        kind: "addEdge",
        graphId: "g1",
        from: "n1",
        to: { created: grace },
        style: "dashed",
        direction: "undirected",
      },
      {
        kind: "addEdge",
        graphId: "g1",
        from: { created: grace },
        to: { created: alan },
        style: "solid",
        direction: "undirected",
      },
    ]);
  });

  test("a missing graph refuses the plan", () => {
    const ws = mapped({ graphs: [graph("g1", "Map")] });
    const table = parseTable("From,To\nAda,Grace\n");
    const columns: ColumnTarget[] = [
      { type: "field", name: "from" },
      { type: "field", name: "to" },
    ];
    expect(() =>
      planImport(ws, "edges", table, columns, { graphId: "missing" }),
    ).toThrow("graph not found: missing");
  });
});

describe("column suggestions", () => {
  test("maps synonyms and existing fields before offering a new field", () => {
    const ws = mapped({
      contactFields: [
        textField("Name", 0),
        textField("Email", 1),
        textField("Phone", 2),
        textField("Team", 3),
      ],
    });
    const suggested = suggestColumns("people", [
      "Full Name",
      "Email address",
      "Team",
      "Department",
    ], ws);
    expect(suggested).toEqual([
      { type: "field", name: "name" },
      { type: "field", name: "email" },
      { type: "column", header: "Team" },
      { type: "newColumn", header: "Department", fieldType: "text" },
    ]);
  });

  test("edges ignore columns that are not import fields", () => {
    const kind: ImportKind = "edges";
    expect(
      suggestColumns(kind, ["From", "To", "Colour"], mapped()),
    ).toEqual([
      { type: "field", name: "from" },
      { type: "field", name: "to" },
      { type: "ignore" },
    ]);
  });
});

describe("connections: relationships", () => {
  const people = () => [withIdentity("p1", "Ada Lovelace"), withIdentity("p2", "Grace Hopper")];
  const edgeStyles = (plan: ReturnType<typeof planImport>) =>
    plan.apply.flatMap((step) => (step.kind === "addEdge" ? [[step.style, step.direction]] : []));

  test("maps relationship names to the graph's styles and warns on unknown names", () => {
    const ws = mapped({
      people: people(),
      graphs: [graph("g1", "Map", { solid: "Knows", dashed: "", dotted: "Mentors" })],
    });
    const table = parseTable(
      [
        "From,To,Relationship,Direction",
        "Ada Lovelace,Grace Hopper,mentors,One-way",
        "Grace Hopper,Ada Lovelace,Rivals,Two-way",
        "Ada Lovelace,Grace Hopper,,",
      ].join("\n"),
    );
    const plan = planImport(ws, "edges", table, suggestColumns("edges", table.headers, ws), {
      graphId: "g1",
    });
    expect(edgeStyles(plan)).toEqual([
      ["dotted", "directed"],
      ["solid", "bidirected"],
      ["solid", "undirected"],
    ]);
    expect(plan.errors).toEqual([]);
    expect(plan.warnings).toEqual([
      { row: 3, message: 'unknown relationship "Rivals", imported as Knows' },
    ]);
  });

  test("still accepts a legacy Style column", () => {
    const ws = mapped({ people: people(), graphs: [graph("g1", "Map")] });
    const table = parseTable("From,To,Style\nAda Lovelace,Grace Hopper,dotted\nGrace Hopper,Ada Lovelace,zigzag\n");
    const plan = planImport(ws, "edges", table, suggestColumns("edges", table.headers, ws), {
      graphId: "g1",
    });
    expect(edgeStyles(plan)).toEqual([["dotted", "undirected"]]);
    expect(plan.errors).toEqual([{ row: 3, message: "invalid style: zigzag" }]);
  });

  test("with no graph, plans against a Workplace graph and retargets to the created one", () => {
    const ws = mapped({ people: people(), graphs: [] });
    const target = importGraph(ws, "");
    expect(target).toMatchObject({ graphId: NEW_GRAPH_ID, creates: true });
    const table = parseTable("From,To,Relationship\nAda Lovelace,Grace Hopper,Friends\n");
    const plan = planImport(target.workspace, "edges", table, suggestColumns("edges", table.headers, ws), {
      graphId: target.graphId,
    });
    expect(edgeStyles(plan)).toEqual([["dashed", "undirected"]]);
    const moved = retargetGraph(plan.apply, NEW_GRAPH_ID, "g9");
    expect(moved.every((step) => !("graphId" in step) || step.graphId === "g9")).toBe(true);

    const existing = mapped({ graphs: [graph("g1", "Map"), graph("g2", "Two")] });
    expect(importGraph(existing, "g2")).toMatchObject({ graphId: "g2", creates: false });
    expect(importGraph(existing, "gone")).toMatchObject({ graphId: "g1", creates: false });
  });
});

describe("column suggestions for the documented headers", () => {
  test("each kind's documented headers map to its fields", () => {
    expect(suggestColumns("people", ["Name", "Email", "Phone"], mapped())).toEqual([
      { type: "field", name: "name" },
      { type: "field", name: "email" },
      { type: "field", name: "phone" },
    ]);
    expect(suggestColumns("logs", ["Person", "Date", "Notes", "Assessment", "Organizer"], mapped())).toEqual(
      ["person", "date", "notes", "assessment", "organizer"].map((name) => ({ type: "field", name })),
    );
    expect(suggestColumns("edges", ["From", "To", "Relationship", "Direction"], mapped())).toEqual(
      ["from", "to", "relationship", "direction"].map((name) => ({ type: "field", name })),
    );
  });

  test("conversations accept an assessment label or number", () => {
    const ws = mapped({ people: [withIdentity("p1", "Ada Lovelace", "ada@example.test")], graphs: [] });
    const table = parseTable(
      "Person,Date,Assessment\nAda Lovelace,2026-12-01,Supporter\nada@example.test,2026-12-02,4\nAda Lovelace,2026-12-03,Maybe\n",
    );
    const plan = planImport(ws, "logs", table, suggestColumns("logs", table.headers, ws));
    expect(
      plan.apply.flatMap((step) => (step.kind === "addLog" ? [step.log.assessment] : [])),
    ).toEqual([2, 4]);
    expect(plan.errors).toEqual([{ row: 4, message: "invalid assessment: Maybe" }]);
  });
});
