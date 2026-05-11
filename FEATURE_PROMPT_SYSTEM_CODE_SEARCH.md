# Feature Prompt: Multi-System Code Search Ingestion

Implement an enhancement to the ABAP Assistant app so users can load ABAP source code directly from backend systems using a search string.

## Goal
Allow the user to query a system API and automatically load extracted ABAP code into the UI code editor.

## API To Call
- Endpoint pattern: `{hostUrl}/spin/api_code_search`
- Method: `GET`
- Query parameters:
  - `program=/SPIN*,/ALG/*`
  - `search_string=<user input>`
  - `sap-client=800`
  - `sap-language=EN`
- Authentication: HTTP Basic Auth using server-side configured `username` and `password`

Example:
`https://x5b.spinifexit.com:44302/spin/api_code_search?program=%2fSPIN%2a%2c%2fALG%2f%2a&search_string=CR10727&sap-client=800&sap-language=EN`

## Functional Requirements
1. Add a UI action to load code by `search_string`.
2. Parse the HTML response and extract ABAP code text.
3. Populate the main code input box with extracted code.
4. Add a hamburger menu in the header.
5. Add a menu option `System Settings`.
6. In settings, display/select up to 3 server-configured systems:
   - System display name
   - Host URL
   - Username
   - Password must remain server-side only
7. Let the user pick which configured system is active.
8. Persist system settings and active system across sessions.
9. Handle errors clearly when auth fails, response is invalid, or code extraction fails.

## Technical Notes
- Use a backend endpoint to call the remote system API securely (avoid direct browser-to-system call problems like CORS).
- Do not send system passwords from the browser to the backend.
- Perform HTML-to-code extraction server-side.
- Return normalized ABAP text to the frontend.
- Keep existing AI completion flow unchanged.

## UX Notes
- Keep flow simple:
  1. User picks active system.
  2. User enters `search_string`.
  3. User clicks `Load from System`.
  4. Code appears in the ABAP code editor.
- Support desktop and mobile layout.
