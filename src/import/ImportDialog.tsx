import { Upload } from "lucide-react";
import { useMemo, useState, type DragEvent, type ReactNode } from "react";
import type { Workspace } from "../model/types";
import type { ImportOutcome, WmtStore } from "../sync/store";
import {
  importedMessage,
  importGraph,
  NEW_GRAPH_TITLE,
  planImport,
  retargetGraph,
  suggestColumns,
  type ColumnTarget,
  type ImportKind,
  type ImportPlan,
} from "./importModel";
import { MappingTable } from "./MappingTable";
import { PreviewPanel } from "./PreviewPanel";
import { decodeUtf8, parseTable } from "./table";
import "./import.css";

export interface ImportDialogProps {
  workspace: Workspace;
  canEdit: boolean;
  actions: Pick<WmtStore["actions"], "applyImport" | "createGraph">;
  /** Called after a successful import, instead of showing it here; Connections name their graph. */
  onImported?: (message: string, graphId?: string) => void;
}

type Table = { headers: string[]; rows: string[][] };

interface Mapping {
  table: Table;
  kind: ImportKind;
  columns: ColumnTarget[];
}

interface KindCard {
  kind: ImportKind;
  title: string;
  adds: string;
  columns: ReactNode;
}

const kindCards: KindCard[] = [
  {
    kind: "people",
    title: "People",
    adds: "Adds people to your contact sheet, or updates people already there.",
    columns: (
      <>
        <b>Name</b>; Email, Phone, and any other columns become fields.
      </>
    ),
  },
  {
    kind: "logs",
    title: "Conversations",
    adds: "Adds a conversation for each row to the people it names.",
    columns: (
      <>
        <b>Person</b> (name or email), <b>Date</b>; Notes, Assessment (1-5 or label), Organizer.
      </>
    ),
  },
  {
    kind: "edges",
    title: "Connections",
    adds: "Connects pairs of people on a graph.",
    columns: (
      <>
        <b>From</b>, <b>To</b> (names or emails); Relationship (one of the graph's relationship
        names), Direction.
      </>
    ),
  },
];

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function outcomeText(outcome: ImportOutcome) {
  const total = outcome.applied + outcome.skipped;
  if (outcome.status === "denied")
    return `Import was not applied: ${outcome.message ?? "you do not have edit access."} The file and mapping are kept.`;
  return `Imported ${outcome.applied} of ${total} row${
    total === 1 ? "" : "s"
  }.${outcome.message === undefined ? "" : ` ${outcome.message}`} The file and mapping are kept — fix the cause and import again.`;
}

export function ImportDialog({
  workspace,
  canEdit,
  actions,
  onImported,
}: ImportDialogProps) {
  const [table, setTable] = useState<Table | null>(null);
  const [source, setSource] = useState("");
  const [pasted, setPasted] = useState("");
  const [loadError, setLoadError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [outcome, setOutcome] = useState<ImportOutcome>();
  const [kind, setKind] = useState<ImportKind>("people");
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [graphId, setGraphId] = useState("");
  const [dragging, setDragging] = useState(false);
  const graphs = workspace.graphs.filter((graph) => !graph.deleted);
  // Connections go to the chosen graph, or to a "Workplace" graph created on import.
  const target = importGraph(workspace, graphId);
  const card = kindCards.find((candidate) => candidate.kind === kind)!;

  function load(text: string, label: string) {
    try {
      const parsed = parseTable(text);
      setTable(parsed);
      setSource(label);
      setLoadError(undefined);
      setNotice(undefined);
      setMapping({
        table: parsed,
        kind,
        columns: suggestColumns(kind, parsed.headers, workspace),
      });
    } catch (error) {
      setTable(null);
      setMapping(null);
      setLoadError(messageOf(error));
    }
  }

  function changeKind(next: ImportKind) {
    setKind(next);
    if (table)
      setMapping({
        table,
        kind: next,
        columns: suggestColumns(next, table.headers, workspace),
      });
  }

  function setColumn(column: number, target: ColumnTarget) {
    if (!mapping) return;
    setMapping({
      ...mapping,
      columns: mapping.columns.map((old, index) =>
        index === column ? target : old,
      ),
    });
  }

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    try {
      load(decodeUtf8(new Uint8Array(await file.arrayBuffer())), file.name);
    } catch (error) {
      setTable(null);
      setMapping(null);
      setLoadError(messageOf(error));
    }
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragging(false);
    void chooseFile(event.dataTransfer.files[0]);
  }

  const columns =
    mapping && mapping.table === table && mapping.kind === kind
      ? mapping.columns
      : null;
  const plan = useMemo((): ImportPlan | Error | null => {
    if (!table || !columns) return null;
    try {
      return kind === "edges"
        ? planImport(target.workspace, kind, table, columns, { graphId: target.graphId })
        : planImport(workspace, kind, table, columns);
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    }
  }, [workspace, kind, table, columns, target.workspace, target.graphId]);

  async function commit(importPlan: ImportPlan) {
    let apply = importPlan.apply;
    let intoGraph = kind === "edges" ? target.graphId : undefined;
    if (kind === "edges" && target.creates) {
      const created = await actions.createGraph(NEW_GRAPH_TITLE);
      if (typeof created !== "string") throw new Error(`Could not create the ${NEW_GRAPH_TITLE} graph.`);
      apply = retargetGraph(apply, target.graphId, created);
      intoGraph = created;
    }
    const result = await actions.applyImport({ apply });
    setOutcome(result);
    if (result.status !== "done") {
      setNotice(undefined);
      return;
    }
    setTable(null);
    setMapping(null);
    setSource("");
    if (onImported) onImported(importedMessage(importPlan), intoGraph);
    else setNotice(importedMessage(importPlan));
  }

  const rowCount =
    table?.rows.filter((row) => row.some((cell) => cell.trim() !== ""))
      .length ?? 0;

  if (!canEdit)
    return (
      <section className="import-view">
        <header className="workbench-hero">
          <div>
            <h2>Import</h2>
            <p>Add people, conversations, or connections from a spreadsheet you already keep.</p>
          </div>
        </header>
        <p className="banner banner-viewer">
          You can view this map. Ask the sheet's owner for edit access to make
          changes.
        </p>
      </section>
    );

  return (
    <section className="import-view">
      <header className="workbench-hero">
        <div>
          <h2>Import</h2>
          <p>Add people, conversations, or connections from a spreadsheet you already keep.</p>
        </div>
      </header>

      {notice !== undefined && (
        <p className="banner banner-success" role="status">
          {notice}
        </p>
      )}
      {outcome !== undefined && outcome.status !== "done" && (
        <p className="banner banner-error" role="alert">
          {outcomeText(outcome)}
        </p>
      )}

      <section className="import-step" aria-labelledby="import-step-kind">
        <h3 id="import-step-kind">1. What are you importing?</h3>
        <div className="import-cards" role="radiogroup" aria-label="What are you importing?">
          {kindCards.map((choice) => (
            <div
              key={choice.kind}
              className={`import-card${choice.kind === kind ? " selected" : ""}`}
            >
              <label className="import-card-title">
                <input
                  type="radio"
                  name="import-kind"
                  checked={kind === choice.kind}
                  onChange={() => changeKind(choice.kind)}
                />
                {choice.title}
              </label>
              <p>{choice.adds}</p>
              <p className="import-card-columns">{choice.columns}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="import-step" aria-labelledby="import-step-source">
        <h3 id="import-step-source">2. Choose your {card.title.toLowerCase()} file</h3>
        <label
          className={`import-drop${dragging ? " dragging" : ""}`}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <Upload size={20} aria-hidden="true" />
          <span>Drop a .csv or .tsv file here, or choose one</span>
          <input
            type="file"
            accept=".csv,.tsv,.txt"
            onChange={(event) => void chooseFile(event.currentTarget.files?.[0])}
          />
        </label>
        <details className="import-paste">
          <summary>Paste cells instead</summary>
          <label className="editor-field">
            Cells from Google Sheets or Excel, with the header row
            <textarea
              value={pasted}
              onChange={(event) => setPasted(event.currentTarget.value)}
            />
          </label>
          <button
            type="button"
            disabled={pasted.trim() === ""}
            onClick={() => load(pasted, "pasted cells")}
          >
            Use pasted cells
          </button>
        </details>
        {loadError !== undefined && <p className="import-error">{loadError}</p>}
        {table && (
          <p className="editor-hint">
            {rowCount} {rowCount === 1 ? "row" : "rows"} and{" "}
            {table.headers.length} columns from {source}
          </p>
        )}
        {kind === "edges" &&
          (target.creates ? (
            <p className="editor-hint">
              There are no graphs yet. Importing creates one named {NEW_GRAPH_TITLE}.
            </p>
          ) : (
            <label className="editor-field import-graph">
              Graph
              <select
                value={target.graphId}
                onChange={(event) => setGraphId(event.currentTarget.value)}
              >
                {graphs.map((graph) => (
                  <option key={graph.id} value={graph.id}>
                    {graph.title || "(Untitled graph)"}
                  </option>
                ))}
              </select>
            </label>
          ))}
      </section>

      {table && columns && (
        <section className="import-step" aria-labelledby="import-step-check">
          <h3 id="import-step-check">3. Check the columns and import</h3>
          <MappingTable
            table={table}
            kind={kind}
            workspace={workspace}
            columns={columns}
            onChange={setColumn}
          />
          <PreviewPanel
            plan={plan instanceof Error ? null : plan}
            error={plan instanceof Error ? plan.message : undefined}
            onImport={commit}
          />
        </section>
      )}
    </section>
  );
}
