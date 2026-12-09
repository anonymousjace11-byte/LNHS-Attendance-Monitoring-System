# LNHS Attendance Monitoring System — Entity Relationship Diagram

## Mermaid ERD

```mermaid
erDiagram
    USERS ||--o| TEACHERS : "has teacher profile"
    USERS ||--o{ AUDIT_LOGS : "performs actions"

    TRACKS ||--o{ SECTIONS : "contains"
    TRACKS ||--o{ STUDENTS : "classifies"

    TEACHERS ||--o{ SECTIONS : "advises"
    SECTIONS ||--o{ STUDENTS : "contains"

    STUDENTS ||--o| PARENTCONTACTS : "has emergency contact"
    STUDENTS ||--o{ QR_CODES : "owns"
    STUDENTS ||--o{ ATTENDANCE : "has daily records"

    ATTENDANCE ||--o{ SMS_LOGS : "may generate"
    QR_CODES ||--o{ ATTENDANCE : "used for scans"

    USERS {
        string uid PK
        string name
        string email
        string role
        boolean approved
        string track
        string strand
        string sectionId FK
        string photoURL
        timestamp createdAt
        timestamp updatedAt
    }

    TEACHERS {
        string uid PK
        string name
        string email
        string track
        string strand
        string sectionId FK
        boolean approved
        string role
        timestamp createdAt
        timestamp updatedAt
    }

    TRACKS {
        string name PK
        string category
    }

    SECTIONS {
        string id PK
        string name
        string grade
        string room
        string track FK
        string strand FK
        string adviser
        string teacherId FK
        boolean active
        timestamp createdAt
        timestamp updatedAt
    }

    STUDENTS {
        string id PK
        string studentCode
        string code
        string name
        string gender
        string track FK
        string strand FK
        string sectionId FK
        string section
        string adviser
        string teacherId FK
        boolean active
        string photoUrl
        string parentName
        string parentPhone
        string relationship
        string qrValue
        string qrUuid FK
        timestamp idCardGeneratedAt
        timestamp createdAt
        timestamp updatedAt
    }

    PARENTCONTACTS {
        string id PK
        string studentId FK
        string parentName
        string parentPhone
        string relationship
        timestamp createdAt
        timestamp updatedAt
    }

    QR_CODES {
        string uuid PK
        string studentId FK
        string studentCode
        string sectionId FK
        boolean active
        timestamp expiresAt
        timestamp createdAt
        timestamp revokedAt
        string revokedBy
    }

    ATTENDANCE {
        string id PK
        string studentId FK
        string studentCode
        string sectionId FK
        string teacherId FK
        string qrId FK
        string date
        string time
        string status
        string arrivalStatus
        string period
        boolean manualEntry
        number scanCount
        object scans
        string smsStatus
        timestamp createdAt
        timestamp updatedAt
    }

    SMS_LOGS {
        string id PK
        string actorUid FK
        string studentId FK
        string attendanceId FK
        string period
        string phone
        string message
        string status
        string error
        string mode
        string reason
        string retryOf
        timestamp createdAt
    }

    AUDIT_LOGS {
        string id PK
        string action
        string actorUid FK
        string targetType
        string targetId
        object details
        timestamp createdAt
    }

    SETTINGS {
        string id PK
        object attendance
        object smsTemplates
        object smsRuntime
        object theme
    }

    OFFLINE_ATTENDANCE_QUEUE {
        string uid PK
        string eventId PK
        string studentId FK
        string period
        string date
        string time
        string scannedAt
    }
```

## Cardinality Summary

- One **User** may have one **Teacher** profile and many **Audit Log** records.
- One **Track** has many **Sections** and **Students**.
- One **Teacher** may advise one or more **Sections**.
- One **Section** contains many **Students**.
- One **Student** has one emergency **Parent/Guardian Contact**, many **QR Credentials**, and many daily **Attendance** records.
- One **QR Credential** may be used for many attendance actions, but one scan is normally associated with one student and one section.
- One **Attendance** record may generate one or more **SMS Logs**.
- One **User** may perform many **Audit Log** actions.
- One browser **Offline Attendance Queue** belongs to one authenticated user and contains many queued student-period events.

## Nested Attendance Period Structure

`attendance.scans` is stored as a nested object rather than separate period entities:

```mermaid
erDiagram
    ATTENDANCE ||--o| AM1_SCAN : "may contain"
    ATTENDANCE ||--o| AM2_SCAN : "may contain"
    ATTENDANCE ||--o| PM1_SCAN : "may contain"
    ATTENDANCE ||--o| PM2_SCAN : "may contain"

    ATTENDANCE {
        string id PK
        string studentId FK
        string date
        string status
        object scans
    }

    AM1_SCAN {
        string time
        string status
        string smsStatus
        string reason
    }

    AM2_SCAN {
        string time
        string status
        string smsStatus
        string reason
    }

    PM1_SCAN {
        string time
        string status
        string smsStatus
        string reason
    }

    PM2_SCAN {
        string time
        string status
        string smsStatus
        string reason
    }
```

## Firestore Collection Map

| Logical Entity | Firestore Location | Key Pattern |
|---|---|---|
| Users | `users` | Firebase UID |
| Teachers | `teachers` | Firebase UID / teacher ID |
| Sections | `sections` | Document ID |
| Students | `students` | Student document ID |
| Parent Contacts | `parentcontacts` | `${studentId}_parent` or document ID |
| QR Credentials | `qr_codes` | QR UUID |
| Attendance | `attendance` | `ATT-YYYYMMDD-STUDENTCODE` |
| SMS Logs | `sms_logs` | Document ID |
| Audit Logs | `audit_logs` | Document ID |
| Attendance Settings | `settings/attendance` | `attendance` |
| SMS Templates | `settings/sms_templates` | `sms_templates` |
| SMS Runtime | `settings/sms_runtime` | `sms_runtime` |
| Theme | `settings/theme` | `theme` |
| Offline Queue | Browser local storage | `lnhs-attendance:offline:v1:<UID>` |

## Logical Constraints

- A student must belong to one section.
- A student must have one valid track and a strand/course permitted under that track.
- AM-1, AM-2, PM-1, and PM-2 are separate period keys inside one daily attendance document.
- One student should have one attendance document per school date.
- A period should not have duplicate active scans in the same attendance document.
- Later-period scans fill earlier unrecorded periods as absent without overwriting an existing status.
- A teacher must only access students and attendance belonging to assigned sections.
- Parent/guardian phone numbers should be stored in Philippine international format.
- QR credentials must be active and unexpired to record attendance.
