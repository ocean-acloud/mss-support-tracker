# MSS Support Tracker

Single-page Vue 3 + TypeScript + Headless UI web application for tracking Managed Support Services (MSS) time per client, pulling tickets from an active Jira Cloud browser session via a Manifest V3 extension, exporting auto-fitted Excel (`.xlsx`) reports with clickable ticket hyperlinks, and syncing live shared reports to OneDrive via a non-premium Power Automate Teams Webhook flow on Vercel.

## Features

- **Jira Cloud Session Bridge (No API Tokens):** Reads the user's signed-in Jira browser session through the included Manifest V3 extension (`extension/`), with Space- and Company-scoped JQL, date-range filtering (`30d`, `90d`, `12 months`, `All time`), metadata caching, and non-blocking background pagination.
- **Time Tracking & Smart Locking:** Per-record Start/Stop timers with exact second remainder rollover (`h:mm`), inline `Time Spent` and `Item / Application` editing, reload recovery via `localStorage`, and strict global UI locking while saving, exporting, or syncing.
- **Live Shared Reports & Concurrent Merge:** Hash-based `#share=<token>` links with optional salted `scrypt` passcode/PIN (`HttpOnly; SameSite=Strict; Secure` cookie), instant revoke/regenerate invalidation, per-IP rate limiting, server-side 3-way record- and field-level merge, cross-tab `BroadcastChannel` + 3s live polling, and live toast notifications.
- **Strictly Limited Shared View:** Shared links hide Jira Tickets, Analytics, and the Jira session banner, displaying only the collaborative Report & Time Log table.
- **My Reports & Live Shared Links:** Any user can create and own their own reports with zero secret setup (tracked automatically via a persistent per-creator key cookie + optional Jira account identity binding). Open **My Reports** to switch between saved reports, manage share links, or delete reports even after switching Spaces or returning in a new session.
- **Read-Only Excel Output & Automatic OneDrive Sync:** Preserves all 9 report columns (`No.`, `Service Type`, `Category`, `Sub-Category`, `Task Description`, `Item / Application`, `Engineer`, `Time Spent (h:mm)`, `Ticket No`), auto-fits column widths, embeds Jira hyperlinks, adds worksheet read-only protection, and pushes updates through a server-hidden Power Automate Teams Webhook URL. Share your OneDrive `/MSS-Reports` folder as **View-Only** so everyone views the live Excel file while edits go safely through the app.
- **Analytics (Owner Workspace):** Live Chart.js breakdowns by Category, Engineer, and Item / Application or Ticket.

## Local Development

```bash
npm install
cp .env.example .env.local
npm run dev
```

Fill in `.env.local` as needed:

| Variable | Purpose |
|---|---|
| `TEAMS_WEBHOOK_URL` | Non-premium Power Automate Teams Webhook HTTP URL |
| `ONEDRIVE_FOLDER_PATH` | Target OneDrive folder (default: `/MSS-Reports`, auto-created by OneDrive) |
| `UPSTASH_REDIS_REST_URL` | Optional locally (uses `.mss-local-share.json`); required on Vercel |
| `UPSTASH_REDIS_REST_TOKEN` | Optional locally; required on Vercel |

## Chrome Extension Setup

1. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder (or extract `mss-jira-session-bridge-v1.0.0.zip` from GitHub Releases and select the extracted folder).
3. Sign in to your Jira Cloud site (`*.atlassian.net`) in a browser tab.
4. Click the extension toolbar icon and click **Test Session** to verify connectivity.

> Note: `extension/manifest.json` allows `http://localhost:*/*`, `http://127.0.0.1:*/*`, and `https://*.vercel.app/*`. If deploying to a custom domain, add it to `content_scripts[0].matches` and reload the extension.

## Power Automate Flow Setup (Standard / Non-Premium)

1. In [Power Automate](https://make.powerautomate.com), create an **Instant cloud flow**.
2. Add trigger **Microsoft Teams -> When a Teams webhook request is received** and set **Who can trigger the flow?** to **Anyone**.
3. Add action **OneDrive for Business -> Create file** using expression (`fx`) values:
   - **Folder Path:** `triggerBody()?['folderPath']`
   - **File Name:** `triggerBody()?['fileName']`
   - **File Content:** `base64ToBinary(triggerBody()?['contentBase64'])`
4. Save the flow, copy the generated **HTTP URL**, and set it as `TEAMS_WEBHOOK_URL` in `.env.local` / Vercel Environment Variables.
5. (Optional) Export the flow (**My flows -> ... -> Export -> Package (.zip)**) and attach it to your GitHub Release alongside the extension archive.

## Deploy on Vercel

No separate backend server is required. Vercel deploys the Vite SPA (`dist/`) and runs `api/share/index.ts` and `api/share/manage.ts` as Serverless Functions.

1. Push this repository to GitHub and import it in Vercel.
2. In your Vercel project, open **Storage -> Create Database -> Upstash Redis** (free tier) and connect it to the project (auto-injects `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`).
3. Under **Settings -> Environment Variables**, add:
   - `TEAMS_WEBHOOK_URL`
   - `ONEDRIVE_FOLDER_PATH` (e.g. `/MSS-Reports`)
4. Trigger a deploy / redeploy.

## Scripts

```bash
npm run test       # Run Vitest unit test suite
npm run typecheck  # Run vue-tsc --noEmit
npm run build      # Type-check and build production bundle to dist/
```
