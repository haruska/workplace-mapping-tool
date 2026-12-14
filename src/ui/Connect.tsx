import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import type { GoogleApi, SheetInfo } from "../google/api";
import { guessMapping } from "../model/mapping";
import type { ContactMapping } from "../model/types";

export type SetupContact = { sheetId: number; mapping: ContactMapping } | "create";

export interface ConnectProps {
  api: GoogleApi;
  fileId: string;
  mode: "setup" | "remap";
  initialSheetId?: number;
  initialMapping?: ContactMapping;
  onSetup?: (contact: SetupContact) => void;
  onRemap?: (mapping: ContactMapping) => void;
}

interface ColumnSample {
  header: string;
  samples: string;
}

interface ColumnSelectProps {
  label: string;
  headers: string[];
  value: string;
  required?: boolean;
  onChange: (value: string) => void;
}

function ColumnSelect({ label, headers, value, required = false, onChange }: ColumnSelectProps) {
  const missing = value !== "" && !headers.includes(value);
  return (
    <label className="editor-field">
      {label}
      <select value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        <option value="">{required ? "Choose a column" : "(none)"}</option>
        {missing && (
          <option value={value}>{value} (missing)</option>
        )}
        {headers
          .filter((header) => header !== "")
          .map((header) => (
            <option key={header} value={header}>
              {header}
            </option>
          ))}
      </select>
    </label>
  );
}

/**
 * Onboarding's column confirmation: choose the contact tab, confirm the guessed
 * name, email, and phone columns, and keep the whole sheet sorted together.
 */
export function Connect({
  api,
  fileId,
  mode,
  initialSheetId,
  initialMapping,
  onSetup,
  onRemap,
}: ConnectProps) {
  const [sheets, setSheets] = useState<SheetInfo[]>();
  const [sheetId, setSheetId] = useState<number | undefined>(initialSheetId);
  const [columns, setColumns] = useState<ColumnSample[]>();
  const [mapping, setMapping] = useState<ContactMapping>(initialMapping ?? { name: "" });
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    void api.sheets(fileId).then(
      (list) => {
        if (!active) return;
        const candidates = list.filter((sheet) => !sheet.hidden && !sheet.metadataKeys?.length);
        const pinned = list.find((sheet) => sheet.sheetId === initialSheetId);
        const visible = pinned && !candidates.includes(pinned) ? [pinned, ...candidates] : candidates;
        setSheets(visible);
        setSheetId((current) => current ?? visible[0]?.sheetId ?? list[0]?.sheetId);
      },
      (reason) => {
        if (active)
          setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [api, fileId, initialSheetId]);

  const sheet = sheets?.find((candidate) => candidate.sheetId === sheetId);

  useEffect(() => {
    if (!sheet) return;
    let active = true;
    setColumns(undefined);
    void api.read(fileId, [`'${sheet.title.replace(/'/g, "''")}'!A1:ZZZ3`]).then(
      ([grid]) => {
        if (!active) return;
        const rows = grid ?? [];
        const headers = (rows[0] ?? []).map((header) => header.trim());
        setColumns(
          headers.map((header, column) => ({
            header,
            samples: rows
              .slice(1)
              .map((row) => row[column]?.trim() ?? "")
              .filter(Boolean)
              .join(", "),
          })),
        );
        setMapping(mode === "remap" ? initialMapping ?? { name: "" } : guessMapping(headers) ?? { name: "" });
      },
      (reason) => {
        if (active)
          setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [api, fileId, sheet, mode, initialMapping]);

  const headers = (columns ?? []).map((column) => column.header).filter((header) => header !== "");
  const empty = columns !== undefined && headers.length === 0;
  const nameUsable = mapping.name !== "" && headers.includes(mapping.name);
  const title = mode === "remap" ? "Re-map contact columns" : "Connect a Google Sheet";

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!nameUsable) return;
    const contact: ContactMapping = {
      name: mapping.name,
      ...(mapping.email ? { email: mapping.email } : {}),
      ...(mapping.phone ? { phone: mapping.phone } : {}),
    };
    if (mode === "remap") onRemap?.(contact);
    else if (sheetId !== undefined) onSetup?.({ sheetId, mapping: contact });
  }

  return (
    <section className="connect">
      <h2>{title}</h2>
      <p className="editor-hint">
        WMT keeps your people in an ordinary sheet. Choose the tab that holds them, then confirm
        which columns hold each person's name, email, and phone.
      </p>

      {mode === "setup" && (
        <label className="editor-field">
          Contact tab
          <select
            value={sheetId ?? ""}
            onChange={(event) => setSheetId(Number(event.currentTarget.value))}
          >
            {(sheets ?? []).map((candidate) => (
              <option key={candidate.sheetId} value={candidate.sheetId}>
                {candidate.title}
              </option>
            ))}
          </select>
        </label>
      )}

      {sheet && (
        <p className="connect-sheet">
          Reading <strong>{sheet.title}</strong>
        </p>
      )}

      {error && (
        <p className="banner banner-error" role="alert">
          {error}
        </p>
      )}

      {columns === undefined ? (
        <p className="editor-hint">Reading columns…</p>
      ) : empty ? (
        <div className="connect-empty">
          <p>This tab is empty. WMT can create a Contacts tab with Name, Email, and Phone.</p>
          <button type="button" className="primary" onClick={() => onSetup?.("create")}>
            <Plus size={16} aria-hidden="true" />
            Create Contacts tab
          </button>
        </div>
      ) : (
        <>
          <table className="connect-columns" aria-label="Contact columns">
            <thead>
              <tr>
                <th scope="col">Column</th>
                <th scope="col">Sample values</th>
              </tr>
            </thead>
            <tbody>
              {columns
                .filter((column) => column.header !== "")
                .map((column) => (
                  <tr key={column.header}>
                    <td>{column.header}</td>
                    <td className="mapping-samples">{column.samples || "—"}</td>
                  </tr>
                ))}
            </tbody>
          </table>

          <div className="connect-mapping">
            <ColumnSelect
              label="Name column"
              headers={headers}
              value={mapping.name}
              required
              onChange={(value) => setMapping((current) => ({ ...current, name: value }))}
            />
            <ColumnSelect
              label="Email column"
              headers={headers}
              value={mapping.email ?? ""}
              onChange={(value) =>
                setMapping((current) => ({ ...current, email: value || undefined }))
              }
            />
            <ColumnSelect
              label="Phone column"
              headers={headers}
              value={mapping.phone ?? ""}
              onChange={(value) =>
                setMapping((current) => ({ ...current, phone: value || undefined }))
              }
            />
          </div>

          <p className="connect-warning">
            Sort the whole contact sheet in Google Sheets, never only some columns: sorting part of
            the sheet separates names from their WMT IDs and WMT cannot detect it.
          </p>

          <form onSubmit={submit}>
            <button type="submit" className="primary" disabled={!nameUsable}>
              {mode === "remap" ? "Save column mapping" : "Connect sheet"}
            </button>
          </form>
        </>
      )}
    </section>
  );
}
