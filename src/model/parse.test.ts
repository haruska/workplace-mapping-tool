import { describe, expect, it } from "vitest";
import { TAB_HEADERS, TAG_BUDGET_CHARS, parseWorkspace } from "./parse";
import type { Field, Grid, Person, RowTag, Settings, WorkbookInput } from "./types";

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

const A = uuid(1);
const B = uuid(2);
const GROUP = uuid(3);
const GRAPH1 = uuid(10);
const GRAPH2 = uuid(11);
const NODE1 = uuid(20);
const NODE2 = uuid(21);

function fieldsFor(headers: string[]): Field[] {
  return headers.map((header, column) => ({
    header,
    column,
    type: "text",
    options: [],
    optionsFromRange: false,
    formula: [],
  }));
}

function settings(overrides: Partial<Settings> = {}): Settings {
  return {
    formatVersion: 1,
    contactSheetId: 1,
    tabs: { groups: 2, graphs: 3, nodes: 4, edges: 5, logs: 6 },
    mapping: { name: "Name" },
    groupTypes: [],
    multiselectColumns: [],
    ...overrides,
  };
}

function input(
  options: {
    contact?: Grid;
    groups?: Grid;
    graphs?: Grid;
    nodes?: Grid;
    edges?: Grid;
    logs?: Grid;
    contactTags?: RowTag[];
    groupTags?: RowTag[];
    contactFields?: Field[];
    logFields?: Field[];
  } = {},
): WorkbookInput {
  const contact = options.contact ?? [["Name", "WMT ID"]];
  return {
    grids: {
      contact,
      groups: options.groups ?? [TAB_HEADERS.groups],
      graphs: options.graphs ?? [TAB_HEADERS.graphs],
      nodes: options.nodes ?? [TAB_HEADERS.nodes],
      edges: options.edges ?? [TAB_HEADERS.edges],
      logs: options.logs ?? [TAB_HEADERS.logs],
    },
    tags: { contact: options.contactTags ?? [], groups: options.groupTags ?? [] },
    contactFields: options.contactFields ?? fieldsFor(contact[0] ?? []),
    logFields: options.logFields ?? [],
  };
}

function tag(row: number, value: string, metadataId: number): RowTag {
  return { metadataId, value, row };
}

function stripRow(person: Person): Omit<Person, "row"> {
  const { row: _row, ...rest } = person;
  return rest;
}

function capacityFixture(count: number): { rows: string[][]; tags: RowTag[] } {
  const rows: string[][] = [];
  const tags: RowTag[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = uuid(1000 + index);
    rows.push([`Person ${index}`, id]);
    tags.push(tag(index + 2, id, index + 1));
  }
  return { rows, tags };
}

describe("TAB_HEADERS", () => {
  it("lists visible columns then app columns for every WMT tab", () => {
    expect(TAB_HEADERS).toEqual({
      groups: ["Name", "Type", "WMT ID", "Deleted"],
      graphs: [
        "Title",
        "Solid means",
        "Dashed means",
        "Dotted means",
        "Color by",
        "Shape by",
        "WMT ID",
        "Deleted",
      ],
      nodes: ["Graph", "Name", "X", "Y", "WMT ID", "Graph ID", "Person or Group ID", "Deleted"],
      edges: [
        "Graph",
        "From",
        "To",
        "Style",
        "Direction",
        "WMT ID",
        "Graph ID",
        "From node ID",
        "To node ID",
        "Midpoint dx",
        "Midpoint dy",
        "Deleted",
      ],
      logs: [
        "Person",
        "Date",
        "Organizer",
        "Notes",
        "Assessment",
        "WMT ID",
        "Person ID",
        "Organizer ID",
        "Deleted",
      ],
    });
  });
});

describe("parseWorkspace", () => {
  it("parses a contact row with a matching tag as a person", () => {
    const parsed = parseWorkspace(
      settings({ mapping: { name: "Name", email: "Email" } }),
      input({
        contact: [
          ["Name", "Email", "WMT ID"],
          ["Alice", "alice@example.com", A],
        ],
        contactTags: [tag(2, A, 1)],
      }),
    );

    expect(parsed.people).toEqual([
      {
        id: A,
        row: 2,
        name: "Alice",
        email: "alice@example.com",
        values: { Name: "Alice", Email: "alice@example.com" },
      },
    ]);
    expect(parsed.repairs.contact).toEqual([]);
    expect(parsed.issues).toEqual([]);
  });

  it("maps contact fields by header, not by position", () => {
    const first = parseWorkspace(
      settings({
        mapping: { name: "Name", email: "Email", phone: "Phone" },
      }),
      input({
        contact: [
          ["Name", "Email", "Phone", "Dept", "WMT ID"],
          ["Alice", "alice@example.com", "111", "Eng", A],
          ["Bob", "bob@example.com", "222", "Ops", B],
        ],
        contactTags: [tag(2, A, 1), tag(3, B, 2)],
        contactFields: fieldsFor(["Name", "Email", "Phone", "Dept"]),
      }),
    );
    const second = parseWorkspace(
      settings({
        mapping: { name: "Name", email: "Email", phone: "Phone" },
      }),
      input({
        contact: [
          ["Dept", "Phone", "Extra", "WMT ID", "Name", "Email"],
          ["Eng", "111", "ignored", A, "Alice", "alice@example.com"],
          ["Ops", "222", "ignored", B, "Bob", "bob@example.com"],
        ],
        contactTags: [tag(2, A, 1), tag(3, B, 2)],
        contactFields: fieldsFor(["Dept", "Phone", "Name", "Email"]),
      }),
    );

    expect(second.people.map(stripRow)).toEqual(first.people.map(stripRow));
  });

  it("resolves stored headers exactly when normalized headers collide", () => {
    const parsed = parseWorkspace(
      settings({ mapping: { name: "Name", email: "E-mail" } }),
      input({
        contact: [
          ["WMT-ID", "E-mail", "Name", "Email", "WMT ID"],
          ["decoy", "right@example.com", "Alice", "wrong@example.com", A],
        ],
        contactTags: [tag(2, A, 1)],
        contactFields: fieldsFor(["Name", "E-mail", "Email"]),
      }),
    );

    expect(parsed.people).toEqual([
      {
        id: A,
        row: 2,
        name: "Alice",
        email: "right@example.com",
        values: {
          Name: "Alice",
          "E-mail": "right@example.com",
          Email: "wrong@example.com",
        },
      },
    ]);
    expect(parsed.issues).toEqual([]);
  });

  it("reports duplicate exact headers instead of choosing a column", () => {
    const parsed = parseWorkspace(
      settings({ mapping: { name: "Name", email: "Email" } }),
      input({
        contact: [
          ["Name", "Email", "Email", "WMT ID"],
          ["Alice", "one@example.com", "two@example.com", A],
        ],
        contactTags: [tag(2, A, 1)],
        contactFields: fieldsFor(["Name"]),
      }),
    );

    expect(parsed.issues).toEqual([
      expect.objectContaining({
        kind: "unmapped-header",
        tab: "contact",
        row: 1,
        message: expect.stringContaining("Email"),
      }),
    ]);
    expect(parsed.people[0].email).toBeUndefined();
  });

  it("keeps headers whose names would collide with object internals as own fields", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "__proto__", "WMT ID"],
          ["Alice", "person-value", A],
        ],
        contactTags: [tag(2, A, 1)],
        contactFields: fieldsFor(["Name", "__proto__"]),
        logs: [
          [
            "Person",
            "Date",
            "Organizer",
            "Notes",
            "Assessment",
            "__proto__",
            "WMT ID",
            "Person ID",
            "Organizer ID",
            "Deleted",
          ],
          ["P1", "2026-01-01", "", "note", "", "log-value", B, A, "", ""],
        ],
        logFields: fieldsFor(["__proto__"]),
      }),
    );

    const personValues = parsed.people[0].values;
    expect(Object.hasOwn(personValues, "__proto__")).toBe(true);
    expect(personValues["__proto__"]).toBe("person-value");
    const logValues = parsed.logs[0].values;
    expect(Object.hasOwn(logValues, "__proto__")).toBe(true);
    expect(logValues["__proto__"]).toBe("log-value");
  });

  it("reports unmapped mapped headers on the contact tab", () => {
    const parsed = parseWorkspace(
      settings({ mapping: { name: "Full Name" } }),
      input({ contact: [["Name", "WMT ID"]] }),
    );

    expect(parsed.issues).toEqual([
      expect.objectContaining({
        kind: "unmapped-header",
        tab: "contact",
        row: 1,
      }),
    ]);
  });
});

describe("repair table", () => {
  it("treats a copied row with one populated tag owner as a new identity", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["Alice", A],
          ["Alice copy", A],
        ],
        contactTags: [tag(2, A, 1)],
      }),
    );

    expect(parsed.repairs.contact).toEqual([{ kind: "new-identity", row: 3 }]);
    expect(parsed.people.map((person) => person.row)).toEqual([2]);
  });

  it("gives each copy a new identity when one populated tag owns the ID", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["Alice", A],
          ["Alice copy 1", A],
          ["Alice copy 2", A],
        ],
        contactTags: [tag(2, A, 1)],
      }),
    );

    expect(parsed.issues).toEqual([]);
    expect(parsed.people.map((person) => person.row)).toEqual([2]);
    expect(parsed.repairs.contact).toEqual([
      { kind: "new-identity", row: 3 },
      { kind: "new-identity", row: 4 },
    ]);
  });

  it("moves the tag for a cut-and-pasted row", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["Alice", A],
          ["", ""],
        ],
        contactTags: [tag(3, A, 7)],
      }),
    );

    expect(parsed.repairs.contact).toEqual([{ kind: "move-tag", metadataId: 7, toRow: 2 }]);
    expect(parsed.issues).toEqual([]);
  });

  it("rewrites the ID cell from the tag when the ID text was edited", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["Alice", B],
        ],
        contactTags: [tag(2, A, 1)],
      }),
    );

    expect(parsed.repairs.contact).toEqual([{ kind: "rewrite-id-cell", row: 2, id: A }]);
    expect(parsed.people.map((person) => person.id)).toEqual([A]);
  });

  it("creates an identity for a new named row", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [["Name", "WMT ID"], ["Alice", ""]],
      }),
    );

    expect(parsed.repairs.contact).toEqual([{ kind: "new-identity", row: 2 }]);
  });

  it("flags duplicate tags on both rows and hides both people", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["Alice", A],
          ["Bob", A],
        ],
        contactTags: [tag(2, A, 1), tag(3, A, 2)],
      }),
    );

    expect(
      parsed.issues
        .filter((issue) => issue.kind === "duplicate-id")
        .map((issue) => ({ tab: issue.tab, row: issue.row, id: issue.id })),
    ).toEqual([
      { tab: "contact", row: 2, id: A },
      { tab: "contact", row: 3, id: A },
    ]);
    expect(parsed.people).toEqual([]);
  });

  it("flags two same-row tags carrying the same value without repairing", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [["Name", "WMT ID"], ["Alice", A]],
        contactTags: [tag(2, A, 1), tag(2, A, 2)],
      }),
    );

    expect(parsed.issues).toEqual([
      expect.objectContaining({ kind: "duplicate-id", tab: "contact", row: 2, id: A }),
    ]);
    expect(parsed.repairs.contact).toEqual([]);
    expect(parsed.people).toEqual([]);
  });

  it("flags two untagged rows claiming the same unclaimed ID", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["Alice", A],
          ["Alice copy", A],
        ],
      }),
    );

    expect(
      parsed.issues
        .filter((issue) => issue.kind === "duplicate-id")
        .map((issue) => issue.row),
    ).toEqual([2, 3]);
    expect(parsed.repairs.contact).toEqual([]);
    expect(parsed.people).toEqual([]);
  });

  it("flags two claimants when the only tag for their ID is discarded by the matching-tag rule", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["Bob", B],
          ["Alice", A],
          ["Bob copy", B],
        ],
        contactTags: [tag(3, A, 1), tag(3, B, 2)],
      }),
    );

    expect(parsed.issues).toEqual([
      expect.objectContaining({ kind: "duplicate-id", tab: "contact", row: 2, id: B }),
      expect.objectContaining({ kind: "duplicate-id", tab: "contact", row: 4, id: B }),
    ]);
    expect(parsed.repairs.contact).toEqual([{ kind: "remove-tag", metadataId: 2 }]);
    expect(parsed.people.map((person) => person.id)).toEqual([A]);
  });

  it("tags a sole claimant with its existing ID after discarding the nonmatching tag", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["Alice", A],
          ["Bob", B],
          ["Alice copy", A],
        ],
        contactTags: [tag(2, A, 1), tag(2, B, 2)],
      }),
    );

    expect(parsed.issues).toEqual([]);
    expect(parsed.repairs.contact).toEqual([
      { kind: "remove-tag", metadataId: 2 },
      { kind: "tag-existing-id", row: 3, id: B },
      { kind: "new-identity", row: 4 },
    ]);
    expect(parsed.people.map((person) => person.id)).toEqual([A, B]);
  });

  it("flags two claimants sharing one blank tag owner without moving the tag twice", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["Alice", A],
          ["", ""],
          ["Alice copy", A],
        ],
        contactTags: [tag(3, A, 7)],
      }),
    );

    expect(
      parsed.issues
        .filter((issue) => issue.kind === "duplicate-id")
        .map((issue) => issue.row),
    ).toEqual([2, 4]);
    expect(parsed.repairs.contact).toEqual([]);
    expect(parsed.issues.some((issue) => issue.kind === "blank-tagged-row")).toBe(false);
  });

  it("flags duplicate WMT IDs on the groups tab", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [["Name", "WMT ID"]],
        groups: [
          TAB_HEADERS.groups,
          ["Dept A", "Department", A, ""],
          ["Dept B", "Department", A, ""],
        ],
      }),
    );

    expect(
      parsed.issues
        .filter((issue) => issue.kind === "duplicate-id")
        .map((issue) => ({ tab: issue.tab, row: issue.row, id: issue.id })),
    ).toEqual([
      { tab: "groups", row: 2, id: A },
      { tab: "groups", row: 3, id: A },
    ]);
    expect(parsed.groups).toEqual([]);
    expect(parsed.repairs.groups).toEqual([]);
  });

  it("tags a row whose WMT ID is not carried by any tag", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [["Name", "WMT ID"], ["Alice", A]],
      }),
    );

    expect(parsed.repairs.contact).toEqual([{ kind: "tag-existing-id", row: 2, id: A }]);
  });

  it("flags a tagged row whose cells are all blank", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["", ""],
        ],
        contactTags: [tag(2, A, 9)],
      }),
    );

    expect(parsed.issues).toEqual([
      expect.objectContaining({ kind: "blank-tagged-row", tab: "contact", row: 2, id: A }),
    ]);
    expect(parsed.repairs.contact).toEqual([]);
    expect(parsed.people).toEqual([]);
  });

  it("removes the tag that does not match the row's WMT ID", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [["Name", "WMT ID"], ["Alice", A]],
        contactTags: [tag(2, A, 1), tag(2, B, 2)],
      }),
    );

    expect(parsed.repairs.contact).toEqual([{ kind: "remove-tag", metadataId: 2 }]);
    expect(parsed.people.map((person) => person.id)).toEqual([A]);
  });

  it("a recorded fallback never hides a duplicate ID claim", () => {
    const parsed = parseWorkspace(
      settings({ tagFallbacks: [A] }),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["One", A],
          ["Two", A],
        ],
      }),
    );

    expect(
      parsed.issues.filter((issue) => issue.kind === "duplicate-id"),
    ).toHaveLength(2);
    expect(parsed.people).toEqual([]);
    expect(parsed.repairs.contact).toEqual([]);
  });

  it("caps tagging at the tab's developer-metadata budget", () => {
    const capacity = capacityFixture(714);

    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [["Name", "WMT ID"], ...capacity.rows, ["New Person", ""]],
        contactTags: capacity.tags,
      }),
    );

    expect(TAG_BUDGET_CHARS).toBe(30000);
    expect(parsed.issues).toEqual([
      expect.objectContaining({ kind: "tag-limit", tab: "contact", row: 716 }),
    ]);
    expect(parsed.repairs.contact).toEqual([]);
  });

  it("refuses copies and unclaimed IDs when no tag capacity remains", () => {
    const capacity = capacityFixture(714);
    const unclaimed = uuid(9000);

    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ...capacity.rows,
          ["Copy", capacity.rows[0][1]],
          ["Unclaimed", unclaimed],
        ],
        contactTags: capacity.tags,
      }),
    );

    expect(
      parsed.issues
        .filter((issue) => issue.kind === "tag-limit")
        .map((issue) => issue.row),
    ).toEqual([716, 717]);
    expect(parsed.repairs.contact).toEqual([]);
  });

  it("reserves the last tag slot deterministically for the first candidate", () => {
    const capacity = capacityFixture(713);

    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ...capacity.rows,
          ["First", ""],
          ["Second", ""],
        ],
        contactTags: capacity.tags,
      }),
    );

    expect(parsed.repairs.contact).toEqual([{ kind: "new-identity", row: 715 }]);
    expect(parsed.issues).toEqual([
      expect.objectContaining({ kind: "tag-limit", tab: "contact", row: 716 }),
    ]);
  });

  it("allows a move at capacity because it reuses an existing tag", () => {
    const capacity = capacityFixture(713);
    const moved = uuid(9001);

    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ...capacity.rows,
          ["", ""],
          ["Cut Alice", moved],
        ],
        contactTags: [...capacity.tags, tag(715, moved, 1000)],
      }),
    );

    expect(parsed.repairs.contact).toEqual([{ kind: "move-tag", metadataId: 1000, toRow: 716 }]);
    expect(parsed.issues).toEqual([]);
  });
});

describe("malformed IDs", () => {
  it("rejects a malformed WMT ID on a contact row", () => {
    const parsed = parseWorkspace(
      settings(),
      input({ contact: [["Name", "WMT ID"], ["Alice", "not-a-uuid"]] }),
    );

    expect(parsed.issues).toEqual([
      expect.objectContaining({ kind: "malformed-row", tab: "contact", row: 2 }),
    ]);
    expect(parsed.repairs.contact).toEqual([]);
    expect(parsed.people).toEqual([]);
  });

  it("rejects a malformed row tag instead of using it as an identity", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [["Name", "WMT ID"], ["Alice", A]],
        contactTags: [tag(2, "not-a-uuid", 1)],
      }),
    );

    expect(parsed.issues).toEqual([
      expect.objectContaining({ kind: "malformed-row", tab: "contact", row: 2 }),
    ]);
    expect(parsed.repairs.contact).toEqual([]);
    expect(parsed.people).toEqual([]);
  });

  it("keeps a matching valid tag and removes a malformed extra tag", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [["Name", "WMT ID"], ["Alice", A]],
        contactTags: [tag(2, A, 1), tag(2, "not-a-uuid", 2)],
      }),
    );

    expect(parsed.issues).toEqual([]);
    expect(parsed.people.map((person) => person.id)).toEqual([A]);
    expect(parsed.repairs.contact).toEqual([{ kind: "remove-tag", metadataId: 2 }]);
  });

  it("lets a valid tag repair a malformed edited cell", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [["Name", "WMT ID"], ["Alice", "not-a-uuid"]],
        contactTags: [tag(2, A, 1)],
      }),
    );

    expect(parsed.repairs.contact).toEqual([{ kind: "rewrite-id-cell", row: 2, id: A }]);
    expect(parsed.people.map((person) => person.id)).toEqual([A]);
    expect(parsed.issues).toEqual([]);
  });

  it("rejects malformed WMT tab IDs", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [["Name", "WMT ID"]],
        graphs: [
          TAB_HEADERS.graphs,
          ["G1", "solid", "dashed", "dotted", "", "", "not-a-uuid", ""],
        ],
      }),
    );

    expect(parsed.issues).toEqual([
      expect.objectContaining({ kind: "malformed-row", tab: "graphs", row: 2 }),
    ]);
    expect(parsed.graphs).toEqual([]);
  });

  it("rejects malformed references instead of linking them", () => {
    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [["Name", "WMT ID"]],
        graphs: [TAB_HEADERS.graphs, ["G1", "solid", "dashed", "dotted", "", "", GRAPH1, ""]],
        nodes: [
          TAB_HEADERS.nodes,
          ["G1", "N1", "0", "0", NODE1, GRAPH1, "not-a-uuid", ""],
        ],
      }),
    );

    expect(parsed.issues).toEqual([
      expect.objectContaining({ kind: "malformed-row", tab: "nodes", row: 2 }),
    ]);
    expect(parsed.nodes).toEqual([]);
  });
});

describe("deleted rows", () => {
  it("parses deleted rows and leaves edges whose node is deleted out of the live edges", () => {
    const P1 = A;
    const P2 = B;
    const edgeDeleted = uuid(30);
    const edgeLive = uuid(31);
    const edgeToDeletedNode = uuid(32);
    const logID = uuid(40);

    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["P1", P1],
          ["P2", P2],
        ],
        contactTags: [tag(2, P1, 1), tag(3, P2, 2)],
        graphs: [
          TAB_HEADERS.graphs,
          ["G1", "solid", "dashed", "dotted", "", "", GRAPH1, ""],
          ["G2", "solid", "dashed", "dotted", "", "", GRAPH2, "2026-01-01"],
        ],
        nodes: [
          TAB_HEADERS.nodes,
          ["G1", "P1", "0", "0", NODE1, GRAPH1, P1, ""],
          ["G1", "P2", "10", "10", NODE2, GRAPH1, P2, "2026-01-01"],
        ],
        edges: [
          TAB_HEADERS.edges,
          ["G1", "P1", "P2", "solid", "directed", edgeToDeletedNode, GRAPH1, NODE1, NODE2, "0", "0", ""],
          ["G1", "P1", "P1", "dashed", "undirected", edgeDeleted, GRAPH1, NODE1, NODE1, "", "", "2026-01-02"],
          ["G1", "P1", "P1", "dotted", "bidirected", edgeLive, GRAPH1, NODE1, NODE1, "", "", ""],
        ],
        logs: [
          TAB_HEADERS.logs,
          ["P1", "2026-01-01", "", "note", "3", logID, P1, "", "2026-01-02"],
        ],
      }),
    );

    expect(parsed.graphs.find((graph) => graph.id === GRAPH2)?.deleted).toBe(true);
    expect(parsed.nodes.find((node) => node.id === NODE2)?.deleted).toBe(true);
    expect(parsed.edges.map((edge) => ({ id: edge.id, deleted: edge.deleted }))).toEqual([
      { id: edgeDeleted, deleted: true },
      { id: edgeLive, deleted: false },
    ]);
    expect(parsed.logs.find((log) => log.id === logID)?.deleted).toBe(true);
  });
});

describe("missing subjects", () => {
  it("reports nodes, edges, and logs that point at unknown IDs with their sheet row", () => {
    const P1 = A;
    const unknownSubject = uuid(9001);
    const unknownGraph = uuid(9002);
    const unknownNode = uuid(9003);
    const unknownNode2 = uuid(9004);
    const unknownOrganizer = uuid(9005);
    const badNodeSubject = uuid(50);
    const badNodeGraph = uuid(51);
    const goodNode = uuid(52);
    const badFromEdge = uuid(60);
    const badToEdge = uuid(61);
    const badGraphEdge = uuid(62);
    const badPersonLog = uuid(70);
    const badOrganizerLog = uuid(71);

    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["P1", P1],
        ],
        contactTags: [tag(2, P1, 1)],
        groups: [
          TAB_HEADERS.groups,
          ["Dept", "Department", GROUP, ""],
        ],
        groupTags: [tag(2, GROUP, 2)],
        graphs: [TAB_HEADERS.graphs, ["G1", "solid", "dashed", "dotted", "", "", GRAPH1, ""]],
        nodes: [
          TAB_HEADERS.nodes,
          ["G1", "X", "0", "0", badNodeSubject, GRAPH1, unknownSubject, ""],
          ["G1", "X", "0", "0", badNodeGraph, unknownGraph, P1, ""],
          ["G1", "X", "0", "0", goodNode, GRAPH1, P1, ""],
        ],
        edges: [
          TAB_HEADERS.edges,
          ["G1", "X", "X", "solid", "directed", badFromEdge, GRAPH1, unknownNode, goodNode, "", "", ""],
          ["G1", "X", "X", "solid", "directed", badToEdge, GRAPH1, goodNode, unknownNode2, "", "", ""],
          ["G1", "X", "X", "solid", "directed", badGraphEdge, unknownGraph, goodNode, goodNode, "", "", ""],
        ],
        logs: [
          TAB_HEADERS.logs,
          ["Missing", "2026-01-01", "", "note", "", badPersonLog, unknownSubject, "", ""],
          ["P1", "2026-01-01", "Missing", "note", "", badOrganizerLog, P1, unknownOrganizer, ""],
        ],
      }),
    );

    const rows = (tab: string): number[] =>
      parsed.issues
        .filter((issue) => issue.kind === "missing-subject" && issue.tab === tab)
        .map((issue) => issue.row)
        .sort((left, right) => left - right);

    expect(rows("nodes")).toEqual([2, 3]);
    expect(rows("edges")).toEqual([2, 3, 4]);
    expect(rows("logs")).toEqual([2, 3]);
  });

  it("reports edges whose endpoint node belongs to a different graph", () => {
    const P1 = A;
    const P2 = B;
    const nodeOnGraph2 = uuid(22);
    const crossEdge = uuid(30);

    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["P1", P1],
          ["P2", P2],
        ],
        contactTags: [tag(2, P1, 1), tag(3, P2, 2)],
        graphs: [
          TAB_HEADERS.graphs,
          ["G1", "solid", "dashed", "dotted", "", "", GRAPH1, ""],
          ["G2", "solid", "dashed", "dotted", "", "", GRAPH2, ""],
        ],
        nodes: [
          TAB_HEADERS.nodes,
          ["G1", "P1", "0", "0", NODE1, GRAPH1, P1, ""],
          ["G2", "P2", "10", "10", nodeOnGraph2, GRAPH2, P2, ""],
        ],
        edges: [
          TAB_HEADERS.edges,
          ["G1", "P1", "P2", "solid", "directed", crossEdge, GRAPH1, NODE1, nodeOnGraph2, "", "", ""],
        ],
      }),
    );

    expect(parsed.issues).toEqual([
      expect.objectContaining({ kind: "missing-subject", tab: "edges", row: 2, id: crossEdge }),
    ]);
    expect(parsed.edges).toEqual([]);
  });

  it("reports nodes, edges, and logs affected by a blank tagged contact row", () => {
    const removed = A;
    const logID = uuid(40);
    const edgeID = uuid(30);

    const parsed = parseWorkspace(
      settings(),
      input({
        contact: [
          ["Name", "WMT ID"],
          ["", ""],
        ],
        contactTags: [tag(2, removed, 1)],
        graphs: [TAB_HEADERS.graphs, ["G1", "solid", "dashed", "dotted", "", "", GRAPH1, ""]],
        nodes: [
          TAB_HEADERS.nodes,
          ["G1", "Removed", "0", "0", NODE1, GRAPH1, removed, ""],
        ],
        edges: [
          TAB_HEADERS.edges,
          ["G1", "Removed", "Removed", "solid", "directed", edgeID, GRAPH1, NODE1, NODE1, "", "", ""],
        ],
        logs: [
          TAB_HEADERS.logs,
          ["Removed", "2026-01-01", "", "note", "", logID, removed, "", ""],
        ],
      }),
    );

    expect(parsed.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "blank-tagged-row", tab: "contact", row: 2 }),
        expect.objectContaining({ kind: "missing-subject", tab: "nodes", row: 2 }),
        expect.objectContaining({ kind: "missing-subject", tab: "edges", row: 2 }),
        expect.objectContaining({ kind: "missing-subject", tab: "logs", row: 2 }),
      ]),
    );
    expect(parsed.edges).toEqual([]);
    expect(parsed.repairs.contact).toEqual([]);
  });
});
