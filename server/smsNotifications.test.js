const assert = require("node:assert/strict");
const test = require("node:test");
const {
  dispatchSms,
  getAttendanceAction,
  getSmsTemplateKey,
  shouldNotifyManualAttendance,
} = require("./smsNotifications");

test("new Excused manual attendance triggers an automatic notification", () => {
  assert.equal(shouldNotifyManualAttendance({ status: "excused", wasOverwrite: false }), true);
  assert.equal(shouldNotifyManualAttendance({ status: "present", wasOverwrite: false }), false);
  assert.equal(shouldNotifyManualAttendance({ status: "present", wasOverwrite: true }), true);
});

test("Excused attendance uses its own template and message action", () => {
  assert.equal(getSmsTemplateKey("excused"), "excused");
  assert.equal(getAttendanceAction("excused", "AM-1"), "was marked as *excused* for AM-1");
});

test("simulated mode returns without calling the gateway sender", async () => {
  let sendCalls = 0;
  const result = await dispatchSms({ allowed: true, mode: "simulated" }, async () => {
    sendCalls += 1;
    return { status: "sent" };
  });

  assert.deepEqual(result, { status: "simulated", mode: "simulated", reason: "" });
  assert.equal(sendCalls, 0);
});