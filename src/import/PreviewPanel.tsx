import { Upload } from "lucide-react";
import { useState } from "react";
import {
  summaryLines,
  visibleErrors,
  visibleProposed,
  wouldChange,
  type ImportPlan,
} from "./importModel";

export interface PreviewPanelProps {
  plan: ImportPlan | null;
  error?: string;
  onImport: (plan: ImportPlan) => Promise<void>;
}

export function PreviewPanel({ plan, error, onImport }: PreviewPanelProps) {
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string>();

  async function commit() {
    if (!plan) return;
    setImporting(true);
    setImportError(undefined);
    try {
      await onImport(plan);
    } catch (reason) {
      setImportError(
        reason instanceof Error ? reason.message : String(reason),
      );
      setImporting(false);
    }
  }

  const shown = plan ? visibleErrors(plan.errors) : null;
  const proposed = plan ? visibleProposed(plan.proposed) : null;

  return (
    <section className="import-preview" aria-label="Import preview">
      <h3>Preview</h3>
      {error !== undefined && <p className="import-error">{error}</p>}
      {plan && (
        <ul className="import-summary">
          {summaryLines(plan.kind, plan.summary).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {proposed && proposed.shown.length > 0 && (
        <>
          <h4>Rows to import ({plan?.proposed.length ?? 0})</h4>
          <ul className="import-proposed">
            {proposed.shown.map((line, index) => (
              <li key={`${index}:${line}`}>{line}</li>
            ))}
            {proposed.hidden > 0 && <li>and {proposed.hidden} more</li>}
          </ul>
        </>
      )}
      {plan && plan.warnings.length > 0 && (
        <>
          <h4>Check these rows ({plan.warnings.length})</h4>
          <ul className="import-row-warnings">
            {plan.warnings.slice(0, 20).map((warning) => (
              <li key={`${warning.row}:${warning.message}`}>
                Row {warning.row}: {warning.message}
              </li>
            ))}
            {plan.warnings.length > 20 && <li>and {plan.warnings.length - 20} more</li>}
          </ul>
        </>
      )}
      {shown && shown.shown.length > 0 && (
        <>
          <h4>Rows that will be skipped ({plan?.errors.length ?? 0})</h4>
          <ul className="import-row-errors">
            {shown.shown.map((rowError) => (
              <li key={`${rowError.row}:${rowError.message}`}>
                Row {rowError.row}: {rowError.message}
              </li>
            ))}
            {shown.hidden > 0 && <li>and {shown.hidden} more</li>}
          </ul>
        </>
      )}
      {importError !== undefined && (
        <p className="import-error">{importError}</p>
      )}
      <button
        type="button"
        className="import-commit primary"
        disabled={!plan || !wouldChange(plan) || importing}
        onClick={() => void commit()}
      >
        <Upload size={16} aria-hidden="true" />
        Import
      </button>
    </section>
  );
}
