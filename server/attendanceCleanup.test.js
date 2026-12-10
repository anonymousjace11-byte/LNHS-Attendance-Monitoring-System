const assert = require("node:assert/strict");
const test = require("node:test");
const {
  fingerprintAttendanceIds,
  getAttendanceCleanupRange,
  getAttendanceCleanupSelection,
} = require("./attendanceCleanup");

test("day cleanup covers exactly the selected calendar date", () => {
  assert.deepEqual(getAttendanceCleanupRange("day", "2026-12-10"), {
    startDate: "2026-12-10",
    endDate: "2026-12-10",
  });
});

test("week cleanup uses Monday through Sunday across month boundaries", () => {
  assert.deepEqual(getAttendanceCleanupRange("week", "2026-06-03"), {
    startDate: "2026-06-01",
    endDate: "2026-06-07",
  });
  assert.deepEqual(getAttendanceCleanupRange("week", "2026-03-01"), {
    startDate: "2026-02-23",
    endDate: "2026-03-01",
  });
});

test("month cleanup includes the correct final day in leap and non-leap years", () => {
  assert.deepEqual(getAttendanceCleanupRange("month", "2024-02-12"), {
    startDate: "2024-02-01",
    endDate: "2024-02-29",
  });
  assert.deepEqual(getAttendanceCleanupRange("month", "2025-02-12"), {
    startDate: "2025-02-01",
    endDate: "2025-02-28",
  });
});

test("cleanup range rejects invalid dates and units", () => {
  assert.throws(() => getAttendanceCleanupRange("year", "2026-12-10"));
  assert.throws(() => getAttendanceCleanupRange("day", "2026-02-30"));
  assert.throws(() => getAttendanceCleanupRange("day", "10/12/2026"));
});

test("attendance fingerprint is stable regardless of input order", () => {
  assert.equal(fingerprintAttendanceIds(["b", "a"]), fingerprintAttendanceIds(["a", "b"]));
});

test("all-data cleanup selection covers the attendance collection without a date range", () => {
  assert.deepEqual(getAttendanceCleanupSelection("all", "day", ""), {
    scope: "all",
    period: "all",
    startDate: null,
    endDate: null,
  });
  assert.throws(() => getAttendanceCleanupSelection("everything", "day", "2026-12-10"));
});