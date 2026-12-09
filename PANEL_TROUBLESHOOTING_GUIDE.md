# Troubleshooting and Bug-Fixing Guide

Start with the symptom. Do not change Firebase rules, credentials, or deployment configuration until the failing layer is identified.

## Fast Troubleshooting Procedure

| Symptom | Check first | What to do |
|---|---|---|
| Blank page or app does not open | Browser console, Network tab, Vercel deployment status | Reopen the deployed URL. Hard refresh after confirming Vercel is Ready. |
| Login fails | Email/password, Firebase Authentication account, browser console | Verify the account exists and its role is correct. Do not alter password or role data in Firestore without checking the account UID. |
| Student or section missing | Search text, track/course filter, section filter, active status | Clear filters and confirm the student belongs to the selected section and is active. |
| Attendance does not record | Scanner period, student section, API response, authentication token | Confirm the student and period, then check for duplicate, 401, 403, 429, 500, or CORS responses. |
| QR code rejected | Credential expiry, QR record `active` value, student/section assignment | Generate a new QR for the student only after confirming its previous credential is inactive or missing. |
| SMS missing | Runtime mode, disable switch, guardian number, SMS logs | Production simulated mode does not send a live gateway message. |
| Offline scan stays pending | Network status, API readiness, queued event, browser console | Reconnect, verify the Render API, then retry synchronization. Do not delete the queued event until it is confirmed synced. |
| Firestore data is empty | Sign-in role, collection name, listener errors, permissions | Confirm the account can read the collection and distinguish an empty collection from a permission denial. |
| CSV is wrong | Filter values, date range, export button, downloaded file date | Apply the desired filters again, export a fresh file, and open the newest downloaded copy. |
| ID export is wrong | Student name, student code, QR value, export format | Use the owner-name/front-back filename format and verify the QR belongs to the displayed student. |

## General Debugging Order

1. Reproduce the issue and record the exact page, date, period, role, and filters.
2. Check whether it is a UI, state, network, Firebase, or Express API problem.
3. Check browser Console and Network for JavaScript, CORS, 401, 403, 404, 429, or 500 errors.
4. Check `/health/live` and `/health/ready` on the Render API.
5. Check Vercel deployment status and the active asset filename.
6. Reproduce with a test account and test record before changing code.
7. Fix only the failing layer, run `npm run build`, and test again after deployment.

## Safe Values

- Status values: `present`, `late`, `absent`, `excused`, `pending-sync`.
- Period values: `AM-1`, `AM-2`, `PM-1`, `PM-2`.
- SMS statuses: `sent`, `simulated`, `failed`, `skipped`, `pending`.
- AM-1 cutoff: 7:30 AM; this cutoff does not apply to the later periods.

Use the detailed sections below when one of the fast-check results needs more investigation.

## PowerShell Troubleshooting Block

Run these commands from the project root. Stop and investigate if a command returns an unexpected status or error.

```powershell
# 1. Build the frontend and report the first compile problem
npm run build

# 2. Check whether the local Express API is running on port 5000
$listener = Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue
if ($listener) {
    $listener | Select-Object LocalAddress, LocalPort, OwningProcess
} else {
    Write-Host "Express API is not listening on port 5000."
}

# 3. Verify the local API health endpoints
Invoke-RestMethod -Uri "http://127.0.0.1:5000/health/live" -TimeoutSec 20
Invoke-RestMethod -Uri "http://127.0.0.1:5000/health/ready" -TimeoutSec 20

# 4. Verify the production Render API health endpoints
Invoke-RestMethod -Uri "https://lnhs-attendance-monitoring-system.onrender.com/health/live" -TimeoutSec 30
Invoke-RestMethod -Uri "https://lnhs-attendance-monitoring-system.onrender.com/health/ready" -TimeoutSec 30

# 5. Verify the production Vercel frontend
Invoke-WebRequest -Uri "https://lnhs-attendance-monitoring-system.vercel.app" -UseBasicParsing -TimeoutSec 30 |
    Select-Object StatusCode, StatusDescription

# 6. Check JavaScript syntax in the Express server
node --check server/index.js

# 7. Confirm the local and remote Git state
git status --short
git rev-parse --short HEAD
git ls-remote origin refs/heads/main
```

### Browser Network Check

1. Open Developer Tools with `F12`.
2. Select **Network** and reproduce the issue.
3. Confirm whether the request is `200`, `401`, `403`, `404`, `429`, `500`, or a CORS/timeout failure.
4. Check **Console** for the first JavaScript, Firebase, or browser error.
5. Refresh with `Ctrl+F5` after a deployment changes only if Vercel shows the new deployment is Ready.

### Diagnostic Rule

- `200` means the request succeeded.
- `401` means authentication failed or the token was missing/expired.
- `403` means authentication succeeded but the account lacks permission or section access.
- `404` means the route, document, or resource was not found.
- `429` means a request limit was exceeded.
- `500` means the server encountered an application-side error.
- CORS or timeout errors mean the browser could not complete the API request.

## 1. Easy: The system does not open or shows a blank page

**Panel question:** “What should you do if the page does not load?”

**Answer:** Check the browser URL, Internet connection, login state, and browser console. Refresh once. If a Vercel deployment is Ready and the page still fails, check Vercel Logs and the browser Network tab for a failed JavaScript or API request.

**Safe defense wording:** “We use Vercel for the frontend and Render for the API. The frontend and backend health are verified separately.”

## 2. Easy: Login fails

**Panel question:** “Why can’t a user sign in?”

**Answer:** Confirm the account is registered in Firebase Authentication, the email and password are correct, and the account is assigned the correct role. Check browser and API connectivity.

**Do not claim:** “Any account can access every feature.”

**Safe defense wording:** “Authentication is Firebase-backed, while authorization is enforced by role claims or the user role profile and staff API checks.”

## 3. Easy: A student or section is missing

**Panel question:** “Why is a student or section absent?”

**Answer:** Check whether the student is active, whether a section/track filter is selected, and whether the assigned section exists. Search filters may hide records even when data exists.

**Safe defense wording:** “The Records and Reports views apply active, section, track, status, period, and date filters. The Records export generates a roster from enrolled active students for the selected date range.”

## 4. Easy: A dropdown closes immediately

**Panel question:** “What caused the dropdown issue?”

**Answer:** Native select elements should remain open when users interact with them. The fix uses native select controls and disables only the hidden scanner keyboard capture while Manual Attendance controls have focus.

**Safe defense wording:** “The dropdown issue is UI focus interference, not a database problem.”

## 5. Easy: The wrong date or period is displayed

**Panel question:** “Why does the date or period differ?”

**Answer:** The server uses Asia/Manila for attendance dates and the configured attendance period windows. The browser may use another local timezone.

**Period rules:**

- AM-1: 7:00–7:30 AM; 7:30 AM is used for the late rule.
- AM-2: 11:00–11:30 AM.
- PM-1: 1:00–1:30 PM.
- PM-2: 4:00–4:30 PM.

## 6. Easy: A CSV is opened with the wrong program

**Panel question:** “Why does the CSV look broken?”

**Answer:** Open CSV exports in Excel or Notepad, not as a screenshot or an already-saved old file. CSV separators depend on the spreadsheet program.

**Safe defense wording:** “A downloaded old file is not regenerated. Use a fresh export from the current deployment.”

## 7. Medium: A CSV has no data

**Panel question:** “Why was the export empty?”

**Answer:** First check date, section, track, status, and period filters. Previous builds exported only existing attendance records. The current Records export uses a selected-date roster for future and no-scan dates.

**Verified behavior:**

- 14 active students × 21 dates produced 294 data rows in the Reports export verification.
- Future dates should produce student identity rows with blank period time/status fields.
- `No record` means no period mark exists.

**Troubleshooting:** Hard refresh, remove filters, generate a fresh file, then intercept counts in DevTools.

## 8. Medium: Future dates show existing-student data but no attendance status

**Panel question:** “What should a future-date export contain?”

**Answer:** It should contain every selected active student and identity information for each future date. Time and status columns remain blank because attendance has not occurred.

**Never describe blank future statuses as absence or present.**

## 9. Medium: QR scanner does not detect a code

**Panel question:** “What if the scanner does not scan?”

**Answer:** Check that the scanner is connected, the HID/keyboard-wedge input is active, the Scanner page is focused, and the QR value is registered for a student. Do not assume HID identity proves a specific device brand.

**Fix sequence:**

1. Verify keyboard input.
2. Verify the QR credential is active and unexpired.
3. Verify the student has an assigned section.
4. Verify the selected attendance period.

## 10. Medium: The same QR is rejected

**Panel question:** “What happens when a student scans twice?”

**Answer:** The server rejects a duplicate period scan for the same student and date. It prevents a second mark for that period, but it does not prove that the first scan was made by the same physical learner.

**Safe defense wording:** “The system rejects duplicate attendance marks, but it does not eliminate proxy attendance.”

## 11. Medium: Manual attendance marks immediately while typing

**Panel question:** “Why did the reason field mark attendance?”

**Answer:** This was a focus/hidden-keyboard-capture issue. Typing in Manual Attendance should not trigger QR submission. The Reason field now prevents Enter from submitting, and the hidden QR capture is disabled while Manual Attendance controls have focus.

**Defensive answer:** “Manual entry requires selecting a student and clicking Mark Attendance.”

## 12. Medium: Manual Present, Late, Absent, or Excused is wrong

**Panel question:** “How do manual statuses work?”

**Answer:** Select the student, period, status, and optional reason, then click Mark Attendance. Manual entries pass server-side authorization and duplicate-period checks.

**Do not claim:** Manual status is calculated from a QR scan.

**For manual late/excused behavior:** Explain that the server writes the selected period record and the date/period duplicate rule still applies.

## 13. Medium: SMS is not sent

**Panel question:** “Why did SMS fail?”

**Answer:** Production is configured for simulated SMS mode. In simulated mode, a live message is not sent. Other causes include missing guardian contact, emergency disable switch, runtime mode, per-student daily cap, provider failure, or server guard rejection.

**Safe defense wording:** “All SMS send paths are guarded server-side. The demo does not send live SMS.”

## 14. Medium: SMS shows Sent or Failed incorrectly

**Panel question:** “How is SMS status recorded?”

**Answer:** Check runtime mode, guardian contact, provider response, SMS logs, and the server guard. Simulated does not mean a live gateway delivery.

**Do not claim:** “Sent means the learner’s guardian physically received it.”

## 15. Hard: Offline data disappears

**Panel question:** “Does the system work offline?”

**Answer:** New attendance scans are queued locally and retry when connectivity returns. Administrative datasets cache their last successful cloud data. The browser app shell itself and every network edge case have not been certified.

**Real test needed:**

1. Load once online and confirm cache creation.
2. Go fully offline.
3. Reload and record the result.
4. Reconnect and confirm refresh.

**Safe defense wording:** “Offline queueing is implemented, but end-to-end disconnect/reconnect behavior is not fully validated.”

## 16. Hard: Cloud data is empty while the network is online

**Panel question:** “Why is the cloud data not loading?”

**Answer:** Check in this order:

1. Firebase sign-in session.
2. `/health/ready` on the Render API.
3. Vercel deployment hash.
4. `VITE_API_URL` and backend CORS origins.
5. Browser Network and Console for 401, 403, 404, 500, CORS, or timeout errors.

**The product code can use cached data, but cache never proves the cloud request succeeded.**

## 17. Hard: 401 or 403 occurs

**Panel question:** “What do 401 and 403 mean?”

**Answer:**

- 401: authentication token missing, expired, or invalid.
- 403: authenticated user lacks the required role or section access.

**Troubleshooting:** Refresh the Firebase token, verify admin/teacher role, and verify assigned section on staff routes.

**Do not expose:** Tokens, private keys, or Firebase service-account values.

## 18. Hard: Firestore permission error

**Panel question:** “Can unauthorized users read records?”

**Answer:** Access depends on Firebase Authentication and server-side role/section checks. A direct Firestore permission error should be fixed by reviewing rules and role data, not bypassed with unrestricted public access.

**Safety rule:** Never relax Firestore rules just to remove an error.

## 19. Hard: Teacher sees the wrong section

**Panel question:** “How is teacher access limited?”

**Answer:** Teacher staff routes filter data by the teacher’s assigned section. Admin-only routes require admin authorization. Teacher behavior should be described as code-implemented unless a live teacher-account walkthrough exists.

**Known gap:** No full live teacher-account walkthrough was recorded in the current evidence.

## 20. Hard: Duplicate, lost, or simultaneous scans

**Panel question:** “What happens if two scanners scan the same student at the same time?”

**Answer:** The backend uses the attendance document and period key to reject duplicate period scans. Concurrent edge cases require real simultaneous-device testing.

**Do not claim:** The system is guaranteed under all network failures and simultaneous load.

## 21. Hardest: QR credential security or proxy attendance

**Panel question:** “Can someone forge or reuse a QR?”

**Answer:** A QR is a signed, expiring credential linked to a student and section. The server validates its signature and active status. It is not a perfect identity or anti-proxy system; possession of a valid QR credential may still enable misuse.

**Do not claim:** 100% prevention of proxy attendance.

## 22. Hardest: Final issue classification

**When the panel asks for a bug, use this sequence:**

1. Is it UI-only, data-only, network-only, or server-only?
2. Is it reproducible online and offline?
3. Which date, period, role, and browser/device were used?
4. Does the browser Network tab show 200, 401, 403, 404, 500, CORS, or timeout?
5. Does the backend health endpoint return success?
6. Is an old deployed bundle or an old downloaded file involved?
7. Can it be reproduced with a prepared test credential and count-only verification?

## Coding Troubleshooting: Easy to Hardest

## C1. Easy: A JSX or JavaScript file does not compile

**Panel question:** “What do you check when the code will not build?”

**Answer:** Read the first compiler error, verify matching brackets and quotes, inspect the touched import paths, and run `npm run build`. Vite stops the build at the exact file and line for many syntax errors.

**Command:** `npm run build`

## C2. Easy: An import is missing or wrong

**Panel question:** “Why does the compiler say a component or function is missing?”

**Answer:** Check the exact exported name, relative path, and file extension. A default export must be imported without braces; a named export must use braces.

**Example:** `import Reports from './pages/Reports.jsx'`

## C3. Easy: A React state change does not appear

**Panel question:** “Why does the UI not update after a change?”

**Answer:** Verify that the component updates state through `setState`, and that the value comes from the current state rather than a stale local variable. Lists also need stable unique `key` values.

**Do not claim:** “The database updated” until the state/API response confirms it.

## C4. Easy: A button is not clickable

**Panel question:** “What should you inspect?”

**Answer:** Check that the button has `onClick`, is not disabled/loading, and is not covered by an overlapping element. A form button also needs the correct `type`.

**Rule:** Use `type="submit"` only inside a form; otherwise use `type="button"`.

## C5. Easy: A dropdown opens or collapses unexpectedly

**Panel question:** “Why does the select close?”

**Answer:** A parent component may refocus the hidden scanner input or remount the select while state changes. Native `select` elements should not be recreated inside a repeated map key or hidden keyboard handler.

**Fix principle:** Separate keyboard-capture focus from manual form focus.

## C6. Easy: A CSS change is not visible

**Panel question:** “Why is the deployed UI still old?”

**Answer:** Hard refresh the browser, confirm the new asset filename, and verify Vercel reached Ready. Old CSS or JavaScript bundles can remain cached.

**Check:** Build output, browser Network tab, and deployment commit hash.

## C7. Easy: CSS alignment differs from the design

**Panel question:** “How do you align export cards or buttons?”

**Answer:** Give the grid items equal height and anchor action elements with flex `margin-top: auto` or absolute bottom positioning. Check tablet/mobile breakpoints separately.

**Do not use:** Random pixel offsets without checking responsive widths.

## C8. Medium: React state is stale inside an event

**Panel question:** “Why does an event read the previous value?”

**Answer:** React state is asynchronous. Use the latest state setter function or derive values in the render/handler from current props. Avoid relying on a state update immediately after `setState`.

**Pattern:** `setValue((current) => ...)` for updates based on the previous value.

## C9. Medium: `useEffect` runs too often or causes a loop

**Panel question:** “What causes repeated requests?”

**Answer:** An unstable dependency array or state update inside an effect can cause reruns. Keep dependencies stable and return cleanup for timers and subscriptions.

**Check:** `setInterval`, `setTimeout`, `onSnapshot`, event listeners, and async cancellation.

## C10. Medium: A Firebase snapshot is empty

**Panel question:** “Why are Firestore records missing?”

**Answer:** Verify the collection name, document field names, user role, security rules, and whether the listener is connected. Empty collections and denied reads are different problems.

**Do not relax:** Firestore rules to bypass a permission error.

## C11. Medium: A Firestore record shape differs

**Panel question:** “How do you handle legacy and new records?”

**Answer:** Normalize fields in one function. Student and attendance data may use `id`, `code`, `studentCode`, `section`, `sectionId`, `scans`, or `status` depending on origin.

**Fix principle:** Use normalization and lookup fallbacks instead of changing every component separately.

## C12. Medium: An API route returns 401

**Panel question:** “What is the first fix?”

**Answer:** Confirm the Firebase token exists and is attached as `Authorization: Bearer <token>`. A 401 means authentication failed or the token expired.

**Do not print:** Tokens or service-account credentials.

## C13. Medium: An API route returns 403

**Panel question:** “What is the difference from 401?”

**Answer:** The user is authenticated but lacks the required role or assigned section. Verify admin/teacher role and section ownership on the backend.

**Do not claim:** Authentication equals authorization.

## C14. Medium: CORS blocks a request

**Panel question:** “Why does the browser block the API call?”

**Answer:** The Express server allowlist does not contain the frontend origin. Add the exact frontend origin or use the configured `CORS_ORIGINS` environment value.

**Never:** Use unrestricted CORS as a quick production workaround.

## C15. Medium: The production frontend calls localhost

**Panel question:** “Why does `127.0.0.1:5000` appear in production?”

**Answer:** The API base URL resolver is falling back to localhost. Production must use `VITE_API_URL` or the deployed Render URL.

**Fix:** Differentiate local hostname and production hostname in `resolveApiBaseUrl`.

## C16. Medium: CSV exports are header-only

**Panel question:** “Why did CSV generation work but contain no data?”

**Answer:** The export was previously mapped from attendance records instead of the active student roster. Build rows for every student and date, then overlay attendance marks if they exist.

**Future-date rule:** Student ID, name, date, and section exist; period time/status remain blank.

## C17. Medium: CSV status or student identity is wrong

**Panel question:** “Why does the CSV show the wrong student or blank name?”

**Answer:** The export lookup uses one identifier shape. Match by document ID and student code, and read the name/section with explicit fallbacks.

**Fix principle:** Normalize identity before combining map records.

## C18. Medium: Scanner reason typing marks attendance

**Panel question:** “Why is a text field treated as a scan?”

**Answer:** The hidden keyboard-wedge input listens globally and can receive focus from Manual Attendance typing. Disable or separate hidden scan capture while manual form controls are active.

**Fix:** Prevent Enter in the reason field and keep manual submission tied to the Mark Attendance button.

## C19. Hard: Duplicate QR scans occur

**Panel question:** “How does the backend prevent duplicates?”

**Answer:** The attendance transaction checks whether `scans[period]` exists before adding a mark. It also returns duplicate or limit errors instead of overwriting the first record.

**Test:** Same student, same date, same period, repeated from two devices.

## C20. Hard: Offline data is lost or not synchronized

**Panel question:** “How does the offline queue work?”

**Answer:** Offline attendance events are stored with a per-user localStorage key and retried through the API when connectivity returns. Use event IDs and remove only successfully synced events.

**Test gap:** Physical disconnect/reconnect and simultaneous retries have not been fully certified.

## C21. Hardest: Race condition in attendance recording

**Panel question:** “What happens if simultaneous requests arrive?”

**Answer:** Use Firestore transactions to read and update the same attendance document atomically. Check duplicate periods inside the transaction, not only in the browser.

**Never:** Depend only on the React state or UI disabled flag.

## C22. Hardest: Security or deployment incident

**Panel question:** “How should a secret or security bug be handled?”

**Answer:** Stop exposing the secret, rotate it from its provider, remove it from source/history if required, update environment variables, redeploy, and verify the app without printing the value.

**Never commit:** `.env`, Firebase private keys, QR signing secrets, SMS API keys, or service-account JSON.

## Debugging Order for Every Bug

1. Identify whether it is UI, state, Firestore, API, export, network, or deployment.
2. Reproduce with a prepared test account and test date.
3. Check browser console and Network status.
4. Check Render `/health/live` and `/health/ready`.
5. Check Vercel deployment commit and bundle filename.
6. Check server logs without exposing personal data.
7. Patch the smallest controlling layer.
8. Run build/syntax/type diagnostics.
9. Commit only relevant files.
10. Push and verify the live bundle.
11. Report counts and status without learner names or IDs.

## Recommended Coding Answer

“The issue can be classified by layer. I verify UI, state, API, database, deployment, and live output separately. I do not claim a fix works until the same behavior is reproduced after deployment.”
