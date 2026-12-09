# LNHS Attendance Monitoring System — Data Dictionary

**Purpose:** Defines the main data entities, fields, relationships, values, and storage locations used by the LNHS Attendance Monitoring System.

**Storage:** Firebase Authentication, Firebase Firestore, Firebase Storage/Cloudinary, Express API, local browser storage, and Render-deployed server services.

---

## 1. System Data Overview

| Data Entity | Primary Storage | Primary Key | Main Related Entities |
|---|---|---|---|
| User | Firebase Authentication / `users` | Firebase UID | Teacher, role/profile |
| Student | Firestore `students` | `id` / Student document ID | Section, Parent Contact, QR Credential, Attendance |
| Section | Firestore `sections` | `id` / Section document ID | Adviser/Teacher, Student |
| Teacher | Firestore `teachers` | `id` / Firebase UID | Section, User |
| Parent / Guardian Contact | Firestore `parentcontacts` | `${studentId}_parent` or generated contact ID | Student |
| Attendance | Firestore `attendance` | `ATT-YYYYMMDD-STUDENTCODE` | Student, Section, Teacher, SMS Log |
| QR Credential | Firestore `qr_codes` | `qrUuid` | Student, attendance use |
| SMS Log | Firestore `sms_logs` | Document ID | Student, Attendance, period |
| Audit Log | Firestore `audit_logs` | Document ID | User/action actor, target entity |
| Attendance Setting | Firestore `settings/attendance` | `attendance` | Attendance cutoff |
| SMS Templates | Firestore `settings/sms_templates` | `sms_templates` | SMS delivery messages |
| SMS Runtime | Firestore `settings/sms_runtime` | `sms_runtime` | SMS mode/cap/disable |
| Theme | Firestore `settings/theme` | `theme` | School-wide display theme |
| Offline Attendance Queue | Browser `localStorage` | User UID + event ID | Student, Attendance period |

---

## 2. Users and Authentication

### 2.1 Firebase Authentication Account

| Field | Type | Required | Description |
|---|---|---:|---|
| `uid` | String | Yes | Unique Firebase Authentication user ID. |
| `email` | String | Yes | School account email. |
| `displayName` | String | No | Name displayed by the application. |
| `photoURL` | String | No | Account/profile photo URL. |
| `password` | String | Conditional | Authentication password; stored securely by Firebase Authentication, never in the student data dictionary or Firestore documents. |
| `customClaims.admin` | Boolean | No | Grants administrator role. |
| `customClaims.teacher` | Boolean | No | Grants teacher role. |
| `customClaims.student` | Boolean | No | Grants student role. |

### 2.2 `users` Collection

| Field | Type | Required | Description |
|---|---|---:|---|
| `id` / `uid` | String | Yes | Links to the Firebase Authentication UID. |
| `name` | String | Yes | Display name of the account holder. |
| `email` | String | Yes | Account email address. |
| `role` | String | Yes | `admin`, `teacher`, `pending`, or `student`. |
| `approved` | Boolean | Conditional | Indicates whether a teacher account is approved. |
| `strand` | String | No | Legacy/legacy-compatible course assignment. |
| `track` | String | No | `Academic Track` or `Tech Pro Track`. |
| `sectionId` | String | No | Assigned section ID for teachers or linked records. |
| `photoURL` | String | No | Profile photo URL. |
| `createdAt` | Timestamp | No | Account/profile creation time. |
| `updatedAt` | Timestamp | No | Latest profile update time. |

---

## 3. Students

### `students` Collection

| Field | Type | Required | Description |
|---|---|---:|---|
| `id` | String | Yes | Student document ID and primary student key. |
| `studentCode` | String | Yes | Human-readable code, normally `YYYY-NNNN`. |
| `code` | String | No | Legacy student code field. |
| `name` | String | Yes | Student name in `Last Name, First Name Middle Initial.` format. |
| `gender` | String | Yes | `Male` or `Female`. |
| `track` | String | Yes | `Academic Track` or `Tech Pro Track`. |
| `strand` | String | Yes | Course/strand: `HUMSS`, `STEM`, `ABM`, `TVL`, `Electrical`, or `Carpentry`. |
| `sectionId` | String | Yes | ID of the assigned section. |
| `section` | String | Conditional | Section name or legacy section reference. |
| `sectionName` | String | No | Display name resolved for the section. |
| `adviser` | String | No | Assigned adviser/teacher name. |
| `teacherId` | String | No | UID or ID of the assigned teacher/adviser. |
| `active` | Boolean | Yes | `true` when active; `false` when inactive. |
| `photoUrl` | String | No | Student ID/profile photo URL. |
| `parentName` | String | Yes | Parent or guardian emergency-contact name. |
| `parentPhone` | String | Yes | Emergency phone number in normalized international format. |
| `relationship` | String | No | `Parent`, `Guardian`, `Grandparent`, `Sibling`, or `Other`. |
| `qrValue` | String | No | Opaque QR credential value. |
| `qrUuid` | String | No | Links the student to a Firestore QR credential record. |
| `idCardGeneratedAt` | Timestamp/String | No | Timestamp used to record ID-card generation. |
| `createdAt` | Timestamp/String | No | Student registration timestamp. |
| `updatedAt` | Timestamp/String | No | Latest student data update timestamp. |

**Name format example:** `Machado, Jashel A.`

**Student code format:** `2026-0001`

---

## 4. Sections and Advisers

### `sections` Collection

| Field | Type | Required | Description |
|---|---|---:|---|
| `id` | String | Yes | Section document ID. |
| `name` | String | Yes | Section name, for example `Socrates`, `Euler`, or `Grade 11 - Euler`. |
| `grade` | String/Number | Yes | Grade level, normally `11` or `12`. |
| `room` | String | Yes | Classroom or room assignment. |
| `track` | String | Yes | `Academic Track` or `Tech Pro Track`. |
| `strand` | String | Yes | Course/strand for the section. |
| `adviser` | String | No | Adviser display name. |
| `teacherId` | String | No | UID of the assigned teacher/adviser. |
| `active` | Boolean | Yes | Whether the section is active. |
| `createdAt` | Timestamp | No | Section creation time. |
| `updatedAt` | Timestamp | No | Latest section update time. |

### Track and Section Catalog

| Track | Strand/Course | Allowed Sections |
|---|---|---|
| Academic Track | HUMSS | Socrates, Plato, Confusious |
| Academic Track | STEM | Euler, Gaus |
| Academic Track | ABM | Dirham |
| Tech Pro Track | TVL | Muffin, Champagne, Cinnamon |
| Tech Pro Track | Electrical | Watts |
| Tech Pro Track | Carpentry | Hammer |

---

## 5. Teachers

### `teachers` Collection

| Field | Type | Required | Description |
|---|---|---:|---|
| `id` / `uid` | String | Yes | Teacher document ID and Firebase UID. |
| `name` | String | Yes | Teacher/adviser name. |
| `email` | String | Yes | Teacher login email. |
| `strand` | String | No | Legacy strand/course assignment. |
| `track` | String | No | Assigned track. |
| `sectionId` | String | No | Primary assigned section ID. |
| `approved` | Boolean | Yes | Whether the account has teacher access. |
| `role` | String | No | `teacher` or `pending`. |
| `photoURL` | String | No | Teacher profile photo. |
| `createdAt` | Timestamp | No | Teacher record creation time. |
| `updatedAt` | Timestamp | No | Latest teacher record update time. |

---

## 6. Parent and Guardian Contacts

### `parentcontacts` Collection

| Field | Type | Required | Description |
|---|---|---:|---|
| `id` | String | Yes | Document ID. |
| `studentId` | String | Yes | Student document ID. |
| `parentName` | String | Yes | Parent or guardian emergency-contact name. |
| `parentPhone` | String | Yes | Emergency contact number. |
| `relationship` | String | No | Relationship to the student. |
| `createdAt` | Timestamp | No | Contact creation time. |
| `updatedAt` | Timestamp | No | Latest contact update time. |

**Canonical emergency ID:** `${studentId}_parent`

**Accepted number format:** `+63XXXXXXXXXX`

---

## 7. Attendance

### `attendance` Collection

| Field | Type | Required | Description |
|---|---|---:|---|
| `id` | String | Yes | Attendance record ID: `ATT-YYYYMMDD-STUDENTCODE`. |
| `studentId` | String | Yes | Student document ID. |
| `studentCode` | String | Yes | Human-readable student code. |
| `sectionId` | String | Yes | Section ID at the time of recording. |
| `teacherId` | String | No | Assigned teacher ID. |
| `qrId` | String | No | QR credential UUID used for the scan. |
| `date` | String | Yes | School date in `YYYY-MM-DD` format. |
| `time` | String | Conditional | AM-1 arrival time or legacy record time. |
| `status` | String | Yes | Overall/legacy attendance status. |
| `arrivalStatus` | String | No | AM-1 status: present, late, absent, or excused. |
| `period` | String | No | Most recently recorded period or legacy period. |
| `manualEntry` | Boolean | No | Indicates manual attendance entry. |
| `scanCount` | Number | Yes | Number of periods represented in `scans`. |
| `scans` | Object | Yes | Period-to-status scan map. |
| `smsStatus` | String | No | Overall/latest SMS status. |
| `createdAt` | Timestamp | No | Initial attendance record timestamp. |
| `updatedAt` | Timestamp | No | Latest attendance update timestamp. |

### `scans` Object

| Period | Key | Description |
|---|---|---|
| AM-1 | `AM-1` | Morning arrival period. |
| AM-2 | `AM-2` | Mid-morning period. |
| PM-1 | `PM-1` | Afternoon period. |
| PM-2 | `PM-2` | Late-afternoon period. |

Each period value is an object:

| Field | Type | Required | Description |
|---|---|---:|---|
| `time` | String | No | Scan time or blank for automatic absent/manual periods. |
| `status` | String | Yes | `present`, `late`, `absent`, `excused`, or `pending-sync`. |
| `smsStatus` | String | No | SMS state for that period. |
| `reason` | String | No | Reason for manual absent/excused entry. |

### Attendance Period Rules

| Period | Normal Window | Rule |
|---|---|---|
| AM-1 | 7:00–7:30 AM | Present through 7:30 AM; later scanning may be Late. |
| AM-2 | 11:00–11:30 AM | Separate morning-period record. |
| PM-1 | 1:00–1:30 PM | Separate afternoon-period record. |
| PM-2 | 4:00–4:30 PM | Separate late-afternoon-period record. |

**AM-1 rule:** The 7:30 AM cutoff applies to AM-1 only.

**Missed-earlier-period rule:** When a later period is recorded, earlier unrecorded periods are completed as `absent`. Existing present, late, and excused periods are not overwritten.

**No record rule:** A dash or `No record` means no status was recorded. It must not automatically be treated as absence unless the backend has marked it `absent` or the report uses a confirmed absence rule.

---

## 8. QR Credentials

### `qr_codes` Collection

| Field | Type | Required | Description |
|---|---|---:|---|
| `id` / `uuid` | String | Yes | QR credential UUID used as the document ID. |
| `studentId` | String | Yes | Student document ID. |
| `studentCode` | String | Yes | Human-readable student code. |
| `sectionId` | String | Yes | Section ID used for access validation. |
| `active` | Boolean | Yes | Whether the QR credential may be used. |
| `expiresAt` | Timestamp/String | Yes | Credential expiration time. |
| `createdAt` | Timestamp | No | Credential generation timestamp. |
| `revokedAt` | Timestamp | No | QR revocation timestamp. |
| `revokedBy` | String | No | Administrator UID that revoked it. |

QR values are signed, opaque, expiring credentials. They do not contain a direct copy of attendance status or period marks.

---

## 9. SMS Data

### `sms_logs` Collection

| Field | Type | Required | Description |
|---|---|---:|---|
| `id` | String | Yes | SMS log document ID. |
| `actorUid` | String | No | UID that initiated or retried the message. |
| `studentId` | String | Yes | Student recipient key. |
| `attendanceId` | String | No | Related attendance record. |
| `period` | String | No | Attendance period associated with the message. |
| `phone` | String | No | Normalized recipient phone number. |
| `message` | String | Yes | Message text sent or simulated. |
| `status` | String | Yes | `sent`, `simulated`, `failed`, `skipped`, or `pending`. |
| `error` | String | No | Error or skip reason. |
| `mode` | String | No | `inherit`, `simulated`, or `live`. |
| `reason` | String | No | Runtime guard or provider reason. |
| `retryOf` | String | No | Previous SMS log document ID for retries. |
| `createdAt` | Timestamp | Yes | Message log creation time. |

### SMS Templates

| Template Key | Description |
|---|---|
| `present` | Template sent for Present attendance. |
| `late` | Template sent for Late attendance. |
| `absent` | Template sent for Absent attendance. |

Placeholders:

- `{student_name}`
- `{section}`
- `{period}`
- `{date}`
- `{status}`

### `settings/sms_runtime`

| Field | Type | Required | Description |
|---|---|---:|---|
| `mode` | String | Yes | `inherit`, `simulated`, or `live`. |
| `disabled` | Boolean | Yes | Emergency SMS-disable switch. |
| `dailyCapPerStudent` | Number | Yes | Maximum SMS sends per student per day. |
| `updatedAt` | Timestamp | No | Latest runtime update. |
| `updatedBy` | String | No | Administrator UID. |

When `mode` is `inherit`, `SMS_MODE` from the server environment is used.

---

## 10. Audit Logs

### `audit_logs` Collection

| Field | Type | Required | Description |
|---|---|---:|---|
| `id` | String | Yes | Audit document ID. |
| `action` | String | Yes | Recorded operation name, such as `attendance.period_recorded`. |
| `actorUid` | String | Yes | Firebase UID of the account that performed the action. |
| `targetType` | String | No | Entity category affected. |
| `targetId` | String | No | ID of the affected entity. |
| `details` | Object | No | Additional operation data. |
| `createdAt` | Timestamp | Yes | Audit event timestamp. |

Common actions include attendance recording, student changes/deletion, section changes, teacher changes, SMS retries, QR revocation, and settings updates.

---

## 11. Settings

### `settings/attendance`

| Field | Type | Required | Description |
|---|---|---:|---|
| `cutoff` | String | Yes | AM-1 cutoff in `HH:mm` format, for example `07:30`. |
| `updatedAt` | Timestamp | No | Latest setting update. |
| `updatedBy` | String | No | Administrator UID. |

### `settings/theme`

| Field | Type | Required | Description |
|---|---|---:|---|
| `name` | String | Yes | Theme name, normally `light` or `dark`. |
| `updatedAt` | Timestamp | No | Latest theme update. |
| `updatedBy` | String | No | UID that saved the theme. |

---

## 12. Offline Browser Data

### Offline Attendance Queue

Browser key pattern:

`lnhs-attendance:offline:v1:<firebase-user-uid>`

| Field | Type | Required | Description |
|---|---|---:|---|
| `eventId` | String | Yes | Unique offline event UUID. |
| `studentId` | String | Yes | Student document ID. |
| `period` | String | Yes | `AM-1`, `AM-2`, `PM-1`, or `PM-2`. |
| `date` | String | Yes | Manila-school-date string. |
| `time` | String | Yes | Localized scan time. |
| `scannedAt` | ISO String | Yes | Exact scan timestamp. |

Queued records remain on the browser until confirmed by the server or removed as duplicates.

**Additional local cache keys:**

- `lnhs-attendance:admin-data:v1:<uid>` stores cached administrative arrays for recovery/reload.

---

## 13. Main Relationships

1. A **User** authenticates as Administrator, Teacher, or Student.
2. A **Teacher** advises one or more sections.
3. A **Section** belongs to a Track and Strand/Course and contains many Students.
4. A **Student** belongs to one Section and can have one Parent/Guardian Contact.
5. A **Student** can have multiple active or revoked QR Credentials.
6. A **Student** can have one daily Attendance document containing four period scans.
7. Attendance records can create SMS Logs and Audit Log entries.
8. SMS runtime and templates are read from Firestore settings before delivery.
9. Offline attendance events are queued by browser UID and later synchronized to Firestore through the Express API.

---

## 14. Standard Status Values

| Data Area | Allowed Values |
|---|---|
| User role | `admin`, `teacher`, `pending`, `student` |
| Account approval | `true`, `false` |
| Student status | `Active`, `Inactive` |
| Track | `Academic Track`, `Tech Pro Track` |
| Attendance status | `present`, `late`, `absent`, `excused`, `pending-sync` |
| Period | `AM-1`, `AM-2`, `PM-1`, `PM-2` |
| SMS status | `sent`, `simulated`, `failed`, `skipped`, `pending` |
| SMS mode | `inherit`, `simulated`, `live` |
| Theme | `light`, `dark` |
| Relationship | `Parent`, `Guardian`, `Grandparent`, `Sibling`, `Other` |

---

## 15. Export and Report Fields

### Daily Attendance CSV

| Column | Source |
|---|---|
| Date | Attendance `date` |
| Student ID | Student code or student ID |
| Student Name | Student `name` |
| Section | Student/attendance section |
| AM-1 Time | `scans.AM-1.time` |
| AM-1 Status | `scans.AM-1.status` |
| AM-2 Time | `scans.AM-2.time` |
| AM-2 Status | `scans.AM-2.status` |
| PM-1 Time | `scans.PM-1.time` |
| PM-1 Status | `scans.PM-1.status` |
| PM-2 Time | `scans.PM-2.time` |
| PM-2 Status | `scans.PM-2.status` |
| SMS Status | Attendance `smsStatus` |

### Student Export CSV

| Column | Source |
|---|---|
| Student ID | `studentCode` / `code` / `id` |
| Name | `name` |
| Track | `track` |
| Strand / Course | `strand` |
| Section | `section` / `sectionId` resolution |
| Adviser | `adviser` |
| Parent / Guardian | `parentName` |
| Parent Phone | `parentPhone` |
| Gender | `gender` |
| Status | `active` converted to Active/Inactive |

---

## 16. Security and Validation Notes

- Firebase Authentication is required for protected API operations.
- Firebase Admin verifies identity and administrator/teacher roles on the server.
- Teacher access is limited to assigned sections.
- QR credentials are signed and expire after the configured lifetime.
- Parent/guardian information is required for student registration.
- SMS sending is guarded by runtime mode, emergency disable switch, and daily cap.
- Private Firebase credentials and API secrets must not be committed to source control.
