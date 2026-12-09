# Thesis-to-System Comparison

## Final Thesis Document Reviewed

- `src/imports/G9-LNHS Attendance Monitoring - Copy.docx`

This is the final thesis source for this comparison. The Block5 file and the Chapter 3-only September 2026 draft are not used as the controlling final document.

Supporting evidence: current source under `src/`, `server/`, deployment configuration, and verified live behavior.

The final paper contains Chapter I through Chapter IV, an updated system-information supplement, tables, figures, references, and the methodology. It does not contain a verified Chapter V section in the extracted copy.

## Direct Chapter and Table Mapping

| Thesis location | Thesis claim or table | Current system status | Required thesis action |
|---|---|---|---|
| Chapter I — Scope and Limitations | Web-based administrator and scanning interface, unique QR, four periods, SMS, excuse entry | Matched for web portal, QR, four periods, SMS controls, and excuse/manual entry | Remove guaranteed proxy-attendance prevention and guaranteed real-time SMS claims |
| Chapter III — Proposed system/technology | MySQL, XAMPP, or SQL-style database assumptions | Not matched; system uses Firebase Firestore and Firebase Authentication | Replace with React 19, Vite 8, Express API, Firebase Authentication, Firestore, Vercel, and Render |
| Chapter IV — Table 4.1 | Gantt Chart and development schedule | Retain only if dates and completed tasks are accurate | Update completed dates and completed modules |
| Chapter IV — Table 4.2.1 | Admin data dictionary | Not matched; no SQL `Admin` table/password fields | Rewrite for Firebase Auth user UID, email, role claims/profile, timestamps |
| Chapter IV — Table 4.2.2 | Student data dictionary | Partially outdated | Rewrite for `students`: studentCode, name, grade, strand, section, adviser, teacher ID, active status, photo URL |
| Chapter IV — Table 4.2.3 | Parent data dictionary | Partially outdated | Rewrite for `parentcontacts`: student ID link, parent name, normalized mobile number |
| Chapter IV — Table 4.2.4 | Teacher data dictionary | Partially outdated | Rewrite for `teachers`: UID, name, email, strand, assigned section, approval status, role |
| Chapter IV — Table 4.2.5 | Attendance data dictionary | Not matched; paper uses one Status field | Rewrite for nested AM-1 to PM-2 scans, date, student/section/teacher IDs, SMS status, timestamps |
| Chapter IV — Table 4.2.6 | QR Code data dictionary | QR_Image Blob field is outdated | Rewrite for JTI, student ID, section ID, issue/expiry timestamps, signature state, active/revoked status |
| Chapter IV — Table 4.2.7 | SMS Notification data dictionary | Partially outdated | Rewrite for recipient, message, status, mode, attendance/student/period references, timestamps, retry/error details |
| Chapter IV — Table 4 Module Breakdown | SQL table CRUD and module responsibility | Core modules match; Twilio/top-up/native app details may not | Replace table-used SQL names with Firestore collections and remove unimplemented features |
| Chapter IV — Figure 4.6.1 | Login | Matched | Keep; describe Firebase Authentication and role/claim authorization |
| Chapter IV — Figure 4.6.2 | Dashboard | Matched for summary and records | Remove claims of guaranteed live values if edge tests are not completed |
| Chapter IV — Figure 4.6.3 | QR Scanner | Core behavior matched; scanner UI has been revised | Update screenshot and describe unified Manual Attendance, four periods, and offline queue |
| Chapter IV — Figure 4.6.4 | Student Management | Matched | Include strand/section, activation, student ID preview/export |
| Chapter IV — Figure 4.6.5 | Attendance Records | Matched; export currently roster-based for selected date ranges | Update screenshot and describe filters plus CSV export |
| Chapter IV — Figure 4.6.6 | Reports and Analytics | Matched for internal reports | Do not call monthly result official DepEd Form 2 |
| Chapter IV — Figure 4.6.7 | SMS Logs | Matched; no credit top-up evidence | Remove credit top-up and show runtime mode, status, retry/export |
| Chapter IV — Figure 4.6.8 | Settings | Matched | Describe General, Attendance, SMS, and Security tabs |
| Chapter V or final conclusion | Final conclusions/recommendations | No verified Chapter V found in the final G9 copy | Add only if Chapter V exists in the submitted final copy; keep claims evidence-based |

## Overall Verdict

**Mostly aligned at a functional level, with several outdated draft claims.**

The core purpose, QR attendance, four periods, reports, role-based staff access, SMS notification support, and data structure are consistent with the implemented system. Major mismatches remain for database terminology, SQL-style data dictionaries, mobile-app claims, Twilio support, SMS credits/top-up, offline completeness, and official DepEd Form 2 compliance.

The comparison is based on the final G9 copy plus live/code verification. It does not treat a block of sample text, a prototype image, or an unexecuted methodology sentence as proof that the system feature was completed and tested.

## Strong Matches

### 1. Web-based LNHS attendance system

**Paper:** React-like web portal for administrators and teachers, QR scanning, attendance records, reports, and SMS logs.

**System:** Implemented React/Vite web application with Express API, Firebase Authentication, Firestore, Vercel frontend, and Render API.

**Status:** Matched.

### 2. Four attendance periods

**Paper:** Two morning and two afternoon attendance checkpoints.

**System:** Server uses `AM-1`, `AM-2`, `PM-1`, and `PM-2`.

**Status:** Matched.

### 3. AM-1 cutoff

**Paper:** Attendance cutoff used for late detection.

**System:** Server cutoff defaults to `07:30` in Asia/Manila. AM-1 scans after cutoff are Late; at or before cutoff are Present.

**Status:** Matched for AM-1. AM-2, PM-1, and PM-2 use their period-specific scan behavior without applying the AM-1 cutoff.

### 4. QR credential security

**Paper:** Unique student QR codes stored in a QR table and used to record attendance.

**System:** Server issues signed, expiring, revocable LNHS1 QR credentials. HMAC-SHA-256 verifies the credential and the server resolves it to a student and section.

**Status:** Matched with an important correction: the QR identifies an attendance credential; it does not contain or guarantee the attendance marks themselves.

### 5. Student ID cards

**Paper updated supplement:** CR100 66 × 100 mm front/back ID cards with PNG/PDF export.

**System:** Student ID component uses `66 × 100 mm`, separate front/back cards, QR, PNG export, PDF export, and print support.

**Status:** Matched.

### 6. Attendance records and reports

**Paper:** Admin and teacher attendance viewing, section monitoring, analytics, and reporting.

**System:** Records page, section/student reports, daily roster export, track/section filters, and internal monthly register are implemented.

**Status:** Matched for internal reports.

### 7. SMS notification records

**Paper:** SMS notifications and SMS logs.

**System:** SMS logs, templates, runtime mode, disable switch, daily per-student cap, provider status, and retry support exist.

**Status:** Matched as implemented controls.

### 8. Role-based access

**Paper:** Admin and teacher roles with different access.

**System:** Admin and teacher claims/profile roles exist. Staff routes enforce teacher section scope and admin-only routes are protected.

**Status:** Implemented in code. Full teacher-account walkthrough remains a verification gap.

### 9. Audit logs

**Paper:** Security/access and attendance/SMS logs.

**System:** Server-written audit log collection and audit log page exist.

**Status:** Matched.

## Partial Matches

### 1. Offline operation

**Paper:** Some drafts imply mobile/offline operation or real-time synchronization; the updated supplement separately describes the implemented offline queue.

**System:** Offline attendance events use per-user localStorage, queue, retry, and pending-sync behavior. The app shell does not have a confirmed PWA/service-worker installation for full offline reload.

**Status:** Partially matched. Never state that every page works offline or that reconnect edge cases are fully tested.

### 2. Mobile application

**Paper:** Scope states a web-based portal and possibly a mobile application or mobile interface.

**System:** Responsive web application; no native Android/iOS app was found.

**Status:** Partial. The deployed web interface serves mobile browsers.

### 3. SMS provider

**Paper:** The updated supplement describes optional SMS gateway integration.

**System:** The server supports IPROG and Semaphore, selected by the server-side `SMS_PROVIDER` setting. The current Render configuration selects Semaphore. Provider acceptance does not confirm handset delivery.

**Status:** Matched for the implemented providers. The provider is Semaphore in the Render configuration. Runtime SMS mode is controlled separately in Firestore; the current admin settings report Force Live, so verify Force Simulated or Stop All SMS before any demo or test.

### 4. SMS top-up or credits

**Original paper prototype:** Teacher/admin can top up SMS credits.

**System:** No SMS credit-top-up workflow was found. Credits or gateway balance are provider concerns unless manually configured outside the app.

**Status:** Not matched in current UI.

### 5. Google sign-in

**Original paper/prototype:** Mentions using Google account login if preferred.

**System:** Firebase email/password and role authentication are implemented. No Google sign-in provider flow was verified.

**Status:** Not matched unless Google provider is separately configured and tested.

### 6. Absence monitoring

**Paper:** Automatically records absent students and allows excuse entries.

**System:** Attendance finalization logic and manual excuse/manual status routes exist.

**Status:** Partially verified. The UI and real-network absence-finalization edge cases need live testing.

### 7. Teacher section dashboard

**Paper:** Teachers monitor their assigned students and attendance.

**System:** Teacher API routes exist and filter by assigned section. Teacher portal source exists.

**Status:** Code implemented; live teacher walk-through and wrong-section test remain incomplete.

### 8. Real-time updates

**Paper:** Uses “real-time” SMS and dashboard wording.

**System:** Firestore snapshots provide live client records, and SMS attempts are logged. SMS delivery itself depends on provider mode and provider response.

**Status:** Partially matched. Use “live update” or “Firestore-backed” rather than “guaranteed real-time SMS.”

### 9. Parent portal

**Paper context diagram:** Parent receives SMS notifications.

**System:** Parent contact records and SMS logs exist. No dedicated parent login or parent dashboard was found.

**Status:** Partial: guardian notification is implemented, but a parent-facing account/portal is not established.

## Not Matched or Not Verifiable

### 1. SQL/MySQL/XAMPP database

**Older paper/data dictionary:** Uses integer primary keys, foreign keys, tables, nvarchar, blob, and user/password fields.

**System:** Firebase/Firestore collections and Firebase Authentication. There is no MySQL/XAMPP implementation.

**Status:** The paper’s final chapter/data-dictionary model is outdated and must be corrected to Firestore collections.

### 2. Conventional relational attendance table

**Older paper:** Attendance_ID, Student_ID, Date, Time, Status, and Teacher_ID in SQL-style tables.

**System:** Firestore attendance documents use document IDs and nested `scans` by period.

**Status:** Not directly matched in storage structure. The behavior is implemented, but the thesis data dictionary must reflect Firestore document structure.

### 3. QR image field stored as Blob

**Older paper:** `QR_Code_ID` and `QR_Image` blob field.

**System:** Signed credential records plus generated QR values. QR images are rendered/exported in ID cards and do not need to be a Blob database field.

**Status:** Presentation matches, but the thesis field model is outdated.

### 4. Official DepEd Form 2 certification

**Paper:** Various reports and monthly attendance references.

**System:** The monthly output is explicitly an internal register and currently says users must confirm it against the official DepEd Form 2.

**Status:** Not officially certified. Do not claim DepEd Form 2 compliance.

### 5. SMS credit top-up

**Paper prototype:** SMS credit top-up and low-credit controls.

**System:** Runtime disable/cap/template controls exist, but no SMS credit balance/top-up UI was implemented.

**Status:** Not matched.

### 6. Biometric or RFID hardware

**Fishbone or other references:** Paper mentions alternatives or hardware concepts.

**System:** Uses QR and USB keyboard-wedge scanning only.

**Status:** Do not claim biometric/RFID implementation.

### 7. End-to-end offline disconnect/reconnect test

**Paper:** Scope/abstract may imply reliable offline operation.

**System:** Offline queue code exists, but real browser disconnect/reconnect tests, conflict tests, simultaneous device tests, and app-shell/offline reload tests are incomplete.

**Status:** Not fully verified.

### 8. Full teacher account testing

**Paper:** Teacher monitoring and management claims.

**System:** Teacher routes exist in code, but no complete live teacher login and section-isolation walkthrough is recorded.

**Status:** Implemented at code level, not fully behavior-tested in production.

## Recommended Chapter Corrections

### Chapter I

Keep:

- Attendance management problem
- QR and SMS purpose
- Four-period attendance model
- Role-based users

Remove or qualify:

- Guaranteed elimination of proxy attendance
- Native mobile app unless developed
- Guaranteed real-time delivery
- Fully completed offline operation

### Chapter II

Update:

- Current literature review is general and should distinguish QR credentials, server attendance marking, and SMS provider delivery.

Add:

- Firebase Authentication and Firestore
- Express API and signed QR credentials
- React/Vite web deployment
- Local queue limitations

### Chapter III

Replace older technical assumptions:

- XAMPP/MySQL → Firebase Firestore
- SQL tables → Firestore collections
- Password fields in the application → Firebase Authentication
- QR image Blob field → signed QR credential record plus rendered QR image
- Generic “centralized database” → React + Express + Firebase Admin

### Chapter IV

Keep only verified screenshots and modules:

- Login
- Dashboard
- QR Scanner
- Student management
- Attendance Records
- Reports and Analytics
- SMS Logs
- Settings
- ID card export

Correct wording:

- Reports and exports are count-verified, not statistically “always accurate” until live tests cover edge cases.
- Monthly register is internal.
- Offline behavior is queue implementation, not fully validated PWA offline mode.
- Teacher access should be described as implementation and route enforcement, not as fully teacher-account-tested unless verified live.

### Chapter V — Only If It Exists in the Final Submitted Copy

The extracted final G9 copy does not contain a verified Chapter V section. Do not add Chapter V text unless it is present in the final submitted paper. If Chapter V is added later, conclusions should state:

- The system records four daily periods.
- QR credentials are signed and expiring.
- Admin and teacher roles are separated at the staff API level.
- Reports include student roster and period results.
- SMS is guarded and currently simulated unless live mode is safely enabled.
- Offline queue support exists but needs additional testing.
- Official DepEd report compliance was not certified.

Recommendations should be limited to:

- Complete real teacher-role testing.
- Complete offline reconnect and conflict testing.
- Document Semaphore API key setup and the simulated-mode test procedure; enable live delivery only after an approved recipient test.
- Verify the monthly register against the current official DepEd form before filing.
- Remove SQL/XAMPP and Twilio/top-up claims that are not implemented.

## Highest-Risk Statements to Remove or Change

1. “SMS is sent automatically in real time” → “SMS is attempted according to the runtime mode and logged.”
2. “The QR eliminates proxy attendance” → “The QR is a signed credential; it reduces misuse but does not guarantee identity.”
3. “The system uses XAMPP/MySQL” → “The system uses Firebase/Firestore.”
4. “All modules are fully tested” → “Build and selected live count/export checks passed; additional edge tests remain.”
5. “The monthly report is official Form 2” → “The monthly output is an internal register.”
6. “The mobile application works offline” → “The web interface has an offline attendance queue; full app-shell/PWA offline behavior is not verified.”
7. “Teachers manage all attendance without restrictions” → “Staff routes are section-scoped for teachers.”
