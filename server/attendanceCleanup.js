const { createHash } = require("crypto");

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function getAttendanceCleanupRange(period, dateValue) {
  if (!["day", "week", "month"].includes(period)) {
    throw new Error("Period must be day, week, or month.");
  }
  const match = DATE_PATTERN.exec(String(dateValue || ""));
  if (!match) throw new Error("Date must use YYYY-MM-DD format.");

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const selectedDate = new Date(Date.UTC(year, month - 1, day));
  if (selectedDate.getUTCFullYear() !== year
    || selectedDate.getUTCMonth() !== month - 1
    || selectedDate.getUTCDate() !== day) {
    throw new Error("Date is not a valid calendar day.");
  }

  let startDate = selectedDate;
  let endDate = selectedDate;
  if (period === "week") {
    const daysSinceMonday = (selectedDate.getUTCDay() + 6) % 7;
    startDate = new Date(Date.UTC(year, month - 1, day - daysSinceMonday));
    endDate = new Date(Date.UTC(year, month - 1, day - daysSinceMonday + 6));
  } else if (period === "month") {
    startDate = new Date(Date.UTC(year, month - 1, 1));
    endDate = new Date(Date.UTC(year, month, 0));
  }

  return {
    startDate: startDate.toISOString().slice(0, 10),
    endDate: endDate.toISOString().slice(0, 10),
  };
}

function getAttendanceCleanupSelection(scope, period, dateValue) {
  if (scope === "all") {
    return { scope, period: "all", startDate: null, endDate: null };
  }
  if (scope !== "period") throw new Error("Scope must be period or all.");
  return { scope, period, ...getAttendanceCleanupRange(period, dateValue) };
}

function fingerprintAttendanceIds(ids) {
  return createHash("sha256").update([...ids].sort().join("\n")).digest("hex");
}

module.exports = { fingerprintAttendanceIds, getAttendanceCleanupRange, getAttendanceCleanupSelection };