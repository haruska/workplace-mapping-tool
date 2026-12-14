import { useMemo, useState } from "react";
import type { Workspace } from "../model/types";
import type { ImportOutcome, WmtStore } from "../sync/store";
import {
  importedMessage,
  planImport,
  suggestColumns,
  type ColumnTarget,
  type ImportKind,
  type ImportPlan,
} from "./importModel";
import { MappingTable } from "./MappingTable";
import { PreviewPanel } from "./PreviewPanel";
import { decodeUtf8, parseTable } from "./table";

export interface ImportDialogProps {
  workspace: Workspace;
  canEdit: boolean;
  actions: Pick<WmtStore["actions"], "applyImport">;
}

type Table = { headers: string[]; rows: string[][] };

interface Mapping {
  table: Table;
  kind: ImportKind;
  columns: ColumnTarget[];
}

const kindChoices: Array<{ kind: ImportKind; label: string }> = [
  { kind: "people", label: "People" },
  { kind: "logs", label: "Logs" },
  { kind: "edges", label: "Edges" },
];

const sampleUrl = `${import.meta.env.BASE_URL}samples/roster.csv`;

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
  const graphs = workspace.graphs.filter((graph) => !graph.deleted);
  const selectedGraph = graphs.some((graph) => graph.id === graphId)
    ? graphId
    : (graphs[0]?.id ?? "");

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

  async function chooseFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    try {
      load(decodeUtf8(new Uint8Array(await file.arrayBuffer())), file.name);
    } catch (error) {
      setTable(null);
      setMapping(null);
      setLoadError(messageOf(error));
    }
  }

  async function useSample() {
    setLoadError(undefined);
    try {
      const response = await fetch(sampleUrl);
      if (!response.ok) throw new Error("Could not load the sample roster.");
      load(await response.text(), "Juniper Hotel sample roster");
    } catch (error) {
      setLoadError(messageOf(error));
    }
  }

  const columns =
    mapping && mapping.table === table && mapping.kind === kind
      ? mapping.columns
      : null;
  const plan = useMemo((): ImportPlan | Error | null => {
    if (!table || !columns) return null;
    if (kind === "edges" && !selectedGraph) return null;
    try {
      return planImport(workspace, kind, table, columns, {
        graphId: kind === "edges" ? selectedGraph : undefined,
      });
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    }
  }, [workspace, kind, table, columns, selectedGraph]);

  async function commit(importPlan: ImportPlan) {
    const result = await actions.applyImport({ apply: importPlan.apply });
    setOutcome(result);
    if (result.status !== "done") {
      setNotice(undefined);
      return;
    }
    setNotice(importedMessage(importPlan));
    setTable(null);
    setMapping(null);
    setSource("");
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
            <p>Add people, logs, or edges from a spreadsheet you already keep.</p>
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
          <p>Add people, logs, or edges from a spreadsheet you already keep.</p>
        </div>
      </header>

      {notice !== undefined && (
        <p className="banner" role="status">
          {notice}
        </p>
      )}
      {outcome !== undefined && outcome.status !== "done" && (
        <p className="banner banner-error" role="alert">
          {outcomeText(outcome)}
        </p>
      )}

      <section className="import-source">
        <label className="editor-field">
          Choose a .csv or .tsv file
          <input
            type="file"
            accept=".csv,.tsv,.txt"
            onChange={(event) => void chooseFile(event)}
          />
        </label>
        <div className="sample-import">
          <span>Trying it out? Use the fictional Juniper Hotel roster.</span>
          <button type="button" onClick={() => void useSample()}>
            Load sample CSV
          </button>
        </div>
        <label className="editor-field">
          Paste cells from Google Sheets or Excel
          <textarea
            value={pasted}
            onChange={(event) => setPasted(event.currentTarget.value)}
          />
        </label>
        <button
          type="button"
          disabled={pasted.trim() === ""}
          onClick={() => load(pasted, "pasted data")}
        >
          Use pasted data
        </button>
        {loadError !== undefined && <p className="import-error">{loadError}</p>}
        {table && (
          <p className="editor-hint">
            {rowCount} {rowCount === 1 ? "row" : "rows"} and{" "}
            {table.headers.length} columns from {source}
          </p>
        )}
      </section>

      <fieldset className="editor-options import-kind">
        <legend>Import as</legend>
        {kindChoices.map((choice) => (
          <label key={choice.kind}>
            <input
              type="radio"
              name="import-kind"
              checked={kind === choice.kind}
              onChange={() => changeKind(choice.kind)}
            />
            {choice.label}
          </label>
        ))}
      </fieldset>

      {kind === "edges" && (
        <div className="import-graph">
          {graphs.length === 0 ? (
            <p className="editor-hint">
              Add a graph before importing edges.
            </p>
          ) : (
            <label className="editor-field">
              Graph
              <select
                value={selectedGraph}
                onChange={(event) => setGraphId(event.currentTarget.value)}
              >
                {graphs.map((graph) => (
                  <option key={graph.id} value={graph.id}>
                    {graph.title || "(Untitled graph)"}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {table && columns && (
        <>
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
        </>
      )}
    </section>
  );
}
