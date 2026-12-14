import type { FormEvent } from "react";

export interface LandingProps {
  signedIn: boolean;
  busy?: boolean;
  onSignIn: () => void;
  templateUrl?: string;
  sheetUrl?: string;
  onSheetUrlChange?: (value: string) => void;
  onChooseFile?: (focused: boolean) => void;
  onSignOut?: () => void;
}

const PRIVACY_SENTENCE =
  "Everything you save is plain text in your Google Sheet, readable by Google and anyone the sheet is shared with. Use a personal Google account and fictional data only.";

export function Landing({ signedIn, busy = false, onSignIn, templateUrl, sheetUrl, onSheetUrlChange, onChooseFile, onSignOut }: LandingProps) {
  function submit(event: FormEvent) {
    event.preventDefault();
    onChooseFile?.(true);
  }

  return (
    <main className="landing">
      <section className="landing-hero">
        <h1>Workplace Mapping Tool</h1>
        <p className="landing-lead">
          {templateUrl ? (
            <a className="landing-link" href={templateUrl} target="_blank" rel="noreferrer">Make a copy of the fictional Juniper Hotel Sheet</a>
          ) : (
            <>The Drive template isn't configured. To try the app, import the <a className="landing-link" href={`${import.meta.env.BASE_URL}samples/roster.csv`}>fictional Juniper Hotel CSV</a> into a new Google Sheet.</>
          )}
          {" Keep your copy restricted. To work together, share it in Google Sheets with named teammates only."}
        </p>
        <p className="landing-lead">{PRIVACY_SENTENCE}</p>
        {signedIn ? (
          <form onSubmit={submit}>
            <p className="landing-lead">Paste the URL of your copy, then select it in Google Picker. Pasting a link does not grant access.</p>
            <label className="landing-sheet-url">
              Google Sheets URL
              <input type="text" inputMode="url" autoComplete="off" spellCheck={false} value={sheetUrl ?? ""}
                onChange={(event) => onSheetUrlChange?.(event.currentTarget.value)} disabled={busy} />
            </label>
            <div className="landing-actions">
              <button type="submit" className="primary" disabled={busy}>Find my copy in Google Picker</button>
              <button type="button" disabled={busy} onClick={() => onChooseFile?.(false)}>Browse Google Drive</button>
              <button type="button" disabled={busy} onClick={onSignOut}>Sign out</button>
            </div>
          </form>
        ) : (
          <button type="button" className="primary" onClick={onSignIn} disabled={busy}>Sign in with Google</button>
        )}
      </section>
    </main>
  );
}
