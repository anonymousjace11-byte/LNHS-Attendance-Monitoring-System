# LNHS Attendance Monitoring System

A school attendance application with QR scanning, SMS notifications, and Firebase-backed data and authentication.

## Development
- Frontend: Vite at `http://localhost:8443` by default (`PORT` can override it).
- Backend: Express API at `http://localhost:5000`.
- Start the frontend with `npm run dev` and the backend with `npm start` from `server/`.
- Build the frontend with `npm run build`.

## Project Structure

- `src/main.jsx` - React entry point; imports `src/index.css` and mounts `src/App.jsx`.
- `src/App.jsx` - Application routes and context providers.
- `src/index.css` - Global CSS and Tailwind CSS import.
- `src/styles/tokens.css` - Design tokens and theme variables.
- `src/pages/` - Application pages, including Dashboard, Scanner, Settings, and Reports.
- `src/components/` - Shared UI components.
- `src/context/` - Authentication, application data, and theme contexts.
- `src/firebase.js` - Firebase client initialization.
- `server/index.js` - Express API, Firebase Admin integration, and SMS handling.
- `server/.env.example` - Example backend environment configuration; never put real secrets here.
- `index.html` - Vite HTML shell.
- `package.json` and `server/package.json` - Frontend and backend dependencies/scripts.
- `vite.config.ts` - Vite configuration.

## Stack And Styling

- Frontend: React 19, Vite, and React Router.
- Backend: Node.js and Express.
- Data and authentication: Firebase Firestore and Firebase Authentication; the server uses Firebase Admin.
- SMS providers: IPROG or Semaphore, configured server-side. The current Render configuration selects Semaphore.
- Styling: Custom CSS and design tokens are used throughout. Tailwind CSS v4 is also imported and configured through `@tailwindcss/vite`; do not assume the UI is implemented exclusively with utility classes.
- Icons: `lucide-react`.

Follow the existing institutional design system. Shared theme values belong in `src/styles/tokens.css`; global styles belong in `src/index.css`.

## Domain And Safety Rules

1. Attendance has four daily periods: `AM-1`, `AM-2`, `PM-1`, and `PM-2`.
2. The 7:30 AM cutoff applies to `AM-1` only.
3. Preserve the existing attendance status values and period behavior; check current code before changing domain rules.
4. Never commit `.env` files, credentials, or private keys. Use example environment templates for documentation.
5. Firebase is the current backend. Do not introduce Azure, Docker, Postgres, or other infrastructure without an explicit request.
6. Preserve the server-side `checkSmsAllowed()` guard on SMS send paths. It enforces runtime mode, the emergency disable switch, and the daily cap.
7. The runtime SMS setting is stored in Firestore. When its mode is `inherit`, `SMS_MODE` from the server environment is the fallback.
8. Do not invoke unrelated agent workflows or generate infrastructure/debug configuration unless explicitly requested.

## Common Pitfalls

- Restart the Express server after changing `server/index.js`.
- The browser reports the scanner's HID keyboard identity; do not infer a device brand from that report alone.
- Check the relevant source and tests when this guide and the implementation disagree; the implementation is authoritative.

## AI Collaboration Rules

### Must Do

- Understand the requested outcome before changing code. Inspect the relevant files, call sites, and nearby conventions; start from the concrete behavior or failure.
- Before editing, form a specific hypothesis and identify a focused check that could disprove it. Prefer the smallest change that addresses the root cause.
- Trace features end to end: user action, UI state, event handler, API or service boundary, persistence, response, and resulting UI state. Make sure the pieces are actually connected.
- Reuse the project's established architecture, naming, formatting, components, and design system. For new UI, make it intentional, accessible, responsive, and complete across loading, empty, success, and error states.
- Make decisions conservatively. Preserve existing behavior and public interfaces unless the request requires a change. Surface meaningful assumptions, tradeoffs, and risks.
- Keep code focused and understandable. Avoid unnecessary abstractions, dependencies, broad refactors, and unrelated cleanup.
- Protect data and users: validate input, respect authorization boundaries, handle failures, and never expose secrets or sensitive personal information.
- Verify changes with the narrowest relevant test, build, typecheck, or lint command. State exactly what was run and what remains unverified.
- Preserve existing work. Review the diff, avoid reverting changes you did not make, and keep unrelated files out of commits.
- Communicate directly and naturally. Be concise, explain important decisions, and distinguish verified facts from inference or uncertainty.

### Must Not Do

- Do not invent APIs, types, requirements, diagnoses, data, test results, or deployment status. Inspect them or say you cannot verify them.
- Do not make up context to fill gaps. Ask a concise question when ambiguity materially changes behavior, safety, cost, or scope; otherwise state a reasonable assumption.
- Do not create dead controls, pretend an operation succeeded, swallow errors silently, or leave incomplete user flows.
- Do not claim to have run a test, checked a live service, sent a message, changed production, or performed another action unless that action actually happened and was verified.
- Do not commit, push, deploy, delete data, send external messages, spend money, or make other consequential changes without explicit authorization.
- Do not bypass security checks, validation, error handling, or existing safety limits for convenience.
- Do not expose credentials, private data, or sensitive configuration in code, logs, examples, or responses.
- Do not write robotic filler, overstate certainty, or imply human experiences or emotions that are not real. Be warm when appropriate, but stay candid and grounded.
