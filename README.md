# Workplace Mapping Tool

Workplace Mapping Tool (WMT) runs in a browser and keeps the roster, relationship maps, and conversation logs in your own Google Sheet. There is no WMT server or database.

Written by [haruska](https://github.com/haruska) as a demo for the [LaborLabUS Working Group](https://github.com/LaborLabUS). This is an independent project, not an official LaborLabUS product, and is not owned or endorsed by LaborLabUS.

**Try it:** Open the pilot app and follow the [three-step setup](docs/try-it.md). Make your own Drive copy of the fictional Juniper Hotel Sheet, sign in, paste the copy's Sheet URL, then select it in Google Picker. There is no hosted pilot URL in this repository. Use fictional data only: everything is stored in plain text and readable according to the Sheet's sharing settings. See [Privacy](public/privacy.html).

## Operator setup

### Prepare the template

1. Using an owner-controlled Google account, create a new native Google Sheet named **Juniper Hotel (fictional template)**. Import [`public/samples/roster.csv`](public/samples/roster.csv) into it and rename the roster tab `Contacts`. Confirm `Name`, `Email`, `Department`, `Shift`, and `Role` are in row 1, with eight fictional rows below. Do not connect the master to WMT; leave it without `WMT ID` or `WMT *` tabs.
2. Keep the master restricted. Give named pilot volunteers **Viewer** access and allow viewers to copy it; don't make it public. Verify from an approved volunteer account that `https://docs.google.com/spreadsheets/d/<template-id>/copy` makes a separate native Sheet in that account's Drive. Put only the master ID into `VITE_JUNIPER_TEMPLATE_ID`. If unset, the app offers the CSV instead. The master ID is visible in the built app, but does not give anyone Google access.
3. Ask teammates to share only their own copy with named accounts. Have its first editor connect the `Contacts` tab before inviting viewers to open it in WMT.

### Configure Google and the app origin

1. In one [Google Cloud project](https://console.cloud.google.com/), enable the Google Sheets, Google Drive, and Google Picker APIs. Note the **project number**.
2. Configure Google Auth Platform branding, support contact and audience. For an External app in **Testing**, add each volunteer account as a test user, including teammates. Request only `https://www.googleapis.com/auth/drive.file` (not full Drive or Sheets access). Check Google's branding and review requirements for your audience; WMT serves its policy at `/privacy.html`.
3. Create a **Web application** OAuth client. Add the exact operator-approved **HTTPS origin** under Authorized JavaScript origins (no path); add `http://localhost:5173` only if needed for local testing. No redirect URI or client secret is used.
4. Create a browser API key. Restrict it to Google Picker and Drive APIs and to the app's HTTP referrer pattern, e.g. its HTTPS origin followed by `/*`; for local testing add `http://localhost:5173/*`. Also allow `https://docs.google.com/*` for Google's Picker iframe, as described in the [Picker setup guide](https://developers.google.com/workspace/drive/picker/guides/web-picker).
5. For live Google testing, copy `.env.example` to `.env.local` and set `VITE_GOOGLE_CLIENT_ID` (web client ID), `VITE_GOOGLE_API_KEY` (restricted key), `VITE_GOOGLE_APP_ID` (project number), and `VITE_JUNIPER_TEMPLATE_ID` (master Sheet ID). Vite embeds these public identifiers at build time; never commit `.env.local` or put secrets into `VITE_*` settings.

### Deploy to GitHub Pages

The public demo is built for <https://haruska.github.io/workplace-mapping-tool/>, so Vite's `base` is `/workplace-mapping-tool/`. Pushing to `main` or running the **Deploy to GitHub Pages** workflow deploys `dist/`.

1. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
2. Open **Settings → Secrets and variables → Actions → Variables** and add `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_API_KEY`, and `VITE_GOOGLE_APP_ID`. These are public identifiers embedded in the site; use repository variables, not secrets. The build fails if any of the three is missing.
3. Optionally add `VITE_JUNIPER_TEMPLATE_ID` (the master Sheet ID) to show the **Make a copy** link; if it is unset, the landing page offers the CSV fallback. Changing any of these variables requires rerunning the workflow, because Vite embeds them at build time.
4. In the OAuth client, add `https://haruska.github.io` to **Authorized JavaScript origins**.
5. On the Picker API key, add `https://haruska.github.io/*` to **Website restrictions** and keep `https://docs.google.com/*` for Google's Picker iframe.

### Run locally

The Nix flake provides Node.js 24 and npm. With direnv's shell hook enabled, run `direnv allow`
from this checkout. If using nix-direnv, its `.direnv/` cache is generated locally and ignored by Git.
Without direnv, run `nix develop` from this checkout. If flakes are not enabled in your Nix config,
run `nix --extra-experimental-features 'nix-command flakes' develop` instead.

In the resulting shell, run:

```sh
npm ci
npm run dev -- --port 5173 --strictPort
npm test
npm run build
```

For local development, open <http://localhost:5173/workplace-mapping-tool/>. For remote volunteers, serve the resulting `dist/` from the registered, approved HTTPS origin. This branch does not provision hosting or a Google project. Rebuild after changing any `VITE_*` value.

### Verify before inviting volunteers

Use disposable Sheets and approved non-owner test accounts. Check that `/copy` works, the pasted URL narrows Picker to the copy, cancel opens nothing, and **Browse Google Drive** works when the copy is not listed. Sign in as a named editor and viewer in separate sessions to verify permission handling; each must explicitly select the Sheet. The app checks that the focused selection matches the pasted URL before opening it. Google documents [`DocsView.setFileIds`](https://developers.google.com/workspace/drive/picker/reference/picker.docsview.setfileids) as a filter, not an approval or a guaranteed match for users who can't access that file. Live Google consent, filtering, writes, and role behavior have not been verified for this branch.

If consent fails, check the exact origin and test-user list. If Picker reports an invalid developer key, check the referrer and API restrictions. If your copy is missing, open it in Sheets using the same Google account and try the normal Picker. If sign-in cannot load, check connectivity to `accounts.google.com` and retain the diagnostic text when reporting it.

## License

This project is licensed under the [GNU Affero General Public License version 3 only](LICENSE) (`AGPL-3.0-only`). The full license text is in [LICENSE](LICENSE). The corresponding source is published at <https://github.com/haruska/workplace-mapping-tool>.
