import { useState } from "react";
import type { Workspace } from "../model/types";
import type { WmtTab } from "../sync/tabs";

export interface TrashViewProps {
  workspace: Workspace;
  canEdit: boolean;
  onRestore: (tab: WmtTab, ids: string[]) => unknown;
  onEmptyTrash: () => unknown;
}

interface TrashItem {
  key: string;
  tab: WmtTab;
  id: string;
  label: string;
}

function itemsOf(workspace: Workspace): TrashItem[] {
  const personName = (id: string) =>
    workspace.people.find((person) => person.id === id)?.name ?? "Removed person";
  const graphName = (id: string) => workspace.graphs.find((graph) => graph.id === id)?.title ?? "Removed graph";
  const nodeName = (id: string) => {
    const node = workspace.nodes.find((candidate) => candidate.id === id);
    if (!node) return "Removed node";
    return workspace.people.find((person) => person.id === node.subjectId)?.name
      ?? workspace.groups.find((group) => group.id === node.subjectId)?.name
      ?? "Removed subject";
  };

  return [
    ...workspace.logs
      .filter((log) => log.deleted)
      .map((log) => ({
        key: `logs-${log.id}`,
        tab: "logs" as const,
        id: log.id,
        label: `Log for ${personName(log.personId)} on ${log.date}`,
      })),
    ...workspace.nodes
      .filter((node) => node.deleted)
      .map((node) => ({
        key: `nodes-${node.id}`,
        tab: "nodes" as const,
        id: node.id,
        label: `Node ${nodeName(node.id)} on ${graphName(node.graphId)}`,
      })),
    ...workspace.edges
      .filter((edge) => edge.deleted)
      .map((edge) => ({
        key: `edges-${edge.id}`,
        tab: "edges" as const,
        id: edge.id,
        label: `Edge ${nodeName(edge.fromNodeId)} – ${nodeName(edge.toNodeId)}`,
      })),
    ...workspace.graphs
      .filter((graph) => graph.deleted)
      .map((graph) => ({
        key: `graphs-${graph.id}`,
        tab: "graphs" as const,
        id: graph.id,
        label: `Graph ${graph.title}`,
      })),
    ...workspace.groups
      .filter((group) => group.deleted)
      .map((group) => ({
        key: `groups-${group.id}`,
        tab: "groups" as const,
        id: group.id,
        label: `Group ${group.name}`,
      })),
  ];
}

export function TrashView({ workspace, canEdit, onRestore, onEmptyTrash }: TrashViewProps) {
  const [confirming, setConfirming] = useState(false);
  const items = itemsOf(workspace);

  if (items.length === 0) {
    return (
      <section className="trash-view">
        <h2>Trash</h2>
        <p className="editor-hint">Trash is empty.</p>
      </section>
    );
  }

  return (
    <section className="trash-view">
      <h2>Trash</h2>
      <p className="editor-hint">
        Deleted rows stay in the sheet, grayed out, until Empty Trash erases their cells.
      </p>
      <ul className="trash-list">
        {items.map((item) => (
          <li key={item.key}>
            <span>{item.label}</span>
            {canEdit && (
              <button
                type="button"
                aria-label={`Restore ${item.label}`}
                onClick={() => void onRestore(item.tab, [item.id])}
              >
                Restore
              </button>
            )}
          </li>
        ))}
      </ul>
      {canEdit &&
        (confirming ? (
          <div className="confirm">
            <p>
              Empty Trash permanently erases the cells of {items.length} deleted{" "}
              {items.length === 1 ? "row" : "rows"}. WMT never removes rows, so blank rows stay in
              the sheet for you to delete in Google Sheets.
            </p>
            <button
              type="button"
              className="danger"
              onClick={() => {
                setConfirming(false);
                void onEmptyTrash();
              }}
            >
              Erase forever
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className="danger" onClick={() => setConfirming(true)}>
            Empty Trash
          </button>
        ))}
    </section>
  );
}
