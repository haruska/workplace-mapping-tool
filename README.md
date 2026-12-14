# Workplace Mapping Tool

A browser app for mapping a workplace (people, conversations and connections) that keeps everything in your own Google Sheet.

This is a pilot for [LaborLab](https://github.com/LaborLabUS).

**Live demo:** <https://haruska.github.io/workplace-mapping-tool/>

## Try the pilot

1. Sign in with Google.
2. Create a blank Sheet, or paste a link to one you have (or choose **Browse Drive**).
3. Download the fictional Juniper Hotel sample CSVs, [people](https://haruska.github.io/workplace-mapping-tool/samples/roster.csv), [conversations](https://haruska.github.io/workplace-mapping-tool/samples/conversations.csv) and [connections](https://haruska.github.io/workplace-mapping-tool/samples/connections.csv), and import them on **Import** in that order.
4. Look around **People**, **Groups** and **Graphs**. Open a person to log a conversation.
5. Everything you change saves to your Sheet.

**Privacy:** use fictional data only. Your data lives in your own Google Sheet, and the app can only see Sheets it creates or you pick. See the [privacy policy](https://haruska.github.io/workplace-mapping-tool/privacy.html).

## Run locally

1. `nix develop` (or install Node 24).
2. `npm ci`
3. Copy `.env.example` to `.env.local` and set `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_API_KEY` and `VITE_GOOGLE_APP_ID`.
4. `npm run dev`, then open <http://localhost:5173/workplace-mapping-tool/>.

## License

[AGPL-3.0-only](LICENSE).
