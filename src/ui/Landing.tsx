import { ArrowRight, FolderOpen, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";

export interface LandingProps {
  signedIn: boolean;
  /** The Google sign-in expired; one click continues to the same Sheet. */
  resume?: boolean;
  busy?: boolean;
  onSignIn: () => void;
  sheetUrl?: string;
  onSheetUrlChange?: (value: string) => void;
  /** Opens Google Picker, filtered to the pasted Sheet when `focused`. */
  onChooseFile?: (focused: boolean) => void;
  /** Creates a blank Sheet with this trimmed, non-empty title. */
  onCreateSheet?: (title: string) => void;
}

export function Landing({ signedIn, resume = false, busy = false, onSignIn, sheetUrl, onSheetUrlChange, onChooseFile, onCreateSheet }: LandingProps) {
  const [sheetName, setSheetName] = useState("Workplace map");
  const [nameMissing, setNameMissing] = useState(false);

  function create(event: FormEvent) {
    event.preventDefault();
    const title = sheetName.trim();
    setNameMissing(title === "");
    if (title) onCreateSheet?.(title);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    onChooseFile?.(true);
  }

  return (
    <main className="landing">
      <section className="landing-hero">
        <p className="landing-badge">Pilot</p>
        <h1>Workplace Mapping Tool</h1>
        {signedIn ? (
          <>
            <p className="landing-lead">Your map lives in a Google Sheet. Create a blank one or use an existing Sheet.</p>
            <form onSubmit={create} noValidate>
              <label className="landing-sheet-url">
                Sheet name
                <input type="text" autoComplete="off" value={sheetName} disabled={busy}
                  aria-invalid={nameMissing || undefined} aria-describedby={nameMissing ? "sheet-name-missing" : undefined}
                  onChange={(event) => {
                    setSheetName(event.currentTarget.value);
                    setNameMissing(false);
                  }} />
              </label>
              {nameMissing && <p id="sheet-name-missing" className="landing-field-error" role="alert">Enter a name for the Sheet.</p>}
              <div className="landing-actions">
                <button type="submit" className="primary" disabled={busy}><Plus size={16} aria-hidden="true" />Create a blank Sheet</button>
              </div>
            </form>
            <form className="landing-open" onSubmit={submit}>
              <label className="landing-sheet-url">
                Google Sheets URL
                <input type="text" inputMode="url" autoComplete="off" spellCheck={false} value={sheetUrl ?? ""}
                  onChange={(event) => onSheetUrlChange?.(event.currentTarget.value)} disabled={busy} />
              </label>
              <div className="landing-actions">
                <button type="submit" disabled={busy}>Continue<ArrowRight size={16} aria-hidden="true" /></button>
                <button type="button" className="landing-link-button" disabled={busy} onClick={() => onChooseFile?.(false)}><FolderOpen size={16} aria-hidden="true" />Browse Drive</button>
              </div>
              <p className="landing-hint">Pasting a link doesn't grant access. Confirm the Sheet in Google Picker.</p>
            </form>
          </>
        ) : resume ? (
          <>
            <p className="landing-lead">Google needs you to sign in again to keep using this sheet.</p>
            <button type="button" className="primary" onClick={onSignIn} disabled={busy}>Continue with Google</button>
          </>
        ) : (
          <button type="button" className="primary" onClick={onSignIn} disabled={busy}>Sign in with Google</button>
        )}
      </section>
    </main>
  );
}
