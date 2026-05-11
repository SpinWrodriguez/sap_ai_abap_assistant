# Copilot Instructions for sap-abap-ai-generator

## Big Picture
- This project is a Vite + React SPA (`src/main.jsx` -> `src/App.jsx`) with an Express backend in `server.js`.
- Frontend never calls SAP AI Core or remote ABAP systems directly; it calls local backend routes under `/api/*`.
- `server.js` is the integration boundary: token acquisition, AI completion proxying, telemetry persistence, and system code search HTML parsing.

## Runtime Data Flows
- AI completion flow: UI `handleSubmit` in `src/App.jsx` -> `POST /api/completion` -> `getAccessToken()` -> SAP AI completion endpoint.
- Model selection is backend-driven via `getModelByModule()` in `server.js`; Gemini is used only for `GEMINI_MODULES`, others use Sonar.
- Module metadata and default instructions are centralized in `abap-api.ts` (`MODULES`) and consumed by the UI tab bar.
- System code ingestion flow: UI `Load from System` -> `POST /api/system-code-search` -> backend GET to `{host}/spin/api_code_search` with basic auth -> ABAP extraction from HTML via `extractCodeFromHtml()`.

## Key Conventions in This Repo
- Preserve compatibility keys in modules (including typo variants like `abap-740-rediness`) because backend model mapping depends on exact `moduleKey` strings.
- Keep large payload support (`express.json({ limit: "20mb" })`) unless requirements change; ABAP code bodies can be large.
- When changing ABAP extraction, update `extractCodeFromTableRows`, `scoreCodeCandidate`, and `extractCodeFromHtml` together to avoid regressions on HTML table responses.
- Telemetry writes are intentionally serialized through `telemetryWriteQueue` and persisted to `telemetry-events.json` + daily snapshots in `telemetry-daily.json`.
- Frontend stores multi-system credentials and active selection in localStorage (`abap_assistant_systems`, `abap_assistant_active_system_id`).

## Developer Workflows
- Install deps: `npm install`
- Run full app (frontend + backend): `npm start`
- Run frontend only (Vite): `npm run dev`
- Build frontend assets for backend static serving: `npm run build`
- Lint: `npm run lint` (current ESLint config targets `*.ts`/`*.tsx`; most app logic is in `*.jsx`).
- Cloud Foundry deploy command is scripted as `npm run deploy_cf` and relies on `mta.yaml`/`mta_archives`.

## Environment and Integration Notes
- Required backend secrets: `CLIENT_ID` and `CLIENT_SECRET` (read in `server.js` via `dotenv`).
- Optional overrides: `TOKEN_URL`, `COMPLETION_URL`, `AI_RESOURCE_GROUP`, `PORT`.
- Backend serves built SPA from `dist` and uses catch-all routing for SPA paths.

## Change Guidance for AI Agents
- Favor edits in existing integration points instead of adding new services/files for the same concern.
- If you change a request/response contract for `/api/completion`, `/api/system-code-search`, or `/api/telemetry`, update both `server.js` and `src/App.jsx` in the same change.
- Keep prompts/system behavior concise and ABAP-focused; prompt policy is centralized in `SYSTEM_PROMPT` (`server.js`).
- Check both JS and TS entry files before refactoring startup code; runtime currently uses `src/main.jsx` + `src/App.jsx`.