# WMT on Google Sheets — demo notes

This is the browser-only Workplace Mapping Tool (WMT): a static website whose data lives in a
Google Sheet the organizer chooses. There is no WMT server, database, or account. The
[README](../README.md) covers Google Cloud setup, local run, and deploy; this page covers what to
show, how to try it with fictional data, and what the design deliberately does not do yet.

> **Build status.** The hosting configuration, privacy page, setup guide, and automated test suite
> are in place. No Google OAuth client or deployed instance was configured in the build
> environment, so the live acceptance walkthrough in a real browser with editor and viewer accounts
> has **not** been run. Treat that walkthrough as pending Google Cloud OAuth setup; behavior below
> was exercised with the project's fake Google API test layer, not against live Google Sheets.

## What the demo shows

- **Onboarding from a real contact list.** Sign in with Google, pick a spreadsheet, choose the
  contact tab, and confirm which columns are name, email, and phone (phone is optional). WMT adds a
  visible `WMT ID` column, hidden row tags, its own `WMT *` tabs, and a first graph titled
  `Workplace`. A blank spreadsheet can instead get a `Contacts` tab with Name, Email, and Phone.
- **The sheet stays the source of truth.** People are the organizer's own rows, including their own
  fields, with WMT fields added as real columns and Sheets dropdowns/formats where possible.
- **People and logs.** Search the roster, open a person, edit fields, and add fields. Logs hold a
  date, organizer, notes, and an optional 1–5 assessment (1 Leader / OC, 2 Supporter, 3 Undecided,
  4 Leaning against, 5 Opposed) with an assessment-history chart.
- **Graphs.** Place the same person on more than one graph at different positions; draw solid,
  dashed, or dotted edges with a midpoint handle and direction; set what each line style means per
  graph; color nodes by latest assessment or a Select/Multiselect field; shape nodes by a Select
  field; groups (department, shift, committee) can be placed and connected like people.
- **CSV import.** Load a `.csv`/`.tsv` file or paste cells from Sheets/Excel; map columns; preview
  the exact people, logs, or edges that will be created or updated, and the rows with problems,
  before writing.
- **Change pickup.** While the page is visible, WMT checks for sheet changes and re-reads only when
  it sees one, so an editor's change in Sheets appears within about 20 seconds. WMT writes show a
  saving indicator and never leave the screen showing data the sheet does not have.
- **Sharing follows Google.** Editors edit in WMT; view-only accounts see a read-only banner and no
  edit controls. "Share with teammates" copies a link that reopens the same sheet for the next
  person.
- **Trash and safety.** Deleting a person or log never removes a row: WMT marks/clears data and
  leaves a blank row, which organizers can delete in Sheets. Deleted WMT rows can be restored, and
  Empty Trash clears them permanently.
- **Privacy.** Requests go only to Google and the static host; the privacy sentence on the landing
  page says that data is plain text in the chosen sheet and recommends a personal Google account.
  The standalone policy is at [`public/privacy.html`](../public/privacy.html), served as
  `/privacy.html`.

## Try it with fictional data

Use a **personal Google account** and only fictional people. The sample roster
([`public/samples/roster.csv`](../public/samples/roster.csv)) contains eight fictional Juniper Hotel
staff with `example.test` email addresses and no phone numbers. A 15–20 minute demo:

1. **Set up Google Cloud and run the app** as described in the [README](../README.md): enable the
   Sheets, Drive, and Picker APIs; configure the OAuth consent screen with `drive.file`; create a
   Web OAuth client for `http://localhost:5173`; create a Picker API key; fill `.env.local`; run
   `npm run dev` and open <http://localhost:5173/workplace-mapping-tool/>.
2. **Create a new spreadsheet** in the same Google account, named for the demo (for example
   "WMT demo — fictional"). Leave it empty for the fullest flow.
3. **Sign in and pick the spreadsheet.** On the empty spreadsheet, choose **Create a Contacts tab**.
   WMT creates the tab plus its own tabs and first graph.
4. **Import the fictional roster.** Open **Import**, choose the People kind, load
   `public/samples/roster.csv` (or paste its rows), map `Name`, `Email`, `Department`, `Shift`, and
   `Role`, and show the preview before importing. The eight people appear in **People**. Columns the
   contact tab does not already have default to new text fields; accept them in the mapping.
5. **Show the sheet behind it.** Open the spreadsheet in Google Sheets: note the `WMT ID` cells, the
   `WMT Groups`, `WMT Graphs`, `WMT Nodes`, `WMT Edges`, `WMT Logs`, and hidden `WMT Settings` tabs,
   and the row tags (developer metadata) that keep WMT attached to the right rows after sorting.
6. **Edit in WMT and in Sheets.** In WMT, add a Select field such as `Priority` with options `High`
   and `Normal`, and set it on two people; the contact tab gets a real dropdown column. Then edit a
   name in Sheets and wait with WMT visible — the change should appear within about 20 seconds.
7. **Log a conversation.** Open Amara Stone, add a log with today's date, an organizer (the signed-in
   contact is preselected when one matches), notes, and assessment `3`. Add a second log with
   assessment `2` to show the history chart.
8. **Map a graph.** On the `Workplace` graph, drag Amara, Mateo, and Tess onto the canvas, draw a
   solid edge between Amara and Mateo, and set the graph's line meanings (for example solid "Talks
   regularly", dashed "Covers shifts", dotted "Reports to"). Add a second graph, place Tess and Ravi
   in different positions, and color nodes by latest assessment. Point out that the same person can
   sit in different places on different graphs.
9. **Try import of another kind (optional).** Use **Import → Logs** with a two-row pasted table to
   show a preview that flags an unknown person before writing; or **Import → Edges** to add nodes
   and edges onto the chosen graph.
10. **Show safety and sharing.** Delete a log, open **Trash**, restore it, then delete again and use
    **Empty Trash**; point out that the sheet's row is blank rather than removed. Use **Share with
    teammates** to copy the WMT link, then open it in a second account with view-only access to show
    the read-only banner. With edit access, add an edge as the second editor and watch the first
    window pick it up within about 20 seconds.

### What to point out

- The contact list did not move into a new tool: WMT added columns and tabs beside it.
- The ID columns are the truth; readable names and labels in the `WMT *` tabs are copies WMT keeps
  current, so the sheet is still readable by hand.
- Direct edits are allowed everywhere. WMT protects them with WMT IDs and row tags rather than
  locking the sheet, and repairs ID/tag disagreements on an editor's next load.
- Nothing leaves the browser except requests to Google and the static host. There is no WMT login,
  no WMT database, and no access list beyond the sheet's Share dialog.

## Design choices

The app uses these deliberate design choices:

| Earlier design | This app | Why |
|---|---|---|
| People is a table the app creates | People is the organizer's existing contact tab | Easy onboarding: organizers already keep this list in Sheets |
| Properties and Options tables | Field types and options are stored as each column's Sheets dropdown or format | Separate tables would drift from the contact tab whenever someone changes a column in Sheets; storing the type on the column keeps Sheets and WMT in step |
| Logs: Assessment 1–5 | Assessment is optional | Testing found conversations without an assessment still need logging |
| Deleted Flag on tables | Deleting a person erases their contact row's cells (the blank row stays) | A roster that keeps people who left would mislead organizers; erasure also matters for sensitive data |
| *(open question: groups)* | Group nodes with organizer-managed types | Answers the open question |
| *(open questions: direct edits; campaign vs company relationships)* | Direct edits allowed, protected by row tags and WMT IDs; edges are campaign relationships, fields are company structure | Answers the open questions |

## Limitations

- **Row tags per tab.** Sheets allows 30,000 characters of developer metadata per tab. With key
  `wmt-id` and 36-character UUIDs, a tab holds about 700 tagged rows (a test stopped at 769 with a
  3-character key). Over the limit, new contact or group rows cannot be tagged and fall back to WMT
  ID only, with a "Needs attention" warning. **Fix:** shorter WMT IDs (for example 12 random
  characters) and a one-letter key raise this to roughly 2,000 or more rows per tab.
- **Partial sorts** (sorting some columns but not others) separate names from their IDs
  undetectably.
- **Remaining races.** Placing a temporary row tag uses the row's position from a read just before;
  if someone sorts in that moment, WMT notices and asks to retry. A Restore made in the instant
  between Empty Trash's confirmation and its clearing can still be erased.
- **Blank rows.** WMT never removes rows, so deleting a person or emptying Trash leaves blank rows;
  organizers can delete them in Sheets.
- **Viewers' change pickup.** Google's revision history needs edit access, so view-only accounts
  detect changes from the file's modification time, which can lag by a minute or more.
- **Change pickup** takes up to about 20 seconds; there is no instant push without a server.
- **Privacy.** Everything, including Deleted rows until Empty Trash, is readable by anyone the sheet
  is shared with and by Google.
- To verify during the build: Picker preselecting a shared file; creating multi-selection dropdowns
  through the API.

**Build notes on the limitations.** The Sheets API in this build rejected multi-selection dropdown
creation, so Multiselect uses the design's fallback: a comma-separated Text column whose type is
recorded in `WMT Settings`. Picker preselection of a shared file is still unverified live because no
OAuth client was configured here. Implementation notes from the live API probes during the sync work
put view-only change pickup at roughly 90 seconds, consistent with the "minute or more" above.

## Not in this demo

- No server, Worker, database, or instant change notifications; no encryption, offline editing,
  mobile layout, or real-time co-editing.
- No migration from earlier desktop versions.
- Later design ideas are out of scope: log visualizations beyond a person's assessment history,
  natural-leader detection, and line thickness.
- No live Google walkthrough has been completed yet; a live acceptance session against Google
  remains pending.
