function shouldNotifyManualAttendance({ status, wasOverwrite }) {
  return wasOverwrite || status === "excused";
}

function getSmsTemplateKey(status) {
  if (["late", "absent", "excused"].includes(status)) return status;
  return "present";
}

function getAttendanceAction(status, period) {
  if (status === "excused") return `was marked as *excused* for ${period}`;
  return "";
}

async function dispatchSms(guard, send) {
  if (!guard.allowed) {
    return {
      status: guard.mode === "disabled" ? "skipped-disabled" : "skipped-capped",
      mode: guard.mode,
      reason: guard.reason
    };
  }
  if (guard.mode === "simulated") {
    return { status: "simulated", mode: "simulated", reason: guard.reason || "" };
  }
  return send();
}

module.exports = {
  dispatchSms,
  getAttendanceAction,
  getSmsTemplateKey,
  shouldNotifyManualAttendance,
};