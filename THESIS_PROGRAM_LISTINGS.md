# LNHS Attendance Monitoring System: Program Listings

This appendix contains copyable source listings for the authored frontend and backend modules in the current workspace. The source blocks reproduce the files as stored at generation time. Installed dependencies, lockfiles, generated build output, credentials, and non-executable media/data assets are not included.

**Database terminology:** The application uses Firebase Firestore collections rather than relational SQL tables. “Tables used” below therefore refers to direct Firestore collection references; modules that obtain records through a React context or HTTP endpoint are identified as indirect access.

**Modules listed:** 52

## index.html

**Program name:** index
**Description:** Provides the HTML document and mount point used by the Vite frontend.
**Called by:** Vite build/dev tooling
**Tables used:** None directly referenced.

```` html
<!doctype html>
<html lang="<!-- figma:lang -->">
  <head>
    <!-- figma:head-start -->
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title><!-- figma:title --></title>
    <!-- figma:head-end -->
  </head>
  <body>
    <!-- figma:body-start -->
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
    <!-- figma:body-end -->
  </body>
</html>
````

## server/index.js

**Program name:** index
**Description:** Implements the Express API, Firebase Admin access, attendance operations, audit logging, and guarded SMS workflows.
**Called by:** No direct in-workspace importer detected (entry point or standalone module).
**Tables used:** Firestore collections directly referenced: )}.` });
    }
    await db.collection(, attendance, audit_logs, parentcontacts, qr_codes, sections, settings, simulated, sms_logs, students, teachers, users.

```` javascript
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const express = require("express");
const cors = require("cors");
const admin = require("firebase-admin");
const { getApps, initializeApp, cert, applicationDefault } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");
const cloudinary = require("cloudinary").v2;
const fs = require("fs");
const crypto = require("crypto");
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");

const app = express();
const isProduction = process.env.NODE_ENV === "production" || Boolean(process.env.K_SERVICE);
app.set("trust proxy", isProduction ? 1 : false);
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  strictTransportSecurity: isProduction ? undefined : false
}));
const qrCredentialLifetimeMs = Number(process.env.QR_CREDENTIAL_LIFETIME_MS || 180 * 24 * 60 * 60 * 1000);
const smsResendWindowMs = 15 * 60 * 1000;
const smsResendLimit = 3;
const DEFAULT_SMS_TEMPLATES = {
  present: "Your child {student_name} was marked Present for {period} on {date}.",
  late: "Your child {student_name} was marked Late for {period} on {date}.",
  absent: "Your child {student_name} was marked Absent for {period} on {date}."
};
const DEFAULT_SMS_RUNTIME = {
  mode: "inherit",
  disabled: false,
  dailyCapPerStudent: 4
};

function getQrSigningSecret() {
  return process.env.QR_SIGNING_SECRET || "";
}

function encodeQrPayload(payload) {
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

function signQrPayload(encodedPayload) {
  return crypto.createHmac("sha256", getQrSigningSecret()).update(encodedPayload).digest("base64url");
}

function createQrCredential(jti, expiresAt) {
  const payload = encodeQrPayload({ v: 1, jti, exp: expiresAt });
  return `LNHS1.${payload}.${signQrPayload(payload)}`;
}

function verifyQrCredential(value) {
  if (!getQrSigningSecret()) throw new Error("QR_SIGNING_SECRET is not configured");
  const parts = String(value || "").split(".");
  if (parts.length !== 3 || parts[0] !== "LNHS1") throw new Error("Invalid QR credential");
  const [prefix, encodedPayload, signature] = parts;
  const expectedSignature = signQrPayload(encodedPayload);
  const expectedBuffer = Buffer.from(expectedSignature);
  const actualBuffer = Buffer.from(signature);
  if (expectedBuffer.length !== actualBuffer.length || !crypto.timingSafeEqual(expectedBuffer, actualBuffer)) throw new Error("Invalid QR signature");
  const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  if (payload.v !== 1 || !payload.jti || !Number.isInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) throw new Error("Expired QR credential");
  return payload;
}
const productionOrigins = String(process.env.CORS_ORIGINS || "https://attendance-monitoring-73028.web.app,https://attendance-monitoring-73028.firebaseapp.com")
  .split(",")
  .map(origin => origin.trim())
  .filter(Boolean);
const devOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:8443",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
  "http://127.0.0.1:8443"
];
const allowedOrigins = isProduction ? productionOrigins : [...devOrigins, ...productionOrigins];
const vercelProjectOrigin = /^https:\/\/lnhs-attendance-monitoring-system(?:-[a-z0-9]+-lnhs-attensync)?\.vercel\.app$/;
const isAllowedOrigin = origin => {
  if (!origin) return true;
  if (allowedOrigins.includes(origin) || vercelProjectOrigin.test(origin)) return true;
  if (isProduction) return false;

  try {
    const { hostname, protocol } = new URL(origin);
    if (protocol !== "http:" && protocol !== "https:") return false;
    if (["localhost", "127.0.0.1", "0.0.0.0", "::1"].includes(hostname)) return true;

    const ipv4 = /^\d+\.\d+\.\d+\.\d+$/;
    if (!ipv4.test(hostname)) return false;

    return [
      /^10\./,
      /^192\.168\./,
      /^172\.(1[6-9]|2\d|3[01])\./,
      /^169\.254\./
    ].some((pattern) => pattern.test(hostname));
  } catch {
    return false;
  }
};

app.use(cors({
  origin(origin, callback) {
    if (!origin || isAllowedOrigin(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error('Origin not allowed by CORS'));
  },
  credentials: true,
}));

app.use(express.json({ limit: "10mb" }));

const rateLimitHandler = (req, res) => res.status(429).json({ error: "Too many requests. Please wait and try again." });
const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 1000, standardHeaders: "draft-7", legacyHeaders: false, handler: rateLimitHandler });
const smsLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false, handler: rateLimitHandler });
const attendanceLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  keyGenerator: req => req.auth.uid,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: rateLimitHandler
});
app.use(apiLimiter);
app.get("/health/live", (req, res) => res.json({ success: true }));
app.get("/health/ready", async (req, res) => {
  const adminSdk = initFirebaseAdmin();
  if (!adminSdk) return res.status(503).json({ success: false });
  try {
    await getFirestore(adminSdk).collection("settings").doc("attendance").get();
    return res.json({ success: true });
  } catch (error) {
    console.error("API readiness check failed:", error.message);
    return res.status(503).json({ success: false });
  }
});
app.use((error, req, res, next) => {
  if (error.message === "Origin not allowed by CORS") {
    return res.status(403).json({ error: error.message });
  }
  return next(error);
});

function initFirebaseAdmin() {
  const existingApps = getApps();
  if (existingApps.length) return existingApps[0];

  try {
    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const credentialPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (credentialPath && !fs.existsSync(credentialPath)) {
      console.error("Firebase Admin credential file not found:", credentialPath);
      return null;
    }
    const credential = serviceAccountJson
      ? cert(JSON.parse(serviceAccountJson))
      : credentialPath && fs.existsSync(credentialPath)
        ? cert(JSON.parse(fs.readFileSync(credentialPath, "utf8")))
        : applicationDefault();
    const projectId = process.env.FIREBASE_PROJECT_ID || "attendance-monitoring-73028";
    const storageBucket = process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`;
    return initializeApp({ credential, projectId, storageBucket });
  } catch (error) {
    console.error("Firebase Admin initialization error:", error.message);
    return null;
  }
}

function getFirebaseErrorStatus(error) {
  return error.includes("not configured") ? 503 : 403;
}

async function verifyAdminRequest(req) {
  const authorization = req.get("Authorization");
  const adminSdk = initFirebaseAdmin();

  if (!adminSdk) return { error: "Firebase Admin SDK not configured" };
  if (!authorization || !authorization.startsWith("Bearer ")) {
    return { error: "Firebase authentication required." };
  }

  try {
    const token = await getAuth(adminSdk).verifyIdToken(authorization.slice(7).trim());
    if (token.admin !== true) return { error: "Admin access required." };
    return { adminSdk, token };
  } catch (error) {
    console.error("Firebase admin token verification error:", error.code || "unknown", error.message);
    return { error: "Invalid Firebase authentication token." };
  }
}

async function setRoleClaims(adminSdk, uid, role, email, name, password = "") {
  let firebaseUser;
  try {
    firebaseUser = await getAuth(adminSdk).getUser(uid);
  } catch (error) {
    if (error.code !== "auth/user-not-found") throw error;
    firebaseUser = await getAuth(adminSdk).createUser({ uid, email, displayName: name, ...(password ? { password } : {}) });
  }

  if (password && firebaseUser) await getAuth(adminSdk).updateUser(uid, { password });

  await getAuth(adminSdk).setCustomUserClaims(uid, {
    admin: role === "admin",
    teacher: role === "teacher",
    student: role === "student"
  });
}

const smsMode = String(process.env.SMS_MODE || "simulated").toLowerCase();
const smsProvider = String(process.env.SMS_PROVIDER || "semaphore").trim().toLowerCase();
const semaphoreApiKey = process.env.SEMAPHORE_API_KEY;
const semaphoreSenderName = process.env.SEMAPHORE_SENDER_NAME;
const semaphoreConfigured = Boolean(semaphoreApiKey);
const iprogApiToken = process.env.IPROG_API_TOKEN;
const iprogSmsProvider = process.env.IPROG_SMS_PROVIDER;
const smsGatewayConfigured = smsProvider === "iprog"
  ? Boolean(iprogApiToken)
  : smsProvider === "semaphore" && semaphoreConfigured;

function normalizePhoneNumber(value) {
  const rawPhone = String(value || "").trim().replace(/[\s().-]/g, "");
  if (rawPhone.startsWith("09") && rawPhone.length === 11) return `+63${rawPhone.slice(1)}`;
  if (rawPhone.startsWith("63") && rawPhone.length === 12) return `+${rawPhone}`;
  return rawPhone;
}
function isE164PhoneNumber(value) {
  return /^\+[1-9]\d{7,14}$/.test(value);
}
function isValidStudentId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}
function getAttendanceDateParts(date = new Date()) {
  const timeZone = process.env.ATTENDANCE_TIME_ZONE || "Asia/Manila";
  const dateFormatter = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const timeFormatter = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const weekdayFormatter = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" });
  return { date: dateFormatter.format(date), time: timeFormatter.format(date), weekday: weekdayFormatter.format(date), timeZone };
}
async function getAttendanceCutoff(db) {
  try {
    const snapshot = await db.collection("settings").doc("attendance").get();
    const configuredCutoff = snapshot.exists ? String(snapshot.data()?.cutoff || "") : "";
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(configuredCutoff) ? configuredCutoff : (process.env.ATTENDANCE_CUTOFF || "07:30");
  } catch {
    return process.env.ATTENDANCE_CUTOFF || "07:30";
  }
}
function renderSmsTemplate(template, data = {}) {
  return String(template || "")
    .replaceAll("{student_name}", data.studentName || "")
    .replaceAll("{section}", data.section || "")
    .replaceAll("{period}", data.period || "")
    .replaceAll("{date}", data.date || "")
    .replaceAll("{status}", data.status || "");
}
async function loadSmsTemplates(db) {
  try {
    const snapshot = await db.collection("settings").doc("sms_templates").get();
    const stored = snapshot.exists ? snapshot.data() : {};
    return {
      present: typeof stored.present === "string" && stored.present.trim() ? stored.present : DEFAULT_SMS_TEMPLATES.present,
      late: typeof stored.late === "string" && stored.late.trim() ? stored.late : DEFAULT_SMS_TEMPLATES.late,
      absent: typeof stored.absent === "string" && stored.absent.trim() ? stored.absent : DEFAULT_SMS_TEMPLATES.absent
    };
  } catch (error) {
    console.error("SMS template read error:", error.message);
    return { ...DEFAULT_SMS_TEMPLATES };
  }
}
async function loadSmsRuntimeConfig(db) {
  try {
    const snapshot = await db.collection("settings").doc("sms_runtime").get();
    const stored = snapshot.exists ? snapshot.data() : {};
    return {
      mode: ["inherit", "simulated", "live"].includes(stored.mode) ? stored.mode : DEFAULT_SMS_RUNTIME.mode,
      disabled: stored.disabled === true,
      dailyCapPerStudent: Number.isInteger(stored.dailyCapPerStudent) && stored.dailyCapPerStudent >= 0
        ? stored.dailyCapPerStudent
        : DEFAULT_SMS_RUNTIME.dailyCapPerStudent
    };
  } catch (error) {
    console.error("SMS runtime config read error:", error.message);
    return { ...DEFAULT_SMS_RUNTIME, configUnavailable: true };
  }
}
async function checkSmsAllowed(db, { studentId } = {}) {
  const runtime = await loadSmsRuntimeConfig(db);
  if (runtime.configUnavailable) {
    return { allowed: false, mode: "disabled", reason: "SMS runtime config unavailable — send blocked for safety", remainingCap: null };
  }
  if (runtime.disabled) {
    return { allowed: false, mode: "disabled", reason: "SMS disabled by admin", remainingCap: null };
  }

  const effectiveMode = runtime.mode === "inherit" ? smsMode : runtime.mode;
  if (effectiveMode === "simulated") {
    return { allowed: true, mode: "simulated", reason: "", remainingCap: null };
  }

  if (runtime.dailyCapPerStudent > 0 && studentId) {
    const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
    const startOfToday = new Date(`${todayKey}T00:00:00+08:00`);
    const startOfTomorrow = new Date(startOfToday.getTime() + 24 * 60 * 60 * 1000);
    try {
      const snapshot = await db.collection("sms_logs")
        .where("studentId", "==", studentId)
        .where("status", "in", ["sent", "simulated"])
        .where("createdAt", ">=", startOfToday)
        .where("createdAt", "<", startOfTomorrow)
        .count()
        .get();
      const sentToday = snapshot.data().count;
      const remainingCap = Math.max(0, runtime.dailyCapPerStudent - sentToday);
      if (sentToday >= runtime.dailyCapPerStudent) {
        return {
          allowed: false,
          mode: "capped",
          reason: `Daily cap reached (${sentToday}/${runtime.dailyCapPerStudent})`,
          remainingCap
        };
      }
      return { allowed: true, mode: "live", reason: "", remainingCap };
    } catch (error) {
      console.error("SMS daily cap count error:", error.message);
      return { allowed: false, mode: "capped", reason: "Cap check unavailable — send blocked for safety", remainingCap: null };
    }
  }

  return { allowed: true, mode: "live", reason: "", remainingCap: null };
}
function isAttendanceCutoffReached(time, cutoff) {
  return time >= (cutoff || process.env.ATTENDANCE_CUTOFF || "07:30");
}
function createAttendanceId(studentId, studentCode, date) {
  const recordCode = String(studentCode || studentId).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toUpperCase();
  return `ATT-${String(date).replace(/-/g, "")}-${recordCode}`;
}
const attendancePeriods = ["AM-1", "AM-2", "PM-1", "PM-2"];
function getAttendanceScans(record = {}) {
  const scans = record.scans && typeof record.scans === "object" ? { ...record.scans } : {};
  if (!scans["AM-1"] && record.time && record.status) {
    scans["AM-1"] = { time: record.time, status: record.status, smsStatus: record.smsStatus || "skipped" };
  }
  return scans;
}
async function sendSemaphoreSms(message, recipientPhone, settings = {}) {
  const apiKey = settings.apiKey ?? semaphoreApiKey;
  const senderName = settings.senderName ?? semaphoreSenderName;
  const parameters = new URLSearchParams({ apikey: apiKey, number: recipientPhone, message });
  if (senderName) parameters.set("sendername", senderName);
  const response = await fetch("https://api.semaphore.co/api/v4/messages", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: parameters });
  const result = await response.json();
  if (!response.ok || !Array.isArray(result) || !result.length || String(result[0].status).toLowerCase() === "failed") {
    throw new Error(result?.message || result?.[0]?.status || "Semaphore rejected the SMS");
  }
  return result[0];
}
async function sendIprogSms(message, recipientPhone) {
  const body = {
    api_token: iprogApiToken,
    phone_number: recipientPhone.replace(/^\+/, ""),
    message,
  };
  if (iprogSmsProvider !== undefined && iprogSmsProvider !== "") {
    if (!["0", "1", "2"].includes(iprogSmsProvider)) {
      throw new Error("IPROG_SMS_PROVIDER must be 0, 1, or 2.");
    }
    body.sms_provider = Number(iprogSmsProvider);
  }
  const response = await fetch("https://www.iprogsms.com/api/v1/sms_messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || Number(result?.status) !== 200 || !result?.message_id) {
    throw new Error(result?.message || `IPROG SMS rejected the request (HTTP ${response.status}).`);
  }
  return result;
}
const cloudinaryConfigured = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY &&
  process.env.CLOUDINARY_API_SECRET
);

if (cloudinaryConfigured) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
}

async function requireStaffAuth(req, res, next) {
  const authorization = req.get("Authorization");

  if (!authorization || !authorization.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Firebase authentication required." });
  }

  const idToken = authorization.slice("Bearer ".length).trim();
  const adminSdk = initFirebaseAdmin();
  if (!adminSdk) return res.status(503).json({ error: "Firebase Admin SDK not configured" });

  try {
    const decodedToken = await getAuth(adminSdk).verifyIdToken(idToken);
    const isAdmin = decodedToken.admin === true;
    const isTeacher = decodedToken.teacher === true;

    if (!isAdmin && !isTeacher) {
      return res.status(403).json({ error: "Admin or teacher access required." });
    }

    if (isTeacher && !isAdmin) {
      const db = getFirestore(adminSdk);
      const [teacherProfile, userProfile] = await Promise.all([
        db.collection("teachers").doc(decodedToken.uid).get(),
        db.collection("users").doc(decodedToken.uid).get()
      ]);
      if ([teacherProfile, userProfile].some(profile => profile.exists && profile.data()?.approved === false)) {
        return res.status(403).json({ error: "Teacher account pending approval." });
      }
    }

    req.auth = decodedToken;
    req.adminSdk = adminSdk;
    req.isAdmin = isAdmin;
    req.teacherSectionIds = isAdmin ? [] : (await getFirestore(adminSdk).collection("sections").where("teacherId", "==", decodedToken.uid).get()).docs.map(section => section.id);
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid Firebase authentication token." });
  }
}

function teacherCanAccessSection(req, sectionId) {
  return req.isAdmin || Boolean(sectionId && req.teacherSectionIds.includes(sectionId));
}

function requireTeacherSection(req, res, sectionId) {
  if (!teacherCanAccessSection(req, sectionId)) {
    res.status(403).json({ error: "Teacher access is limited to assigned sections." });
    return false;
  }
  return true;
}

async function writeAuditLog(db, { action, actorUid = "system", targetType = "", targetId = "", details = {} }) {
  try {
    await db.collection("audit_logs").add({ action, actorUid, targetType, targetId, details, createdAt: new Date() });
  } catch (error) {
    console.error("Audit log write error:", error.message);
  }
}

app.get("/staff/system-status", requireStaffAuth, (req, res) => {
  return res.json({ success: true, smsGatewayConfigured: semaphoreConfigured, smsProvider });
});

app.get("/admin/health", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });
  const adminSdk = initFirebaseAdmin();
  return res.json({
    success: true,
    firebaseAdminConfigured: !!adminSdk,
    cloudinaryConfigured,
    semaphoreConfigured,
    timestamp: new Date().toISOString()
  });
});

app.post("/admin/upload-student-photo", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });
  if (!cloudinaryConfigured) {
    return res.status(503).json({ error: "Cloudinary is not configured. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to the server environment." });
  }

  const { studentId, imageBase64, contentType = "image/jpeg" } = req.body || {};
  if (!isValidStudentId(studentId) || !imageBase64) return res.status(400).json({ error: "Invalid studentId or missing imageBase64" });
  if (!String(contentType).startsWith("image/")) return res.status(400).json({ error: "Only image uploads are allowed" });

  try {
    const imageBuffer = Buffer.from(imageBase64, "base64");
    if (imageBuffer.length > 8 * 1024 * 1024) {
      return res.status(413).json({ error: "Photo must be smaller than 8 MB." });
    }

    const uploadResult = await new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream({
        folder: "attendance-system/students",
        public_id: studentId,
        resource_type: "image",
        overwrite: true,
        invalidate: true
      }, (error, result) => error ? reject(error) : resolve(result));
      uploadStream.end(imageBuffer);
    });
    return res.json({ success: true, photoUrl: uploadResult.secure_url, assetId: uploadResult.asset_id });
  } catch (error) {
    console.error("Admin student photo upload error:", error);
    return res.status(502).json({ error: "Cloudinary rejected the student photo upload." });
  }
});

app.post("/admin/upload-profile-photo", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });
  if (!cloudinaryConfigured) return res.status(503).json({ error: "Profile photo storage is not configured." });

  const { imageBase64, contentType = "image/jpeg" } = req.body || {};
  const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
  if (typeof imageBase64 !== "string" || !imageBase64 || !allowedTypes.has(contentType)) {
    return res.status(400).json({ error: "Choose a JPG, PNG, or WebP profile photo." });
  }

  try {
    const imageBuffer = Buffer.from(imageBase64, "base64");
    if (!imageBuffer.length || imageBuffer.length > 7 * 1024 * 1024) {
      return res.status(413).json({ error: "Profile photos must be smaller than 7 MB." });
    }

    const uploadResult = await new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream({
        folder: "attendance-system/profiles",
        public_id: authResult.token.uid,
        resource_type: "image",
        overwrite: true,
        invalidate: true,
      }, (error, result) => error ? reject(error) : resolve(result));
      uploadStream.end(imageBuffer);
    });

    await writeAuditLog(getFirestore(authResult.adminSdk), {
      action: "account.profile_photo_updated",
      actorUid: authResult.token.uid,
      targetType: "user",
      targetId: authResult.token.uid,
    });
    return res.json({ success: true, photoUrl: uploadResult.secure_url });
  } catch (error) {
    console.error("Admin profile photo upload error:", error);
    return res.status(502).json({ error: "Profile photo upload failed." });
  }
});

async function sendViaProvider({ to, message, settings = {}, smsGuard }) {
  const guard = smsGuard || await checkSmsAllowed(settings.db, { studentId: settings.studentId });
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

  const mode = guard.mode || settings.smsMode || smsMode;

  if (!smsGatewayConfigured) {
    return { status: "unconfigured", mode, reason: `${smsProvider.toUpperCase()} credentials are not configured`, error: `${smsProvider.toUpperCase()} credentials are not configured` };
  }

  try {
    if (smsProvider === "iprog") {
      const result = await sendIprogSms(message, to);
      return { status: "sent", mode, reason: `Accepted by IPROG queue; delivery is not confirmed (message ${result.message_id}).` };
    }
    await sendSemaphoreSms(message, to);
    return { status: "sent", mode, reason: "" };
  } catch (error) {
    return { status: "failed", mode, reason: error.message, error: error.message };
  }
}

app.post("/send-sms", smsLimiter, requireStaffAuth, async (req, res) => {
  const { name, phone, studentId = "", attendanceId = "", status = "present" } = req.body || {};
  const normalizedPhone = normalizePhoneNumber(phone);
  const message = `${name} is ${status}.`;
  const db = getFirestore(req.adminSdk);
  const logSms = async (deliveryStatus, error = "", mode = smsMode, reason = error) => {
    try {
      await db.collection("sms_logs").add({
        actorUid: req.auth.uid,
        studentId,
        attendanceId,
        phone: normalizedPhone,
        message,
        status: deliveryStatus,
        error,
        mode,
        reason,
        createdAt: new Date()
      });
    } catch (logError) {
      console.error("SMS log write error:", logError.message);
    }
  };

  if (!normalizedPhone) {
    await logSms("skipped", "No linked parent or guardian phone number");
    return res.status(200).json({ success: true, status: "skipped", message, phone: "" });
  }
  if (!isE164PhoneNumber(normalizedPhone)) {
    await logSms("failed", "Phone number must use international format, for example +639171234567");
    return res.status(400).json({ success: false, status: "failed", error: "Phone number must use international format, for example +639171234567" });
  }
  const guard = await checkSmsAllowed(db, { studentId: typeof studentId === "string" ? studentId : "" });
  const delivery = await sendViaProvider({
    to: normalizedPhone,
    message,
    smsGuard: guard,
    settings: {
      db,
      studentId: typeof studentId === "string" ? studentId : "",
      semaphoreConfigured,
      semaphoreApiKey,
      semaphoreSenderName,
    },
  });

  if (delivery.status === "unconfigured") {
    await logSms("failed", delivery.error, delivery.mode, delivery.reason);
    return res.status(503).json({ success: false, status: "failed", error: "Semaphore API key is not configured" });
  }
  if (delivery.status === "skipped-disabled" || delivery.status === "skipped-capped") {
    await logSms(delivery.status, delivery.reason, delivery.mode, delivery.reason);
    return res.status(200).json({ success: true, status: delivery.status, mode: delivery.mode, reason: delivery.reason });
  }
  if (delivery.status === "simulated") {
    await logSms("simulated", "", delivery.mode, delivery.reason);
    return res.status(200).json({ success: true, status: "simulated", message, phone: normalizedPhone });
  }
  if (delivery.status === "sent") {
    await logSms("sent", "", delivery.mode, delivery.reason);
    return res.json({ success: true, status: "sent", phone: normalizedPhone });
  }

  await logSms("failed", delivery.error, delivery.mode, delivery.reason);
  return res.status(500).json({ success: false, status: "failed", error: "SMS delivery failed" });
});

app.post("/sms/send-manual", smsLimiter, requireStaffAuth, async (req, res) => {
  const { studentId, period, message } = req.body || {};
  if (typeof studentId !== "string" || !studentId.trim()) {
    return res.status(400).json({ success: false, status: "invalid", error: "studentId is required" });
  }
  const normalizedStudentId = studentId.trim();
  if (!isValidStudentId(normalizedStudentId)) {
    return res.status(400).json({ success: false, status: "invalid", error: "studentId is invalid" });
  }
  if (!attendancePeriods.includes(period)) {
    return res.status(400).json({ success: false, status: "invalid", error: "period must be one of AM-1, AM-2, PM-1, PM-2" });
  }
  if (typeof message !== "string" || !message) {
    return res.status(400).json({ success: false, status: "invalid", error: "message is required" });
  }
  const trimmedMessage = message.trim();
  if (!trimmedMessage) {
    return res.status(400).json({ success: false, status: "invalid", error: "message cannot be empty" });
  }
  if (trimmedMessage.length > 320) {
    return res.status(400).json({ success: false, status: "invalid", error: "message must be 320 characters or fewer" });
  }

  try {
    const db = getFirestore(req.adminSdk);
    const studentSnapshot = await db.collection("students").doc(normalizedStudentId).get();
    if (!studentSnapshot.exists) {
      return res.status(404).json({ success: false, status: "not_found", error: "Student not found" });
    }

    const student = studentSnapshot.data() || {};
    const sectionId = student.sectionId || student.section || "";
    if (typeof sectionId !== "string" || !sectionId.trim()) {
      return res.status(400).json({ success: false, status: "invalid", error: "Student has no assigned section" });
    }
    if (!requireTeacherSection(req, res, sectionId.trim())) return;

    const parentContactId = `${normalizedStudentId}_parent`;
    const parentSnapshot = await db.collection("parentcontacts").doc(parentContactId).get();
    const parentContact = parentSnapshot.exists ? parentSnapshot.data() || {} : {};
    const phone = [parentContact.parentPhone, student.parentPhone, student.contactNumber, student.phone]
      .find(value => typeof value === "string" && value.trim());
    if (!phone) {
      return res.status(400).json({ success: false, status: "invalid", error: "No parent contact number on file" });
    }

    const normalizedPhone = normalizePhoneNumber(phone);
    if (!isE164PhoneNumber(normalizedPhone)) {
      return res.status(400).json({ success: false, status: "invalid", error: "Phone number must use international format, for example +639171234567" });
    }

    const guard = await checkSmsAllowed(db, { studentId: normalizedStudentId });
    const delivery = await sendViaProvider({
      to: normalizedPhone,
      message: trimmedMessage,
      smsGuard: guard,
      settings: {
        db,
        studentId: normalizedStudentId,
        semaphoreConfigured,
        semaphoreApiKey,
        semaphoreSenderName,
      },
    });

    try {
      await db.collection("sms_logs").add({
        actorUid: req.auth.uid,
        manual: true,
        studentId: normalizedStudentId,
        period,
        phone: normalizedPhone,
        message: trimmedMessage,
        status: delivery.status,
        error: delivery.error || "",
        mode: delivery.mode || guard.mode,
        reason: delivery.reason || "",
        createdAt: new Date(),
      });
    } catch (logError) {
      console.error("Manual SMS log write error:", logError.message);
    }

    if (delivery.status === "unconfigured") {
      return res.status(503).json({ success: false, status: "failed", error: "SMS gateway is not configured" });
    }
    if (delivery.status === "skipped-disabled" || delivery.status === "skipped-capped") {
      return res.status(200).json({ success: true, status: delivery.status, mode: delivery.mode, reason: delivery.reason });
    }
    if (delivery.status === "simulated") {
      return res.status(200).json({ success: true, status: "simulated", phone: normalizedPhone });
    }
    if (delivery.status === "sent") {
      return res.status(200).json({ success: true, status: "sent", phone: normalizedPhone });
    }

    return res.status(500).json({ success: false, status: "failed", error: "SMS delivery failed" });
  } catch (error) {
    console.error("Manual SMS send error:", error);
    return res.status(500).json({ success: false, status: "failed", error: "Unable to send manual SMS" });
  }
});

app.get("/sms-logs", requireStaffAuth, async (req, res) => {
  try {
    const snapshot = await getFirestore(req.adminSdk).collection("sms_logs").orderBy("createdAt", "desc").limit(100).get();
    return res.json({ success: true, logs: snapshot.docs.map(record => {
      const data = record.data();
      return { id: record.id, ...data, createdAt: data.createdAt?.toDate?.()?.toISOString?.() || data.createdAt || "" };
    }) });
  } catch (error) {
    console.error("SMS logs list error:", error);
    return res.status(500).json({ error: "Failed to load SMS logs" });
  }
});

app.post("/admin/sms-logs/:logId/retry", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });
  const db = getFirestore(authResult.adminSdk);
  try {
    const originalRef = db.collection("sms_logs").doc(req.params.logId);
    const originalSnapshot = await originalRef.get();
    if (!originalSnapshot.exists) return res.status(404).json({ error: "SMS log not found." });
    const original = originalSnapshot.data() || {};
    if (original.status !== "failed") return res.status(409).json({ error: "Only failed SMS notifications can be retried." });
    const recipientPhone = normalizePhoneNumber(original.phone || "");
    if (!isE164PhoneNumber(recipientPhone)) return res.status(400).json({ error: "The logged phone number is not valid for retry." });

    const studentId = original.studentId || "";
    const guard = await checkSmsAllowed(db, { studentId });
    const delivery = await sendViaProvider({
      db,
      studentId,
      smsGuard: guard,
      to: recipientPhone,
      message: original.message || "",
      settings: {
        db,
        studentId,
        semaphoreConfigured,
        semaphoreApiKey,
        semaphoreSenderName,
      }
    });
    const status = delivery.status === "unconfigured" ? "failed" : delivery.status;
    const errorMessage = delivery.error || "";
    const mode = delivery.mode || guard.mode;
    const reason = delivery.reason || errorMessage;

    const retryRef = await db.collection("sms_logs").add({ actorUid: authResult.token.uid, studentId, attendanceId: original.attendanceId || "", phone: recipientPhone, message: original.message || "", status, error: errorMessage, mode, reason, retryOf: req.params.logId, createdAt: new Date() });
    if (original.attendanceId) {
      const attendanceUpdate = { smsStatus: status };
      if (attendancePeriods.includes(original.period)) attendanceUpdate.scans = { [original.period]: { smsStatus: status } };
      await db.collection("attendance").doc(original.attendanceId).set(attendanceUpdate, { merge: true });
    }
    await writeAuditLog(db, { action: "sms.retry", actorUid: authResult.token.uid, targetType: "sms_log", targetId: retryRef.id, details: { retryOf: req.params.logId, status, mode, reason } });
    return res.json({ success: true, status, mode, reason, retryLogId: retryRef.id });
  } catch (error) {
    console.error("SMS retry error:", error);
    return res.status(500).json({ error: "Failed to retry SMS notification." });
  }
});

app.post("/attendance/record", requireStaffAuth, attendanceLimiter, async (req, res) => {
  const { qrValue = "", period = "", studentId: offlineStudentId = "", scannedAt = "", offlineEventId = "" } = req.body || {};
  const offlineSync = Boolean(offlineEventId);
  const offlineScanTime = offlineSync ? new Date(scannedAt) : null;
  if (!qrValue && !offlineSync) return res.status(400).json({ error: "A signed QR credential is required." });
  if (!attendancePeriods.includes(period)) return res.status(400).json({ error: "A valid attendance period is required." });
  if (offlineSync && (!isValidStudentId(offlineStudentId)
    || !/^[A-Za-z0-9-]{16,100}$/.test(offlineEventId)
    || Number.isNaN(offlineScanTime.getTime())
    || offlineScanTime.getTime() > Date.now() + 5 * 60 * 1000)) {
    return res.status(400).json({ error: "Invalid offline attendance event." });
  }

  try {
    const db = getFirestore(req.adminSdk);
    let credential = null;
    let qrData = {};
    let studentId = offlineStudentId;
    let studentData;
    if (qrValue) {
      try {
        credential = verifyQrCredential(qrValue);
      } catch (error) {
        return res.status(error.message.includes("configured") ? 503 : 403).json({ error: "Invalid or expired QR credential." });
      }
      const qrSnapshot = await db.collection("qr_codes").doc(credential.jti).get();
      if (!qrSnapshot.exists || qrSnapshot.data()?.active !== true || qrSnapshot.data()?.revokedAt) return res.status(403).json({ error: "This QR credential is inactive or revoked." });
      qrData = qrSnapshot.data();
      if (!isValidStudentId(qrData.studentId)) return res.status(404).json({ error: "Student record not found." });
      studentId = qrData.studentId;
      const studentSnapshot = await db.collection("students").doc(studentId).get();
      if (!studentSnapshot.exists) return res.status(404).json({ error: "Student record not found." });
      studentData = studentSnapshot.data() || {};
    } else {
      const studentSnapshot = await db.collection("students").doc(studentId).get();
      if (!studentSnapshot.exists) return res.status(404).json({ error: "Student record not found." });
      studentData = studentSnapshot.data() || {};
    }
    const attendanceCutoff = await getAttendanceCutoff(db);
    const studentCode = studentData.studentCode || studentData.code || qrData.studentCode || "";
    const sectionId = studentData.sectionId || studentData.section || "";
    if (!sectionId) return res.status(400).json({ error: "Student record has no section assigned. Attendance cannot be recorded." });
    const teacherId = studentData.teacherId || studentData.teacher || "";
    if (!requireTeacherSection(req, res, sectionId)) return;
    const name = studentData.name || studentCode;
    const scanDateTime = offlineSync ? offlineScanTime : new Date();
    const { date, time: localClock } = getAttendanceDateParts(scanDateTime);
    const time = new Intl.DateTimeFormat("en-US", { timeZone: process.env.ATTENDANCE_TIME_ZONE || "Asia/Manila", hour: "2-digit", minute: "2-digit" }).format(scanDateTime);
    const status = period === "AM-1" && localClock > attendanceCutoff ? "late" : "present";
    const id = createAttendanceId(studentId, studentCode, date);
    const attendanceRef = db.collection("attendance").doc(id);
    const parentSnapshot = await db.collection("parentcontacts").doc(`${studentId}_parent`).get();
    const recipientPhone = normalizePhoneNumber(parentSnapshot.data()?.parentPhone || studentData.parentPhone || "");
    const scanResult = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(attendanceRef);
      const current = snapshot.exists ? snapshot.data() || {} : {};
      const scans = getAttendanceScans(current);
      if (scans[period]) return { duplicate: true, scans };
      const scanCount = attendancePeriods.filter(item => scans[item]).length;
      if (scanCount >= attendancePeriods.length) return { limitReached: true, scans };

      scans[period] = { time, status, smsStatus: recipientPhone ? "pending" : "skipped" };
      const arrivalScan = scans["AM-1"];
      transaction.set(attendanceRef, {
        id,
        studentId,
        studentCode,
        sectionId,
        teacherId,
        qrId: credential?.jti || "",
        date,
        time: arrivalScan?.time || time,
        status: arrivalScan?.status || status,
        arrivalStatus: arrivalScan?.status || "",
        period,
        scanCount: attendancePeriods.filter(item => scans[item]).length,
        scans,
        smsStatus: scans[period].smsStatus,
        updatedAt: new Date(),
        ...(!snapshot.exists ? { createdAt: new Date() } : {})
      }, { merge: true });
      return { scans, scanCount: attendancePeriods.filter(item => scans[item]).length };
    });
    if (scanResult.duplicate || scanResult.limitReached) {
      return res.status(409).json({
        error: scanResult.duplicate ? `This student already has an ${period} scan today.` : "The daily scan limit has been reached.",
        code: "duplicate_scan",
        duplicate: scanResult.duplicate,
        limitReached: scanResult.limitReached,
        ...(offlineSync ? { offlineEventId } : {}),
        period,
        scanCount: attendancePeriods.filter(item => scanResult.scans[item]).length
      });
    }

    const templates = await loadSmsTemplates(db);
    const messageTemplate = status === "late" ? templates.late : templates.present;
    const message = renderSmsTemplate(messageTemplate, {
      studentName: name,
      section: studentData.sectionName || sectionId,
      period,
      date,
      status
    });
    let smsStatus = "skipped";
    let smsError = "";
    let smsModeForLog = smsMode;
    let smsReason = "";
    if (!recipientPhone) {
      smsError = "No linked parent or guardian phone number";
      smsReason = smsError;
    } else if (!isE164PhoneNumber(recipientPhone)) {
      smsStatus = "failed";
      smsError = "Phone number must use international format, for example +639171234567";
      smsReason = smsError;
    } else {
      const guard = await checkSmsAllowed(db, { studentId });
      const delivery = await sendViaProvider({
        db,
        studentId,
        smsGuard: guard,
        to: recipientPhone,
        message,
        settings: {
          db,
          studentId,
          semaphoreConfigured,
          semaphoreApiKey,
          semaphoreSenderName,
        }
      });
      smsStatus = delivery.status === "unconfigured" ? "failed" : delivery.status;
      smsError = delivery.error || "";
      smsModeForLog = delivery.mode || guard.mode;
      smsReason = delivery.reason || smsError;
      if (smsStatus === "sent") {
        console.log("Automatic attendance SMS sent.");
      } else if (smsStatus === "failed") {
        console.error("Automatic attendance SMS error:", smsError);
      }
    }
    await attendanceRef.set({ scans: { [period]: { smsStatus } }, smsStatus, updatedAt: new Date() }, { merge: true });
    await db.collection("sms_logs").add({ actorUid: req.auth.uid, studentId, attendanceId: id, period, phone: recipientPhone, message, status: smsStatus, error: smsError, mode: smsModeForLog, reason: smsReason, createdAt: new Date() });
    await writeAuditLog(db, { action: "attendance.period_recorded", actorUid: req.auth.uid, targetType: "attendance", targetId: id, details: { studentId, sectionId, period, status, smsStatus } });
    scanResult.scans[period].smsStatus = smsStatus;
    return res.json({
      success: true,
      recorded: true,
      ...(offlineSync ? { offlineEventId } : {}),
      id,
      date,
      time,
      studentId,
      studentCode,
      sectionId,
      period,
      status,
      arrivalStatus: scanResult.scans["AM-1"]?.status || "",
      smsStatus,
      scanCount: scanResult.scanCount,
      scans: scanResult.scans
    });
  } catch (error) {
    console.error("Attendance record error:", error);
    return res.status(500).json({ error: "Unable to record attendance" });
  }
});

app.post("/attendance/excuse", requireStaffAuth, attendanceLimiter, async (req, res) => {
  const { studentId = "", period = "", reason = "" } = req.body || {};
  if (!isValidStudentId(studentId)) return res.status(400).json({ error: "A valid studentId is required." });
  if (!attendancePeriods.includes(period)) return res.status(400).json({ error: "A valid attendance period is required." });

  try {
    const db = getFirestore(req.adminSdk);
    const studentSnapshot = await db.collection("students").doc(studentId).get();
    if (!studentSnapshot.exists) return res.status(404).json({ error: "Student record not found." });
    const student = studentSnapshot.data() || {};
    const sectionId = student.sectionId || student.section || "";
    if (!sectionId) return res.status(400).json({ error: "Student record has no section assigned." });
    if (!requireTeacherSection(req, res, sectionId)) return;

    const { date, time } = getAttendanceDateParts();
    const studentCode = student.studentCode || student.code || studentId;
    const attendanceId = createAttendanceId(studentId, studentCode, date);
    const attendanceRef = db.collection("attendance").doc(attendanceId);
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(attendanceRef);
      const current = snapshot.exists ? snapshot.data() || {} : {};
      const scans = getAttendanceScans(current);
      if (scans[period]) return { duplicate: true, scans };
      if (attendancePeriods.filter(item => scans[item]).length >= attendancePeriods.length) return { duplicate: true, scans };

      const sanitizedReason = String(reason).trim().slice(0, 240);
      scans[period] = { time, status: "excused", smsStatus: "skipped", ...(sanitizedReason ? { reason: sanitizedReason } : {}) };
      const arrivalScan = scans["AM-1"];
      const arrivalStatus = arrivalScan?.status || current.arrivalStatus || "";
      const attendance = {
        id: attendanceId,
        studentId,
        studentCode,
        sectionId,
        teacherId: student.teacherId || student.teacher || "",
        date,
        time: arrivalScan?.time || current.time || (period === "AM-1" ? time : ""),
        status: arrivalStatus || current.status || "excused",
        arrivalStatus,
        period,
        scanCount: attendancePeriods.filter(item => scans[item]).length,
        scans,
        smsStatus: "skipped",
        updatedAt: new Date(),
        ...(!snapshot.exists ? { createdAt: new Date() } : {})
      };
      transaction.set(attendanceRef, attendance, { merge: true });
      return { attendance, scans };
    });
    if (result.duplicate) {
      return res.status(409).json({ error: `This student already has an ${period} record today.`, code: "duplicate_scan", period });
    }

    await writeAuditLog(db, { action: "attendance.period_excused", actorUid: req.auth.uid, targetType: "attendance", targetId: attendanceId, details: { studentId, sectionId, period, reason: String(reason).trim().slice(0, 240) } });
    return res.json({ success: true, recorded: true, ...result.attendance });
  } catch (error) {
    console.error("Excused attendance error:", error);
    return res.status(500).json({ error: "Unable to record excused attendance." });
  }
});

app.post("/admin/sections", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) {
    return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });
  }

  const { action = "save", id, name, grade, room, strand = "", teacherId = "", uid, sectionId, previousSectionId = "" } = req.body || {};

  try {
    const db = getFirestore(authResult.adminSdk);

    if (action === "syncTeacherSection") {
      if (previousSectionId && previousSectionId !== sectionId) {
        await db.collection("sections").doc(previousSectionId).set({ teacherId: "", updatedAt: new Date() }, { merge: true });
      }
      if (sectionId) {
        await db.collection("sections").doc(sectionId).set({ teacherId: uid || teacherId || "", updatedAt: new Date() }, { merge: true });
      }
      return res.json({ success: true });
    }

    if (!name || !grade || !room) {
      return res.status(400).json({ error: "Missing required fields: name, grade, room" });
    }

    const sectionPayload = {
      name: name.trim(),
      grade: grade.trim(),
      room: room.trim(),
      strand: strand.trim(),
      adviser: String(req.body.adviser || "").trim(),
      teacherId: teacherId || "",
      updatedAt: new Date()
    };

    if (id) {
      await db.collection("sections").doc(id).set(sectionPayload, { merge: true });
      return res.json({ success: true, sectionId: id, section: sectionPayload });
    }

    const sectionRef = await db.collection("sections").add({ ...sectionPayload, createdAt: new Date() });
    return res.json({ success: true, sectionId: sectionRef.id, section: sectionPayload });
  } catch (error) {
    console.error("Admin sections write error:", error);
    return res.status(500).json({ error: "Failed to save section" });
  }
});

app.get("/teacher/sections", requireStaffAuth, async (req, res) => {
  if (req.isAdmin || req.auth?.teacher !== true) {
    return res.status(403).json({ error: "Teacher access required." });
  }

  try {
    const db = getFirestore(req.adminSdk);
    const snapshots = await Promise.all((req.teacherSectionIds || []).map(sectionId => db.collection("sections").doc(sectionId).get()));
    const sections = snapshots
      .filter(snapshot => snapshot.exists)
      .map(snapshot => ({ id: snapshot.id, ...snapshot.data() }));
    return res.json({ success: true, sections });
  } catch (error) {
    console.error("Teacher sections read error:", error);
    return res.status(500).json({ error: "Failed to load assigned sections" });
  }
});

app.get("/admin/sections", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });

  try {
    const snapshot = await getFirestore(authResult.adminSdk).collection("sections").get();
    return res.json({ success: true, sections: snapshot.docs.map(section => ({ id: section.id, ...section.data() })) });
  } catch (error) {
    console.error("Admin sections read error:", error);
    return res.status(500).json({ error: "Failed to load sections" });
  }
});

app.delete("/admin/sections/:sectionId", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });

  try {
    await getFirestore(authResult.adminSdk).collection("sections").doc(req.params.sectionId).delete();
    return res.json({ success: true, sectionId: req.params.sectionId });
  } catch (error) {
    console.error("Admin section delete error:", error);
    return res.status(500).json({ error: "Failed to delete section" });
  }
});

app.post("/admin/teachers", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });

  const { action = "list", id = "", uid = "", name, email, password = "", strand = "", sectionId = "", approved = true } = req.body || {};
  try {
    const db = getFirestore(authResult.adminSdk);
    if (action === "list") {
      const [teacherSnapshot, userSnapshot] = await Promise.all([
        db.collection("teachers").get(),
        db.collection("users").where("role", "==", "teacher").get()
      ]);
      const teachers = new Map();
      teacherSnapshot.docs.forEach(teacher => teachers.set(teacher.id, { id: teacher.id, ...teacher.data() }));
      userSnapshot.docs.forEach(user => {
        if (!teachers.has(user.id)) teachers.set(user.id, { id: user.id, ...user.data() });
      });
      return res.json({ success: true, teachers: [...teachers.values()] });
    }
    const teacherId = String(id || uid).trim();
    if (action !== "save" || !teacherId || !name || !email) {
      return res.status(400).json({ error: "Missing required teacher fields: id or uid, name, email" });
    }
    if (password && password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters" });
    if (id && password && !uid) {
      return res.status(400).json({ error: "Cannot update a password without a Firebase Auth UID" });
    }
    const teacherRef = db.collection("teachers").doc(teacherId);
    const previousTeacher = await teacherRef.get();
    if (id && !previousTeacher.exists) return res.status(404).json({ error: "Teacher record not found" });
    const previousTeacherData = previousTeacher.exists ? previousTeacher.data() || {} : {};
    const previousSectionId = String(previousTeacherData.sectionId || "");
    const teacherAuth = getAuth(authResult.adminSdk);
    if (!id) {
      await setRoleClaims(authResult.adminSdk, uid, approved ? "teacher" : "pending", email.trim().toLowerCase(), name.trim(), password);
    } else if (uid) {
      await teacherAuth.getUser(uid);
      if (password) await teacherAuth.updateUser(uid, { password });
      await teacherAuth.setCustomUserClaims(uid, { admin: false, teacher: approved === true, student: false });
    }
    const teacher = {
      ...(uid ? { uid } : {}),
      name: name.trim(),
      email: email.trim().toLowerCase(),
      strand,
      sectionId,
      sections: sectionId ? [sectionId] : [],
      approved: !!approved,
      updatedAt: new Date()
    };
    await teacherRef.set(teacher, { merge: true });
    if (uid) await db.collection("users").doc(uid).set({ id: uid, ...teacher, role: approved ? "teacher" : "pending" }, { merge: true });
    const oldTeacherIds = new Set([teacherId, uid, previousTeacherData.uid].filter(Boolean).map(String));
    const staleSectionIds = new Set([
      previousSectionId,
      ...(Array.isArray(previousTeacherData.sections) ? previousTeacherData.sections : []),
    ].filter((id) => id && id !== sectionId).map(String));
    const linkedSectionSnapshots = await Promise.all([...oldTeacherIds].map((oldTeacherId) =>
      db.collection("sections").where("teacherId", "==", oldTeacherId).get()
    ));
    linkedSectionSnapshots.forEach((snapshot) => snapshot.docs.forEach((section) => {
      if (section.id !== sectionId) staleSectionIds.add(section.id);
    }));
    const previousTeacherName = String(previousTeacherData.name || "").trim();
    await Promise.all([...staleSectionIds].map(async (staleSectionId) => {
      const staleSectionRef = db.collection("sections").doc(staleSectionId);
      const staleSectionSnapshot = await staleSectionRef.get();
      if (!staleSectionSnapshot.exists) return;
      const staleSection = staleSectionSnapshot.data() || {};
      if (staleSection.teacherId && !oldTeacherIds.has(String(staleSection.teacherId))) return;
      const updates = { teacherId: "", updatedAt: new Date() };
      for (const field of ["adviser", "adviserName", "teacherName", "teacher"]) {
        if (previousTeacherName && String(staleSection[field] || "").trim() === previousTeacherName) updates[field] = "";
      }
      await staleSectionRef.set(updates, { merge: true });
    }));
    if (sectionId) {
      await db.collection("sections").doc(sectionId).set({ teacherId: uid || teacherId, updatedAt: new Date() }, { merge: true });
    }
    return res.json({ success: true, teacher: { id: teacherId, ...teacher } });
  } catch (error) {
    console.error("Admin teachers write error:", error);
    return res.status(500).json({ error: "Failed to save teacher" });
  }
});

app.get("/admin/teachers", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });

  try {
    const snapshot = await getFirestore(authResult.adminSdk).collection("teachers").get();
    return res.json({ success: true, teachers: snapshot.docs.map(teacher => ({ id: teacher.id, ...teacher.data() })) });
  } catch (error) {
    console.error("Admin teachers read error:", error);
    return res.status(500).json({ error: "Failed to load teachers" });
  }
});

app.delete("/admin/teachers/:uid", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });

  try {
    const db = getFirestore(authResult.adminSdk);
    const teacherRef = db.collection("teachers").doc(req.params.uid);
    const teacherSnapshot = await teacherRef.get();
    const teacher = teacherSnapshot.exists ? teacherSnapshot.data() || {} : {};
    const authUid = String(teacher.uid || req.params.uid);
    const assignedSectionIds = new Set();
    const savedSectionId = String(teacher.sectionId || "").trim();
    if (savedSectionId) assignedSectionIds.add(savedSectionId);
    (Array.isArray(teacher.sections) ? teacher.sections : []).forEach(sectionId => {
      if (sectionId) assignedSectionIds.add(String(sectionId));
    });
    const linkedSectionsByTeacherId = await Promise.all([...new Set([req.params.uid, authUid])].map(teacherId =>
      db.collection("sections").where("teacherId", "==", teacherId).get()
    ));
    linkedSectionsByTeacherId.forEach(snapshot => snapshot.docs.forEach(section => assignedSectionIds.add(section.id)));
    const assignedSections = await Promise.all([...assignedSectionIds].map(async sectionId => {
      const section = await db.collection("sections").doc(sectionId).get();
      return section.exists ? String(section.data()?.name || sectionId) : "";
    }));
    const blockingSections = assignedSections.filter(Boolean);
    if (blockingSections.length) {
      return res.status(409).json({ error: `Cannot delete: teacher is still assigned to ${blockingSections.join(", ")}.` });
    }
    await db.collection("teachers").doc(req.params.uid).delete();
    await db.collection("users").doc(authUid).delete();
    try { await getAuth(authResult.adminSdk).deleteUser(authUid); } catch (error) {
      if (error.code !== "auth/user-not-found") throw error;
    }
    return res.json({ success: true, uid: req.params.uid });
  } catch (error) {
    console.error("Admin teacher delete error:", error);
    return res.status(500).json({ error: "Failed to delete teacher" });
  }
});

app.post("/admin/create-user-profile", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) {
    return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });
  }

  const { uid, name, email, role = "student", strand = "", approved = true } = req.body || {};
  if (!uid || !email || !name) {
    return res.status(400).json({ error: "Missing required fields: uid, name, email" });
  }

  const profile = {
    id: uid,
    uid,
    name: name.trim(),
    email: email.trim().toLowerCase(),
    role,
    strand: strand || "",
    approved: !!approved,
    adminProvisioned: role === "admin",
    createdAt: new Date()
  };

  try {
    await setRoleClaims(authResult.adminSdk, uid, role, profile.email, profile.name);
    const db = getFirestore(authResult.adminSdk);
    await db.collection("users").doc(uid).set(profile, { merge: true });
    if (role === "teacher") {
      await db.collection("teachers").doc(uid).set({ uid, name: profile.name, email: profile.email, strand: profile.strand, approved: profile.approved, createdAt: new Date() }, { merge: true });
    }
    return res.json({ success: true, profile });
  } catch (error) {
    console.error("Admin create-user-profile error:", error);
    return res.status(500).json({ error: "Failed to create user profile" });
  }
});

app.post("/qr/generate", requireStaffAuth, async (req, res) => {
  const { studentId, studentCode, sectionId } = req.body || {};
  if (!isValidStudentId(studentId)) return res.status(400).json({ error: "Invalid studentId." });
  if (typeof studentCode !== "string" || !studentCode.trim() || studentCode.length > 32) return res.status(400).json({ error: "Invalid studentCode." });
  if (typeof sectionId !== "string" || !sectionId.trim() || sectionId.length > 128 || sectionId.includes("/")) return res.status(400).json({ error: "Invalid sectionId." });
  if (!requireTeacherSection(req, res, sectionId)) return;
  if (!getQrSigningSecret()) return res.status(503).json({ error: "QR signing is not configured on the server." });

  try {
    const db = getFirestore(req.adminSdk);
    const studentSnapshot = await db.collection("students").doc(studentId).get();
    if (!studentSnapshot.exists) return res.status(404).json({ error: "Student record not found." });
    const student = studentSnapshot.data() || {};
    const studentSection = student.sectionId || student.section || "";
    if (!studentSection) return res.status(400).json({ error: "Student record has no section assigned." });
    if (studentSection !== sectionId) return res.status(403).json({ error: "Student does not belong to the requested section." });
    const storedCode = student.studentCode || student.code || "";
    if (storedCode && storedCode !== studentCode) return res.status(400).json({ error: "studentCode does not match the student record." });

    const qrUuid = crypto.randomUUID();
    const expiresAt = Math.floor((Date.now() + qrCredentialLifetimeMs) / 1000);
    const qrContent = createQrCredential(qrUuid, expiresAt);
    const qrData = { uuid: qrUuid, studentId, studentCode: storedCode || studentCode, sectionId, generatedAt: new Date(), expiresAt: new Date(expiresAt * 1000), active: true, issuedTo: req.auth.uid };
    await db.collection("qr_codes").doc(qrUuid).set(qrData);
    await writeAuditLog(db, { action: "qr.generated", actorUid: req.auth.uid, targetType: "qr_code", targetId: qrUuid, details: { studentId, sectionId: sectionId || "" } });
    return res.json({ success: true, qrUuid, qrContent, expiresAt });
  } catch (error) {
    console.error("QR generation error:", error);
    return res.status(500).json({ error: "Failed to generate QR code" });
  }
});

app.post("/qr/:qrUuid/revoke", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });
  try {
    const qrRef = getFirestore(authResult.adminSdk).collection("qr_codes").doc(req.params.qrUuid);
    const snapshot = await qrRef.get();
    if (!snapshot.exists) return res.status(404).json({ error: "QR code not found" });
    await qrRef.set({ active: false, revokedAt: new Date(), revokedBy: authResult.token.uid }, { merge: true });
    await writeAuditLog(getFirestore(authResult.adminSdk), { action: "qr.revoked", actorUid: authResult.token.uid, targetType: "qr_code", targetId: req.params.qrUuid });
    return res.json({ success: true });
  } catch (error) {
    console.error("QR revocation error:", error);
    return res.status(500).json({ error: "Failed to revoke QR code" });
  }
});

app.get("/qr/:qrUuid", requireStaffAuth, async (req, res) => {
  try {
    const db = getFirestore(req.adminSdk);
    const snapshot = await db.collection("qr_codes").doc(req.params.qrUuid).get();
    if (!snapshot.exists) return res.status(404).json({ error: "QR code not found" });
    const qrData = snapshot.data() || {};
    if (!req.isAdmin) {
      if (!isValidStudentId(qrData.studentId)) return res.status(404).json({ error: "Student record not found" });
      const studentSnapshot = await db.collection("students").doc(qrData.studentId).get();
      if (!studentSnapshot.exists) return res.status(404).json({ error: "Student record not found" });
      const student = studentSnapshot.data() || {};
      if (!requireTeacherSection(req, res, student.sectionId || student.section)) return;
    }
    return res.json({ success: true, qrData: { id: snapshot.id, ...qrData } });
  } catch (error) {
    console.error("QR lookup error:", error);
    return res.status(500).json({ error: "Failed to load QR code" });
  }
});

app.post("/parent-contacts", requireStaffAuth, async (req, res) => {
  const { studentId, parentName, parentPhone } = req.body || {};
  if (!isValidStudentId(studentId)) return res.status(400).json({ error: "Invalid studentId." });
  if (typeof parentPhone !== "string" || !parentPhone.trim()) return res.status(400).json({ error: "Missing required field: parentPhone" });
  if (parentName !== undefined && typeof parentName !== "string") return res.status(400).json({ error: "Invalid parentName." });
  const normalizedPhone = normalizePhoneNumber(parentPhone);
  if (!isE164PhoneNumber(normalizedPhone)) return res.status(400).json({ error: "Phone number must use international format, for example +639171234567" });

  try {
    const db = getFirestore(req.adminSdk);
    const studentSnapshot = await db.collection("students").doc(studentId).get();
    if (!studentSnapshot.exists) return res.status(404).json({ error: "Student record not found." });
    const contactId = `${studentId}_parent`;
    const contact = { studentId, parentName: String(parentName || "Guardian").trim().slice(0, 120), parentPhone: normalizedPhone, notifyOnAttendance: true, createdAt: new Date(), updatedAt: new Date() };
    await db.collection("parentcontacts").doc(contactId).set(contact, { merge: true });
    return res.json({ success: true, contactId, contact });
  } catch (error) {
    console.error("Parent contact save error:", error);
    return res.status(500).json({ error: "Failed to save parent contact" });
  }
});

app.get("/parent-contacts", requireStaffAuth, async (req, res) => {
  try {
    const snapshot = await getFirestore(req.adminSdk).collection("parentcontacts").get();
    const contacts = snapshot.docs.map(record => ({ id: record.id, ...record.data() }));
    return res.json({ success: true, contacts });
  } catch (error) {
    console.error("Parent contacts list error:", error);
    return res.status(500).json({ error: "Failed to load parent contacts" });
  }
});

app.get("/parent-contacts/:studentId", requireStaffAuth, async (req, res) => {
  if (!isValidStudentId(req.params.studentId)) return res.status(400).json({ error: "Invalid studentId." });
  try {
    const snapshot = await getFirestore(req.adminSdk).collection("parentcontacts").doc(`${req.params.studentId}_parent`).get();
    if (!snapshot.exists) return res.status(404).json({ error: "Parent contact not found" });
    return res.json({ success: true, contact: { id: snapshot.id, ...snapshot.data() } });
  } catch (error) {
    console.error("Parent contact lookup error:", error);
    return res.status(500).json({ error: "Failed to load parent contact" });
  }
});

app.delete("/parent-contacts/:contactId", requireStaffAuth, async (req, res) => {
  try {
    await getFirestore(req.adminSdk).collection("parentcontacts").doc(req.params.contactId).delete();
    return res.json({ success: true, contactId: req.params.contactId });
  } catch (error) {
    console.error("Parent contact delete error:", error);
    return res.status(500).json({ error: "Failed to delete parent contact" });
  }
});

app.get("/attendance/:studentId", requireStaffAuth, async (req, res) => {
  if (!isValidStudentId(req.params.studentId)) return res.status(400).json({ error: "Invalid studentId." });
  try {
    const studentSnapshot = await getFirestore(req.adminSdk).collection("students").doc(req.params.studentId).get();
    if (!studentSnapshot.exists) return res.status(404).json({ error: "Student record not found" });
    const student = studentSnapshot.data() || {};
    if (!requireTeacherSection(req, res, student.sectionId || student.section)) return;
    const snapshot = await getFirestore(req.adminSdk).collection("attendance").where("studentId", "==", req.params.studentId).get();
    const attendance = snapshot.docs.map(record => ({ id: record.id, ...record.data() })).sort((left, right) => String(right.date).localeCompare(String(left.date)));
    return res.json({ success: true, attendance });
  } catch (error) {
    console.error("Student attendance lookup error:", error);
    return res.status(500).json({ error: "Failed to load attendance history" });
  }
});

app.get("/students", requireStaffAuth, async (req, res) => {
  try {
    const snapshot = await getFirestore(req.adminSdk).collection("students").get();
    const students = snapshot.docs.map(record => ({ id: record.id, ...record.data() })).filter(student => teacherCanAccessSection(req, student.sectionId || student.section));
    return res.json({ success: true, students });
  } catch (error) {
    console.error("Students list error:", error);
    return res.status(500).json({ error: "Failed to load students" });
  }
});

app.delete("/admin/students/:studentId", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });

  const { studentId } = req.params;
  if (!isValidStudentId(studentId)) return res.status(400).json({ error: "Invalid studentId." });

  try {
    const db = getFirestore(authResult.adminSdk);
    const studentRef = db.collection("students").doc(studentId);
    const studentSnapshot = await studentRef.get();
    if (!studentSnapshot.exists) return res.status(404).json({ error: "Student record not found." });

    const student = studentSnapshot.data() || {};
    const [parentSnapshot, qrSnapshot] = await Promise.all([
      db.collection("parentcontacts").where("studentId", "==", studentId).get(),
      db.collection("qr_codes").where("studentId", "==", studentId).get(),
    ]);
    const activeQrCodes = qrSnapshot.docs.filter(record => record.data()?.active !== false);

    for (let index = 0; index < activeQrCodes.length; index += 450) {
      const batch = db.batch();
      activeQrCodes.slice(index, index + 450).forEach(record => {
        batch.set(record.ref, { active: false, revokedAt: new Date(), revokedBy: authResult.token.uid }, { merge: true });
      });
      await batch.commit();
    }

    const deleteBatch = db.batch();
    deleteBatch.delete(studentRef);
    parentSnapshot.docs.forEach(record => deleteBatch.delete(record.ref));
    await deleteBatch.commit();

    let photoCleanup = "not-needed";
    if (cloudinaryConfigured && /^https:\/\/res\.cloudinary\.com\//i.test(String(student.photoUrl || ""))) {
      try {
        const result = await cloudinary.uploader.destroy(`attendance-system/students/${studentId}`, {
          invalidate: true,
          resource_type: "image",
        });
        photoCleanup = result.result || "unknown";
      } catch (photoError) {
        photoCleanup = "failed";
        console.error("Student photo cleanup error:", photoError.message);
      }
    }

    await writeAuditLog(db, {
      action: "student.deleted",
      actorUid: authResult.token.uid,
      targetType: "student",
      targetId: studentId,
      details: {
        name: String(student.name || "").slice(0, 120),
        parentContactsDeleted: parentSnapshot.size,
        qrCredentialsRevoked: activeQrCodes.length,
        photoCleanup,
      },
    });

    return res.json({
      success: true,
      studentId,
      parentContactsDeleted: parentSnapshot.size,
      qrCredentialsRevoked: activeQrCodes.length,
      photoCleanup,
    });
  } catch (error) {
    console.error("Admin student delete error:", error);
    return res.status(500).json({ error: "Failed to delete student" });
  }
});

app.get("/attendance", requireStaffAuth, async (req, res) => {
  try {
    const snapshot = await getFirestore(req.adminSdk).collection("attendance").get();
    const attendance = snapshot.docs.map(record => ({ id: record.id, ...record.data() })).filter(entry => teacherCanAccessSection(req, entry.sectionId));
    return res.json({ success: true, attendance });
  } catch (error) {
    console.error("Attendance list error:", error);
    return res.status(500).json({ error: "Failed to load attendance records" });
  }
});

async function finalizeAttendanceForDate(db, date, actorUid = "system") {
  const studentSnapshot = await db.collection("students").get();
  const attendanceSnapshot = await db.collection("attendance").where("date", "==", date).get();
  const templates = await loadSmsTemplates(db);
  const existingAttendance = new Map(attendanceSnapshot.docs.map(record => [record.data()?.studentId, record.data()]));
  const results = { date, created: 0, skipped: 0, sent: 0, simulated: 0, failed: 0, noContact: 0 };

  for (const studentRecord of studentSnapshot.docs) {
    const student = studentRecord.data() || {};
    const existingRecord = existingAttendance.get(studentRecord.id);
    const existingScans = getAttendanceScans(existingRecord);
    if (student.active === false || existingScans["AM-1"]) {
      results.skipped += 1;
      continue;
    }

    const attendanceId = createAttendanceId(studentRecord.id, student.studentCode || student.code, date);
    const parentSnapshot = await db.collection("parentcontacts").doc(`${studentRecord.id}_parent`).get();
    const parent = parentSnapshot.exists ? parentSnapshot.data() || {} : {};
    const recipientPhone = normalizePhoneNumber(parent.parentPhone || student.parentPhone || student.phone || "");
    const name = student.name || student.studentCode || student.code || studentRecord.id;
    const sectionId = student.sectionId || student.section || "";
    const message = renderSmsTemplate(templates.absent, {
      studentName: name,
      section: student.sectionName || sectionId,
      period: "AM-1",
      date,
      status: "absent"
    });
    let smsStatus = recipientPhone ? "pending" : "skipped";
    let smsError = recipientPhone ? "" : "No linked parent or guardian phone number";
    let smsModeForLog = smsMode;
    let smsReason = recipientPhone ? "" : smsError;
    const scans = { ...existingScans, "AM-1": { time: "", status: "absent", smsStatus } };

    await db.collection("attendance").doc(attendanceId).set({
      id: attendanceId,
      studentId: studentRecord.id,
      studentCode: student.studentCode || student.code || studentRecord.id,
      sectionId,
      teacherId: student.teacherId || student.teacher || "",
      ...(student.qrUuid ? { qrId: student.qrUuid } : {}),
      date,
      time: "",
      status: "absent",
      arrivalStatus: "absent",
      period: "AM-1",
      scanCount: attendancePeriods.filter(period => scans[period]).length,
      scans,
      smsStatus,
      updatedAt: new Date(),
      ...(!existingRecord ? { createdAt: new Date() } : {})
    }, { merge: true });
    results.created += 1;

    if (!recipientPhone) {
      results.noContact += 1;
    } else if (!isE164PhoneNumber(recipientPhone)) {
      smsStatus = "failed";
      smsError = "Phone number must use international format, for example +639171234567";
      smsReason = smsError;
      results.failed += 1;
    } else {
      const studentId = studentRecord.id;
      const guard = await checkSmsAllowed(db, { studentId });
      const delivery = await sendViaProvider({
        db,
        studentId,
        smsGuard: guard,
        to: recipientPhone,
        message,
        settings: {
          db,
          studentId,
          semaphoreConfigured,
          semaphoreApiKey,
          semaphoreSenderName,
        }
      });
      smsStatus = delivery.status === "unconfigured" ? "failed" : delivery.status;
      smsError = delivery.error || "";
      smsModeForLog = delivery.mode || guard.mode;
      smsReason = delivery.reason || smsError;
      if (smsStatus === "sent") {
        results.sent += 1;
      } else if (smsStatus === "simulated") {
        results.simulated += 1;
      } else if (smsStatus === "failed") {
        results.failed += 1;
        console.error("Automatic absent SMS error:", smsError);
      } else {
        results.skipped += 1;
      }
    }

    await db.collection("attendance").doc(attendanceId).set({ scans: { "AM-1": { smsStatus } }, smsStatus }, { merge: true });
    await db.collection("sms_logs").add({ actorUid, studentId: studentRecord.id, attendanceId, period: "AM-1", phone: recipientPhone, message, status: smsStatus, error: smsError, mode: smsModeForLog, reason: smsReason, createdAt: new Date() });
  }

  return results;
}

app.get("/admin/settings/sms-templates", requireStaffAuth, async (req, res) => {
  try {
    const templates = await loadSmsTemplates(getFirestore(req.adminSdk));
    return res.json({ success: true, templates });
  } catch (error) {
    console.error("SMS template load error:", error);
    return res.status(500).json({ success: false, error: "Unable to load SMS templates" });
  }
});

app.post("/admin/settings/sms-templates", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ success: false, error: authResult.error });
  const { present, late, absent } = req.body || {};
  const templateValues = { present, late, absent };
  const invalidTemplate = Object.values(templateValues).some(value =>
    typeof value !== "string" || !value.trim() || value.length > 320
  );
  if (invalidTemplate) {
    return res.status(400).json({ success: false, error: "Each SMS template must be a non-empty string of at most 320 characters." });
  }

  try {
    const db = getFirestore(authResult.adminSdk);
    const templates = {
      present: present.trim(),
      late: late.trim(),
      absent: absent.trim()
    };
    await db.collection("settings").doc("sms_templates").set({
      ...templates,
      updatedAt: new Date(),
      updatedBy: authResult.token.uid
    }, { merge: true });
    await writeAuditLog(db, {
      action: "settings.sms_templates_updated",
      actorUid: authResult.token.uid,
      targetType: "settings",
      targetId: "sms_templates",
      details: templates
    });
    return res.json({ success: true });
  } catch (error) {
    console.error("SMS template save error:", error);
    return res.status(500).json({ success: false, error: "Unable to save SMS templates" });
  }
});

app.post("/admin/settings/attendance", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });
  const cutoff = String(req.body?.cutoff || "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(cutoff)) return res.status(400).json({ error: "Cutoff must use HH:MM format." });
  try {
    const db = getFirestore(authResult.adminSdk);
    await db.collection("settings").doc("attendance").set({ cutoff, updatedAt: new Date(), updatedBy: authResult.token.uid }, { merge: true });
    await writeAuditLog(db, { action: "settings.attendance_cutoff_updated", actorUid: authResult.token.uid, targetType: "settings", targetId: "attendance", details: { cutoff } });
    return res.json({ success: true, cutoff });
  } catch (error) {
    console.error("Attendance settings write error:", error);
    return res.status(500).json({ error: "Failed to save attendance settings." });
  }
});

app.get("/admin/settings/sms-runtime", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ success: false, error: authResult.error });
  try {
    const loadedRuntime = await loadSmsRuntimeConfig(getFirestore(authResult.adminSdk));
    const effectiveMode = loadedRuntime.mode === "inherit" ? smsMode : loadedRuntime.mode;
    const runtime = {
      mode: loadedRuntime.mode,
      disabled: loadedRuntime.disabled,
      dailyCapPerStudent: loadedRuntime.dailyCapPerStudent,
      effectiveMode
    };
    return res.json({ success: true, runtime });
  } catch (error) {
    console.error("SMS runtime settings load error:", error);
    return res.status(500).json({ success: false, error: "Unable to load SMS runtime settings" });
  }
});

app.get("/admin/settings/sms-gateway", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ success: false, error: authResult.error });
  return res.json({ success: true, provider: smsProvider, configured: semaphoreConfigured });
});

app.post("/admin/settings/sms-runtime", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ success: false, error: authResult.error });
  const { mode, disabled, dailyCapPerStudent } = req.body || {};
  if (!["inherit", "simulated", "live"].includes(mode)) {
    return res.status(400).json({ success: false, error: "Mode must be inherit, simulated, or live." });
  }
  if (typeof disabled !== "boolean") {
    return res.status(400).json({ success: false, error: "Disabled must be a boolean." });
  }
  if (!Number.isInteger(dailyCapPerStudent) || dailyCapPerStudent < 0) {
    return res.status(400).json({ success: false, error: "Daily cap must be a non-negative integer." });
  }

  try {
    const db = getFirestore(authResult.adminSdk);
    const runtime = { mode, disabled, dailyCapPerStudent };
    await db.collection("settings").doc("sms_runtime").set({
      ...runtime,
      updatedAt: new Date(),
      updatedBy: authResult.token.uid
    }, { merge: true });
    await writeAuditLog(db, {
      action: "settings.sms_runtime_updated",
      actorUid: authResult.token.uid,
      targetType: "settings",
      targetId: "sms_runtime",
      details: runtime
    });
    return res.json({ success: true });
  } catch (error) {
    console.error("SMS runtime settings write error:", error);
    return res.status(500).json({ success: false, error: "Unable to save SMS runtime settings" });
  }
});

app.get("/admin/audit-logs", async (req, res) => {
  const authResult = await verifyAdminRequest(req);
  if (authResult.error) return res.status(getFirebaseErrorStatus(authResult.error)).json({ error: authResult.error });
  try {
    const snapshot = await getFirestore(authResult.adminSdk).collection("audit_logs").orderBy("createdAt", "desc").limit(200).get();
    return res.json({ success: true, logs: snapshot.docs.map(record => {
      const data = record.data();
      return { id: record.id, ...data, createdAt: data.createdAt?.toDate?.()?.toISOString?.() || data.createdAt || "" };
    }) });
  } catch (error) {
    console.error("Audit logs list error:", error);
    return res.status(500).json({ error: "Failed to load audit logs." });
  }
});

app.post("/attendance/finalize", requireStaffAuth, async (req, res) => {
  const requestedDate = String(req.body?.date || getAttendanceDateParts().date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) return res.status(400).json({ error: "Date must use YYYY-MM-DD format." });

  try {
    const db = getFirestore(req.adminSdk);
    const cutoff = await getAttendanceCutoff(db);
    const currentParts = getAttendanceDateParts();
    if (requestedDate === currentParts.date && !isAttendanceCutoffReached(currentParts.time, cutoff) && req.body?.force !== true) {
      return res.status(409).json({ error: `Attendance cannot be finalized before the ${cutoff} cutoff.` });
    }
    const result = await finalizeAttendanceForDate(db, requestedDate, req.auth.uid);
    await writeAuditLog(db, { action: "attendance.absences_finalized", actorUid: req.auth.uid, targetType: "attendance_date", targetId: requestedDate, details: result });
    return res.json({ success: true, ...result });
  } catch (error) {
    console.error("Attendance finalization error:", error);
    return res.status(500).json({ error: "Unable to finalize absent attendance." });
  }
});

app.get("/attendance/section/:sectionId/today", requireStaffAuth, async (req, res) => {
  const { date: today } = getAttendanceDateParts();
  if (!requireTeacherSection(req, res, req.params.sectionId)) return;
  try {
    const snapshot = await getFirestore(req.adminSdk).collection("attendance").where("sectionId", "==", req.params.sectionId).where("date", "==", today).get();
    const attendance = snapshot.docs.map(record => ({ id: record.id, ...record.data() }));
    return res.json({ success: true, date: today, attendance, present: attendance.filter(item => item.status === "present").length, late: attendance.filter(item => item.status === "late").length, absent: attendance.filter(item => item.status === "absent").length });
  } catch (error) {
    console.error("Section attendance lookup error:", error);
    return res.status(500).json({ error: "Failed to load section attendance" });
  }
});

app.get("/attendance/stats/:studentId", requireStaffAuth, async (req, res) => {
  if (!isValidStudentId(req.params.studentId)) return res.status(400).json({ error: "Invalid studentId." });
  try {
    const db = getFirestore(req.adminSdk);
    const studentSnapshot = await db.collection("students").doc(req.params.studentId).get();
    if (!studentSnapshot.exists) return res.status(404).json({ error: "Student record not found" });
    const student = studentSnapshot.data() || {};
    if (!requireTeacherSection(req, res, student.sectionId || student.section)) return;
    const snapshot = await db.collection("attendance").where("studentId", "==", req.params.studentId).get();
    const attendance = snapshot.docs.map(record => record.data());
    const present = attendance.filter(item => item.status === "present").length;
    const late = attendance.filter(item => item.status === "late").length;
    const absent = attendance.filter(item => item.status === "absent").length;
    const total = attendance.length;
    return res.json({ success: true, total, present, late, absent, percentage: total ? Math.round(((present + late) / total) * 100) : 0 });
  } catch (error) {
    console.error("Attendance stats error:", error);
    return res.status(500).json({ error: "Failed to load attendance statistics" });
  }
});

if (process.env.ATTENDANCE_AUTO_FINALIZE !== "false") {
  const absenceFinalizer = setInterval(async () => {
    const parts = getAttendanceDateParts();
    if (["Sat", "Sun"].includes(parts.weekday) || !isAttendanceCutoffReached(parts.time)) return;
    const adminSdk = initFirebaseAdmin();
    if (!adminSdk) return;
    try {
      const db = getFirestore(adminSdk);
      const cutoff = await getAttendanceCutoff(db);
      if (!isAttendanceCutoffReached(parts.time, cutoff)) return;
      await finalizeAttendanceForDate(db, parts.date);
    } catch (error) {
      console.error("Scheduled attendance finalization error:", error.message);
    }
  }, 5 * 60 * 1000);
  absenceFinalizer.unref?.();
}

const port = Number(process.env.PORT) || 5000;
app.listen(port, "0.0.0.0", () => console.log(`Server running on http://0.0.0.0:${port}`));
````

## server/scripts/clear-demo-attendance.js

**Program name:** clear-demo-attendance
**Description:** Removes demo-seeded attendance records from Firestore.
**Called by:** No direct in-workspace importer detected (entry point or standalone module).
**Tables used:** Firestore collections directly referenced: attendance.

```` javascript
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const admin = require("firebase-admin");
const { getApps, initializeApp, cert, applicationDefault } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const fs = require("fs");

function initFirebaseAdmin() {
  const existingApps = getApps();
  if (existingApps.length) return existingApps[0];

  try {
    const credentialPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || process.env.GOOGLE_APPLICATION_CREDENTIALS;
    const credential = credentialPath && fs.existsSync(credentialPath)
      ? cert(JSON.parse(fs.readFileSync(credentialPath, "utf8")))
      : applicationDefault();
    const projectId = process.env.FIREBASE_PROJECT_ID || "attendance-monitoring-73028";
    return initializeApp({ credential, projectId });
  } catch (error) {
    console.error("Firebase Admin initialization error:", error.message);
    return null;
  }
}

async function main() {
  const adminApp = initFirebaseAdmin();
  if (!adminApp) {
    console.error("Firebase Admin is not configured. Check FIREBASE_SERVICE_ACCOUNT_PATH or GOOGLE_APPLICATION_CREDENTIALS.");
    process.exit(1);
  }

  const db = getFirestore(adminApp);
  const confirmDelete = process.argv.includes("--confirm");

  console.log("Scanning for attendance records marked with seed: true...");
  const snapshot = await db.collection("attendance").where("seed", "==", true).get();
  const records = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

  console.log(`Found ${records.length} seed records.`);

  if (!confirmDelete) {
    console.log("Dry run only. Re-run with --confirm to delete the matching attendance records.");
    return;
  }

  console.log("Deleting seed records in batches...");
  let deleted = 0;

  for (const record of records) {
    try {
      await db.collection("attendance").doc(record.id).delete();
      deleted += 1;
      console.log(`Deleted ${record.id}`);
    } catch (error) {
      console.error(`Failed to delete ${record.id}:`, error && error.message ? error.message : error);
    }
  }

  console.log(`Cleanup complete. Deleted ${deleted} seed attendance records.`);
}

main().catch((error) => {
  console.error("Clear script failed:", error && error.message ? error.message : error);
  process.exit(1);
});
````

## server/scripts/seed-demo-attendance.js

**Program name:** seed-demo-attendance
**Description:** Adds marked demo attendance records to the Firestore attendance collection.
**Called by:** No direct in-workspace importer detected (entry point or standalone module).
**Tables used:** Firestore collections directly referenced: AM-2, attendance, students.

```` javascript
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const admin = require("firebase-admin");
const { getApps, initializeApp, cert, applicationDefault } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const fs = require("fs");

function initFirebaseAdmin() {
  const existingApps = getApps();
  if (existingApps.length) return existingApps[0];

  try {
    const credentialPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || process.env.GOOGLE_APPLICATION_CREDENTIALS;
    const credential = credentialPath && fs.existsSync(credentialPath)
      ? cert(JSON.parse(fs.readFileSync(credentialPath, "utf8")))
      : applicationDefault();
    const projectId = process.env.FIREBASE_PROJECT_ID || "attendance-monitoring-73028";
    return initializeApp({ credential, projectId });
  } catch (error) {
    console.error("Firebase Admin initialization error:", error.message);
    return null;
  }
}

function createAttendanceId(studentId, studentCode, date) {
  const recordCode = String(studentCode || studentId)
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toUpperCase();
  return `ATT-${String(date).replace(/-/g, "")}-${recordCode}`;
}

function formatDateInput(date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function getLastWeekdays(totalDays = 7) {
  const results = [new Date()];
  const today = new Date();
  const cursor = new Date(today);

  while (results.length < totalDays) {
    cursor.setDate(cursor.getDate() - 1);
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) {
      results.unshift(new Date(cursor));
    }
  }

  return results;
}

function buildSeedScan(period, forcedStatus = null) {
  const schedule = {
    "AM-1": { time: "07:15", status: "present" },
    "AM-2": { time: "11:20", status: "present" },
    "PM-1": { time: "13:15", status: "present" },
    "PM-2": { time: "16:10", status: "present" }
  };

  const periodConfig = schedule[period] || { time: "00:00", status: "present" };
  const finalStatus = forcedStatus || periodConfig.status;

  return {
    time: periodConfig.time,
    status: finalStatus,
    smsStatus: "simulated"
  };
}

async function main() {
  const adminApp = initFirebaseAdmin();
  if (!adminApp) {
    console.error("Firebase Admin is not configured. Check FIREBASE_SERVICE_ACCOUNT_PATH or GOOGLE_APPLICATION_CREDENTIALS.");
    process.exit(1);
  }

  const db = getFirestore(adminApp);
  const studentsSnapshot = await db.collection("students").get();

  if (studentsSnapshot.empty) {
    console.error("No students found in Firestore. Seed aborted to avoid creating new records.");
    process.exit(1);
  }

  const students = studentsSnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const days = getLastWeekdays(7);
  let createdCount = 0;

  console.log(`Found ${students.length} students. Generating seeded attendance for today and the previous ${days.length - 1} weekdays...`);

  for (const student of students) {
    const studentId = String(student.id || student.studentId || "");
    const studentCode = String(student.studentCode || student.code || "");
    const sectionId = student.sectionId || student.section || "";

    for (const day of days) {
      const date = formatDateInput(day);
      const attendanceId = createAttendanceId(studentId, studentCode, date);
      const attendanceRef = db.collection("attendance").doc(attendanceId);
      const existing = await attendanceRef.get();

      if (existing.exists) {
        continue;
      }

      const scans = {};
      const periods = ["AM-1", "AM-2", "PM-1", "PM-2"];

      for (const period of periods) {
        const chance = { "AM-1": 0.85, "AM-2": 0.7, "PM-1": 0.7, "PM-2": 0.7 }[period] || 0;

        if (Math.random() > chance) {
          continue;
        }

        let status = "present";
        if (period === "AM-1" && Math.random() > 0.75) {
          status = "late";
        }

        scans[period] = buildSeedScan(period, status);
      }

      if (Object.keys(scans).length === 0) {
        const status = Math.random() > 0.75 ? "late" : "present";
        scans["AM-1"] = buildSeedScan("AM-1", status);
      }

      const firstScanTime = Object.values(scans)[0]?.time || "07:15";
      const firstScanStatus = Object.values(scans)[0]?.status || "present";
      const record = {
        id: attendanceId,
        studentId,
        studentCode,
        sectionId,
        date,
        time: firstScanTime,
        status: firstScanStatus,
        scans,
        seed: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        scanCount: Object.keys(scans).length
      };

      await attendanceRef.set(record, { merge: true });
      createdCount += 1;
    }
  }

  console.log(`Seed complete. Created ${createdCount} attendance records with seed: true.`);
}

main().catch((error) => {
  console.error("Seed script failed:", error && error.message ? error.message : error);
  process.exit(1);
});
````

## src/App.jsx

**Program name:** App
**Description:** Defines the application providers, public routes, protected routes, and startup loader.
**Called by:** `src/main.jsx`
**Tables used:** None directly referenced.

```` jsx
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { AuthProvider } from './context/AuthContext';
import { DataProvider } from './context/DataContext';
import { ThemeProvider } from './context/ThemeContext';
import AuthGuard from './components/AuthGuard';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Students from './pages/Students';
import Teachers from './pages/Teachers';
import Sections from './pages/Sections';
import Scanner from './pages/Scanner';
import Attendance from './pages/Attendance';
import Reports from './pages/Reports';
import SmsLogs from './pages/SmsLogs';
import AuditLogs from './pages/AuditLogs';
import Settings from './pages/Settings';
import Parents from './pages/Parents';
import TeacherPortal from './pages/TeacherPortal';
import About from './pages/About';
import Home from './pages/Home';
import { useAuth } from './context/AuthContext';
import Loader from './components/Loader';

function AppShell() {
  const { isTeacher } = useAuth();
  return (
    <AuthGuard>
      <Layout>
        <Routes>
          <Route path="/dashboard" element={isTeacher ? <Navigate to="/teacher-portal" replace /> : <Dashboard />} />
          <Route path="/teacher-portal" element={<AuthGuard requireRole="teacher"><TeacherPortal /></AuthGuard>} />
          <Route path="/students" element={<AuthGuard requireRole="admin"><Students /></AuthGuard>} />
          <Route path="/teachers" element={<AuthGuard requireRole="admin"><Teachers /></AuthGuard>} />
          <Route path="/sections" element={<AuthGuard requireRole="admin"><Sections /></AuthGuard>} />
          <Route path="/parents" element={<AuthGuard requireRole="admin"><Parents /></AuthGuard>} />
          <Route path="/scanner" element={<AuthGuard requireRole="staff"><Scanner /></AuthGuard>} />
          <Route path="/attendance" element={<Attendance />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/sms-logs" element={<AuthGuard requireRole="admin"><SmsLogs /></AuthGuard>} />
          <Route path="/sms" element={<AuthGuard requireRole="admin"><SmsLogs /></AuthGuard>} />
          <Route path="/audit-logs" element={<AuthGuard requireRole="admin"><AuditLogs /></AuthGuard>} />
          <Route path="/settings" element={<AuthGuard requireRole="admin"><Settings /></AuthGuard>} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Layout>
    </AuthGuard>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <DataProvider>
          <AppContent />
        </DataProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

function AppContent() {
  const { loading } = useAuth();
  const [minTimePassed, setMinTimePassed] = useState(false);
  const [showLoader, setShowLoader] = useState(true);
  const [loaderExiting, setLoaderExiting] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setMinTimePassed(true), 3000);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (loading) {
      setShowLoader(true);
      setLoaderExiting(false);
      return undefined;
    }

    if (!minTimePassed) return undefined;

    setLoaderExiting(true);
    let fadeTimeout;
    fadeTimeout = window.setTimeout(() => setShowLoader(false), 360);
    return () => window.clearTimeout(fadeTimeout);
  }, [loading, minTimePassed]);

  return (
    <>
      {!loading && (
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/about" element={<About />} />
            <Route path="/login" element={<Login />} />
            <Route path="/*" element={<AppShell />} />
          </Routes>
        </BrowserRouter>
      )}
      {showLoader && <Loader exiting={loaderExiting} />}
    </>
  );
}
````

## src/components/AccountModal.jsx

**Program name:** AccountModal
**Description:** Provides the reusable account modal interface component and its interactions.
**Called by:** `src/components/Layout.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect, useState } from 'react';
import { Bell, KeyRound, LockKeyhole, Mail, Moon, ShieldAlert, Sun, Upload, UserRound } from 'lucide-react';
import Alert from './Alert';
import Button from './Button';
import FormField from './FormField';
import Modal from './Modal';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useTheme } from '../context/ThemeContext';

const ACCOUNT_TABS = [
  { id: 'profile', label: 'Profile', icon: UserRound },
  { id: 'security', label: 'Security', icon: LockKeyhole },
  { id: 'preferences', label: 'Preferences', icon: Sun },
];

function getInitials(name) {
  return String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || 'U';
}

export default function AccountModal({ onClose }) {
  const { user, changePassword, updateAccountProfile } = useAuth();
  const { uploadAccountPhoto } = useData();
  const { theme, setTheme } = useTheme();
  const [tab, setTab] = useState('profile');
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(user?.photoURL || '');
  const [photoError, setPhotoError] = useState('');
  const [preferredTheme, setPreferredTheme] = useState(theme);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview(user?.photoURL || '');
      return undefined;
    }
    const previewUrl = URL.createObjectURL(photoFile);
    setPhotoPreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [photoFile, user?.photoURL]);

  const save = async () => {
    setError('');
    setSuccess('');

    if (tab === 'profile' && !displayName.trim()) {
      setError('Enter a display name to continue.');
      return;
    }
    if (tab === 'security') {
      if (!currentPassword || !newPassword || !confirmPassword) {
        setError('Complete all password fields to continue.');
        return;
      }
      if (newPassword.length < 6) {
        setError('Your new password must be at least 6 characters.');
        return;
      }
      if (newPassword !== confirmPassword) {
        setError('The new passwords do not match.');
        return;
      }
    }

    setSaving(true);
    try {
      if (tab === 'profile') {
        const photoURL = photoFile ? await uploadAccountPhoto(photoFile) : user?.photoURL;
        await updateAccountProfile(displayName.trim(), photoURL);
        setPhotoFile(null);
        setSuccess(photoURL ? 'Your profile has been updated.' : 'Your display name has been updated.');
      } else if (tab === 'security') {
        await changePassword(currentPassword, newPassword);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setSuccess('Your password has been updated.');
      } else {
        const synced = await setTheme(preferredTheme);
        setSuccess(synced
          ? 'School-wide appearance has been updated.'
          : 'Appearance changed on this device, but Firebase could not sync it to other users.');
      }
    } catch (saveError) {
      const message = saveError?.message || 'Unable to save these account changes.';
      setError(message);
      window.dispatchEvent(new CustomEvent('school-app:notification', {
        detail: {
          type: 'error',
          title: 'Account changes not saved',
          message: 'We could not save your account changes. Please try again.',
          details: message,
        },
      }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Manage account"
      onClose={onClose}
      maxWidth="720px"
      className="account-settings-modal"
      portal
      footer={(
        <div className="account-settings-modal__footer">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>Close</Button>
          <Button variant="primary" size="sm" loading={saving} onClick={save}>Save Changes</Button>
        </div>
      )}
    >
      <div className="account-settings-modal__body">
        <nav className="account-settings-tabs" role="tablist" aria-label="Account settings">
          {ACCOUNT_TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              aria-controls={`account-panel-${id}`}
              className={`account-settings-tab${tab === id ? ' is-active' : ''}`}
              onClick={() => { setTab(id); setError(''); setSuccess(''); }}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <section className="account-settings-panel" id={`account-panel-${tab}`} role="tabpanel">
          {error && <Alert type="error">{error}</Alert>}
          {success && <Alert type="success">{success}</Alert>}

          {tab === 'profile' && (
            <div className="account-settings-section">
              <div className="account-settings-profile">
                <div className="account-settings-profile__avatar">
                  {photoPreview
                    ? <img src={photoPreview} alt="" />
                    : <span>{getInitials(displayName)}</span>}
                </div>
                <div>
                  <strong>{displayName || 'Your profile'}</strong>
                  <p>Profile details for your school account.</p>
                </div>
              </div>
              <div className="account-settings-photo-control">
                <div className="account-settings-photo-control__copy">
                  <strong>Profile photo</strong>
                  <small>JPG, PNG, or WebP · up to 7 MB</small>
                </div>
                <label className="account-settings-photo-picker">
                  <Upload size={14} aria-hidden="true" />
                  <span>{photoFile ? 'Choose another' : 'Choose photo'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    aria-label="Choose profile photo"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
                        setPhotoError('Choose a JPG, PNG, or WebP image.');
                        setPhotoFile(null);
                        return;
                      }
                      if (file.size > 7 * 1024 * 1024) {
                        setPhotoError('Choose an image smaller than 7 MB.');
                        setPhotoFile(null);
                        return;
                      }
                      setPhotoError('');
                      setPhotoFile(file);
                    }}
                  />
                </label>
              </div>
              {photoError && <Alert type="error">{photoError}</Alert>}
              <FormField label="Display name" id="account-display-name" hint="This name appears in the school system.">
                <input id="account-display-name" className="field-input" autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
              </FormField>
              <FormField label="Email address" id="account-email" hint="Email changes are managed by school IT.">
                <div className="account-settings-readonly"><Mail size={15} aria-hidden="true" /><input id="account-email" className="field-input" value={user?.email || ''} readOnly /></div>
              </FormField>
              <div className="account-settings-note"><UserRound size={15} aria-hidden="true" /><span>Verified phone changes require school verification.</span></div>
            </div>
          )}

          {tab === 'security' && (
            <div className="account-settings-section">
              <div className="account-settings-section__heading">
                <KeyRound size={18} aria-hidden="true" />
                <div><h3>Change password</h3><p>Confirm your current password before choosing a new one.</p></div>
              </div>
              <FormField label="Current password" id="account-current-password">
                <input id="account-current-password" className="field-input" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
              </FormField>
              <FormField label="New password" id="account-new-password" hint="Use at least 6 characters.">
                <input id="account-new-password" className="field-input" type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
              </FormField>
              <FormField label="Confirm new password" id="account-confirm-password">
                <input id="account-confirm-password" className="field-input" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
              </FormField>
              <div className="account-settings-note"><ShieldAlert size={15} aria-hidden="true" /><span>Two-factor authentication and active-session management are not configured for this school account.</span></div>
            </div>
          )}

          {tab === 'preferences' && (
            <div className="account-settings-section">
              <div className="account-settings-section__heading">
                {preferredTheme === 'dark' ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}
                <div><h3>Appearance</h3><p>Changes apply here immediately and sync school-wide when Firebase is available.</p></div>
              </div>
              <div className="theme-switch" role="group" aria-label="School-wide theme">
                <button type="button" className={`theme-switch__option${preferredTheme === 'light' ? ' is-active' : ''}`} onClick={() => { setPreferredTheme('light'); setTheme('light'); }} aria-pressed={preferredTheme === 'light'}>
                  <Sun size={15} aria-hidden="true" /><span>Light</span>
                </button>
                <button type="button" className={`theme-switch__option${preferredTheme === 'dark' ? ' is-active' : ''}`} onClick={() => { setPreferredTheme('dark'); setTheme('dark'); }} aria-pressed={preferredTheme === 'dark'}>
                  <Moon size={15} aria-hidden="true" /><span>Dark</span>
                </button>
              </div>
              <div className="account-settings-note"><Bell size={15} aria-hidden="true" /><span>Personal email, SMS, and in-app notification preferences are not configured yet.</span></div>
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}
````

## src/components/Alert.jsx

**Program name:** Alert
**Description:** Provides the reusable alert interface component and its interactions.
**Called by:** `src/components/AccountModal.jsx`, `src/pages/AuditLogs.jsx`, `src/pages/Login.jsx`, `src/pages/Parents.jsx`, `src/pages/Reports.jsx`, `src/pages/Scanner.jsx`, `src/pages/Sections.jsx`, `src/pages/Settings.jsx`, `src/pages/SmsLogs.jsx`, `src/pages/Students.jsx`, `src/pages/TeacherPortal.jsx`, `src/pages/Teachers.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect } from 'react';
import { AlertCircle, AlertTriangle, Info, CheckCircle, X } from 'lucide-react';

const ICONS = { error: AlertCircle, warn: AlertTriangle, info: Info, success: CheckCircle };

export default function Alert({ type = 'info', children, onClose, dismissAfter = 0, className = '' }) {
  const Icon = ICONS[type];

  useEffect(() => {
    if (!onClose || !dismissAfter) return undefined;
    const timer = window.setTimeout(onClose, dismissAfter);
    return () => window.clearTimeout(timer);
  }, [dismissAfter, onClose]);

  return (
    <div className={`alert alert-${type} ${className}`} role="alert">
      <Icon size={15} className="flex-shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">{children}</div>
      {onClose && (
        <button
          onClick={onClose}
          className="flex-shrink-0 ml-1 opacity-60 hover:opacity-100 transition-opacity"
          aria-label="Dismiss"
          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
````

## src/components/AuthGuard.jsx

**Program name:** AuthGuard
**Description:** Provides the reusable auth guard interface component and its interactions.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

/**
 * Wraps protected routes. Redirects to /login if no session.
 * Optionally enforces a role: 'admin' | 'teacher' | 'staff'
 */
export default function AuthGuard({ children, requireRole }) {
  const { user, role, isAdmin, isTeacher, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}>Checking secure session…</div>;
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (role === 'pending') {
    return (
      <div className="flex min-h-screen items-center justify-center p-4" style={{ background: 'var(--bg-page)' }}>
        <div role="status" className="card p-6 text-center" style={{ maxWidth: 420 }}>
          <h2 className="page-title mb-2">Teacher account pending approval</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '.875rem' }}>
            Your account is awaiting approval from the school administrator.
          </p>
        </div>
      </div>
    );
  }

  const roleDenied = requireRole === 'admin'
    ? !isAdmin
    : requireRole === 'teacher'
      ? !isTeacher
      : requireRole === 'staff'
        ? !isAdmin && !isTeacher
        : false;

  if (roleDenied) {
    return (
      <div className="flex items-center justify-center min-h-screen" style={{ background: 'var(--bg-page)' }}>
        <div className="card p-8 text-center" style={{ maxWidth: 380 }}>
          <div className="w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4"
            style={{ background: '#fee2e2' }}>
            <span style={{ fontSize: '1.5rem' }}>🔒</span>
          </div>
          <h2 className="page-title mb-2" style={{ fontSize: '1.1rem' }}>Access Denied</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '.875rem' }}>
            You do not have permission to view this page. Contact the school administrator.
          </p>
        </div>
      </div>
    );
  }

  return children;
}
````

## src/components/Button.jsx

**Program name:** Button
**Description:** Provides the reusable button interface component and its interactions.
**Called by:** `src/components/AccountModal.jsx`, `src/pages/Attendance.jsx`, `src/pages/Home.jsx`, `src/pages/Login.jsx`, `src/pages/Parents.jsx`, `src/pages/Reports.jsx`, `src/pages/Scanner.jsx`, `src/pages/Sections.jsx`, `src/pages/Settings.jsx`, `src/pages/SmsLogs.jsx`, `src/pages/Students.jsx`, `src/pages/TeacherPortal.jsx`, `src/pages/Teachers.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { forwardRef } from 'react';
import { LoaderCircle } from 'lucide-react';

/**
 * Unified Button with skew-fill hover animation.
 * variant: 'primary' | 'secondary' | 'outline' | 'destructive'
 * size:    'sm' | 'md' | 'lg'
 * solid:   boolean – use solid filled style (no animation, for critical actions)
 */
const Button = forwardRef(function Button(
  {
    children,
    variant = 'primary',
    size = 'md',
    solid = false,
    className = '',
    disabled = false,
    loading = false,
    type = 'button',
    onClick,
    ...rest
  },
  ref
) {
  const base = solid ? 'btn-solid' : 'btn';
  const variantAliases = {
    primary: 'primary',
    secondary: 'secondary',
    outline: 'outline',
    destructive: 'destructive',
    success: 'secondary',
    ghost: 'secondary',
    gold: 'outline',
    danger: 'destructive',
    dark: 'primary',
  };
  const variantClass = `btn-${variantAliases[variant] || 'primary'}`;
  const sizeClass = size !== 'md' ? `btn-${size}` : '';

  return (
    <button
      ref={ref}
      type={type}
      className={[base, variantClass, sizeClass, loading && 'btn-loading', className].filter(Boolean).join(' ')}
      disabled={disabled || loading}
      onClick={onClick}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && (
        <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
      )}
      {children}
    </button>
  );
});

export default Button;
````

## src/components/companion.css

**Program name:** companion
**Description:** Provides the reusable companion interface component and its interactions.
**Called by:** No direct in-workspace importer detected (entry point or standalone module).
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` css
.companion-entry {
  position: relative;
  display: inline-flex;
}

.companion-orb {
  position: relative;
  display: inline-grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
  transition: transform .18s ease;
}
.companion-orb:hover { transform: scale(1.08); }
.companion-orb:focus-visible { outline: 2px solid var(--gold-500, #d4af37); outline-offset: 2px; }
.companion-orb__core {
  position: relative;
  z-index: 2;
  display: inline-grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  border: 1px solid rgba(139, 124, 246, .7);
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #dbeafe, #6d5ce7 55%, #182354);
  color: #fff;
  box-shadow: 0 0 10px rgba(124, 92, 246, .55), inset 0 0 6px rgba(255, 255, 255, .35);
}
.companion-orb__pulse {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  pointer-events: none;
  animation: companion-pulse 2.4s ease-out infinite;
}
.companion-orb__pulse.is-online { box-shadow: 0 0 0 0 rgba(34, 197, 94, .55); }
.companion-orb__pulse.is-offline { box-shadow: 0 0 0 0 rgba(245, 158, 11, .55); }
@keyframes companion-pulse {
  0% { transform: scale(.85); opacity: .9; }
  70%, 100% { transform: scale(1.35); opacity: 0; }
}
.companion-orb--inline { cursor: default; }
.companion-orb--inline .companion-orb__core { width: 1.6rem; height: 1.6rem; }

.companion-panel {
  position: absolute;
  top: calc(100% + .5rem);
  right: 0;
  z-index: 80;
  width: min(340px, calc(100vw - 1.5rem));
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: .75rem;
  background: var(--bg-card, #fff);
  color: var(--text-main, #111);
  box-shadow: 0 18px 40px rgba(0, 0, 0, .28);
  animation: companion-in .16s ease-out;
}
@keyframes companion-in {
  from { opacity: 0; transform: translateY(-4px) scale(.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.companion-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: .75rem .9rem;
  border-bottom: 1px solid var(--border);
  background: var(--navy-50, #f4f6fb);
}
.companion-panel__title { display: flex; align-items: center; gap: .55rem; }
.companion-panel__title strong, .companion-panel__title small { display: block; }
.companion-panel__title strong { color: var(--text-main, #111); font-size: .82rem; }
.companion-panel__title small { color: var(--text-sub, #666); font-size: .68rem; }
.companion-close {
  display: grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  border: 1px solid var(--border);
  border-radius: .4rem;
  background: transparent;
  color: var(--text-sub, #666);
  cursor: pointer;
}
.companion-close:hover { background: var(--navy-50, #f4f6fb); color: var(--text-main, #111); }
.companion-panel__body { padding: .8rem; }
.companion-health-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .4rem; }
.companion-health-grid span {
  display: flex;
  align-items: center;
  gap: .3rem;
  min-width: 0;
  padding: .45rem .5rem;
  border: 1px solid var(--border);
  border-radius: .4rem;
  background: transparent;
  color: var(--text-sub, #666);
  font-size: .68rem;
}
.companion-health-grid b { color: var(--text-main, #111); }
.companion-reply {
  margin: .7rem 0 0;
  padding: .6rem .7rem;
  border-left: 2px solid var(--gold-500, #d4af37);
  border-radius: 0 .35rem .35rem 0;
  background: var(--navy-50, #f4f6fb);
  color: var(--text-sub, #444);
  font-size: .74rem;
  line-height: 1.45;
}
.companion-form { display: flex; gap: .4rem; margin-top: .7rem; }
.companion-form input {
  min-width: 0;
  flex: 1;
  padding: .5rem .6rem;
  border: 1px solid var(--border);
  border-radius: .4rem;
  background: var(--bg-card, #fff);
  color: var(--text-main, #111);
  font-size: .74rem;
}
.companion-form input::placeholder { color: var(--text-sub, #999); }
.companion-form button {
  padding: .5rem .75rem;
  border: 1px solid var(--navy-700, #1e2a5e);
  border-radius: .4rem;
  background: var(--navy-700, #1e2a5e);
  color: #fff;
  font-size: .72rem;
  font-weight: 700;
  cursor: pointer;
}
.companion-form button:hover { filter: brightness(1.08); }

html[data-theme='galaxy'] .companion-panel { background: #101735; border-color: #3951a5; color: #eef1ff; }
html[data-theme='galaxy'] .companion-panel__header { background: #1b2550; border-bottom-color: #35447b; }
html[data-theme='galaxy'] .companion-panel__title strong { color: #eef1ff; }
html[data-theme='galaxy'] .companion-panel__title small { color: #b7c2ef; }
html[data-theme='galaxy'] .companion-close { border-color: #35447b; color: #b7c2ef; }
html[data-theme='galaxy'] .companion-close:hover { background: #1a2250; color: #fff; }
html[data-theme='galaxy'] .companion-health-grid span { border-color: #35447b; color: #b7c2ef; }
html[data-theme='galaxy'] .companion-health-grid b { color: #eef1ff; }
html[data-theme='galaxy'] .companion-reply { background: #1a2250; color: #c7d0ff; border-left-color: #7c5cf6; }
html[data-theme='galaxy'] .companion-form input { background: #0d142e; border-color: #536cc2; color: #eef1ff; }
html[data-theme='galaxy'] .companion-form input::placeholder { color: #7d89c2; }

.account-menu-row {
  display: flex;
  align-items: center;
  gap: .5rem;
  padding: .35rem .5rem;
  border-bottom: 1px dashed var(--border);
  margin-bottom: .35rem;
}
@media (max-width: 640px) {
  .companion-panel { width: min(320px, calc(100vw - 1.5rem)); }
}
````

## src/components/EmptyState.jsx

**Program name:** EmptyState
**Description:** Provides the reusable empty state interface component and its interactions.
**Called by:** `src/pages/AuditLogs.jsx`, `src/pages/Dashboard.jsx`, `src/pages/Parents.jsx`, `src/pages/Reports.jsx`, `src/pages/Sections.jsx`, `src/pages/SmsLogs.jsx`, `src/pages/Students.jsx`, `src/pages/Teachers.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { Inbox } from 'lucide-react';

export default function EmptyState({ icon: Icon = Inbox, title, subtitle }) {
  return (
    <div className="empty-state">
      <Icon className="empty-state__icon" aria-hidden="true" />
      <div className="empty-state__title">{title}</div>
      {subtitle && <p className="empty-state__subtitle">{subtitle}</p>}
    </div>
  );
}

export function EmptyTableRow({ colSpan, ...props }) {
  return (
    <tr>
      <td className="empty-state-cell" colSpan={colSpan}>
        <EmptyState {...props} />
      </td>
    </tr>
  );
}
````

## src/components/FormField.jsx

**Program name:** FormField
**Description:** Provides the reusable form field interface component and its interactions.
**Called by:** `src/components/AccountModal.jsx`, `src/pages/Login.jsx`, `src/pages/Parents.jsx`, `src/pages/Sections.jsx`, `src/pages/Settings.jsx`, `src/pages/Students.jsx`, `src/pages/Teachers.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
/**
 * Accessible, validated form field wrapper.
 * Renders label → input/select/textarea → hint/error.
 */
export default function FormField({
  label,
  required = false,
  error = '',
  hint = '',
  id,
  children,
  className = '',
}) {
  return (
    <div className={className}>
      {label && (
        <label className="field-label" htmlFor={id}>
          {label}
        </label>
      )}
      {children}
      {error && <p className="field-error" role="alert" id={id ? `${id}-error` : undefined}>{error}</p>}
      {!error && hint && <p className="field-hint">{hint}</p>}
    </div>
  );
}
````

## src/components/GalaxyLoader.css

**Program name:** GalaxyLoader
**Description:** Provides the reusable galaxy loader interface component and its interactions.
**Called by:** `src/components/GalaxyLoader.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` css
.galaxy-loader {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: grid;
  place-items: center;
  align-content: center;
  gap: 18px;
  overflow: hidden;
  background: radial-gradient(circle at center, #202c67 0, #0b102d 38%, #050816 100%);
  color: #eef1ff;
}
.galaxy-loader::before,
.galaxy-loader::after {
  position: absolute;
  inset: -20%;
  content: '';
  pointer-events: none;
  background-image: radial-gradient(#fff 1px, transparent 1px), radial-gradient(#a5b4fc 1px, transparent 1px);
  background-position: 12px 20px, 72px 90px;
  background-size: 110px 110px, 170px 170px;
  opacity: .7;
  animation: galaxy-loader-drift 10s linear infinite;
}
.galaxy-loader::after { opacity: .35; transform: rotate(25deg) scale(1.2); animation-direction: reverse; }
.galaxy-loader__orbit { position: relative; width: 110px; height: 110px; border: 1px solid rgba(196,181,253,.55); border-radius: 50%; transform: rotate(-24deg) perspective(300px) rotateX(62deg); box-shadow: 0 0 32px rgba(124,92,246,.7); animation: galaxy-loader-spin 1.8s linear infinite; }
.galaxy-loader__orbit::before { position: absolute; inset: 16px; border: 1px solid rgba(125,211,252,.6); border-radius: 50%; content: ''; }
.galaxy-loader__orbit span { position: absolute; top: 50%; left: 50%; width: 7px; height: 7px; margin: -3.5px; border-radius: 50%; background: #fff; box-shadow: 0 0 12px 4px #a78bfa; transform: rotate(calc(var(--i, 1) * 120deg)) translateX(51px); }
.galaxy-loader__orbit span:nth-child(2) { --i: 2; background: #7dd3fc; }
.galaxy-loader__orbit span:nth-child(3) { --i: 3; background: #c4b5fd; }
.galaxy-loader__core { position: absolute; z-index: 1; display: grid; place-items: center; width: 62px; height: 62px; border: 1px solid rgba(255,255,255,.6); border-radius: 50%; background: rgba(16,23,53,.9); color: #fff; font-family: 'Work Sans', sans-serif; font-size: 1rem; font-weight: 800; letter-spacing: .12em; box-shadow: 0 0 22px rgba(125,211,252,.45); }
.galaxy-loader__title { position: relative; z-index: 1; font-family: 'Work Sans', sans-serif; font-size: .8rem; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; }
.galaxy-loader__track { position: relative; z-index: 1; width: 170px; height: 3px; overflow: hidden; border-radius: 999px; background: rgba(255,255,255,.2); }
.galaxy-loader__track span { display: block; width: 45%; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #7dd3fc, #c4b5fd); animation: galaxy-loader-progress 2s ease-out forwards; }
@keyframes galaxy-loader-spin { to { transform: rotate(336deg) perspective(300px) rotateX(62deg); } }
@keyframes galaxy-loader-progress { from { transform: translateX(-100%); } to { transform: translateX(230%); } }
@keyframes galaxy-loader-drift { to { background-position: 122px 150px, -10px 45px; } }
````

## src/components/GalaxyLoader.jsx

**Program name:** GalaxyLoader
**Description:** Provides the reusable galaxy loader interface component and its interactions.
**Called by:** No direct in-workspace importer detected (entry point or standalone module).
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect } from 'react';
import './GalaxyLoader.css';

export default function GalaxyLoader({ onComplete }) {
  useEffect(() => {
    const timer = window.setTimeout(onComplete, 2000);
    return () => window.clearTimeout(timer);
  }, [onComplete]);

  return (
    <div className="galaxy-loader" role="status" aria-live="polite" aria-label="Loading attendance system">
      <div className="galaxy-loader__orbit"><span /><span /><span /></div>
      <div className="galaxy-loader__core">LNHS</div>
      <div className="galaxy-loader__title">Loading attendance system</div>
      <div className="galaxy-loader__track"><span /></div>
    </div>
  );
}
````

## src/components/Layout.jsx

**Program name:** Layout
**Description:** Provides the reusable layout interface component and its interactions.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import schoolSeal from '../imports/LNHS LOGO.png';
import {
  LayoutDashboard, Users, GraduationCap, BookOpen,
  QrCode, ClipboardList, BarChart2, MessageSquare,
  AlertTriangle, ShieldCheck, Settings, LogOut, Menu, ChevronDown, ChevronRight, UsersRound, X,
  Info
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import AccountModal from './AccountModal';

const NAV_FULL = [
  { group: 'Overview', items: [
    { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  ]},
  { group: 'School Records', adminOnly: true, items: [
    { to: '/students', label: 'Students', icon: GraduationCap },
    { to: '/teachers', label: 'Teachers', icon: Users },
    { to: '/sections', label: 'Sections', icon: BookOpen },
    { to: '/parents', label: 'Parents', icon: UsersRound },
  ]},
  { group: 'Attendance', items: [
    { to: '/scanner', label: 'QR Scanner', icon: QrCode },
    { to: '/attendance', label: 'Records', icon: ClipboardList },
    { to: '/reports', label: 'Reports', icon: BarChart2 },
  ]},
  { group: 'Logs & Admin', adminOnly: true, items: [
    { to: '/sms-logs', label: 'SMS Logs', icon: MessageSquare },
    { to: '/audit-logs', label: 'Audit Logs', icon: ShieldCheck },
    { to: '/settings', label: 'Settings', icon: Settings },
  ]},
  { group: 'System', items: [
    { to: '/about', label: 'About', icon: Info },
  ]},
];

function AppToast({ notification, onDismiss }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(notification.id), 8000);
    return () => window.clearTimeout(timer);
  }, [notification.id, onDismiss]);

  return (
    <section className={`app-toast app-toast--${notification.type}`} role="alert" aria-live="assertive">
      <span className="app-toast__icon"><AlertTriangle size={17} aria-hidden="true" /></span>
      <div className="app-toast__body">
        <strong>{notification.title}</strong>
        <p>{notification.message}</p>
        {notification.details && (
          <details className="app-toast__details">
            <summary>Technical details</summary>
            <p>{notification.details}</p>
          </details>
        )}
      </div>
      <button type="button" className="app-toast__close" onClick={() => onDismiss(notification.id)} aria-label="Dismiss notification">
        <X size={15} aria-hidden="true" />
      </button>
    </section>
  );
}

export default function Layout({ children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
    const [notifications, setNotifications] = useState([]);
  const nextNotificationId = useRef(0);
  const { user, logout, isAdmin, isTeacher } = useAuth();
  const { error, staffDataError } = useData();
  const navigate = useNavigate();
  const location = useLocation();

  const nav = NAV_FULL.filter((section) => !section.adminOnly || isAdmin);
  const displayName = user?.displayName || user?.email?.split('@')[0] || 'Admin';
  const roleLabel = isAdmin ? 'School administrator' : isTeacher ? 'Teacher' : 'Staff';
  const avatarInitials = displayName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || 'U';
  const avatarUrl = user?.photoURL || user?.photoUrl || '';

  useEffect(() => {
    const handleNotification = (event) => {
      const notification = event.detail || {};
      setNotifications((current) => [...current, {
        id: ++nextNotificationId.current,
        type: notification.type === 'warning' ? 'warning' : 'error',
        title: notification.title || 'Action could not be completed',
        message: notification.message || 'Please try again.',
        details: notification.details || '',
      }].slice(-3));
    };
    window.addEventListener('school-app:notification', handleNotification);
    return () => window.removeEventListener('school-app:notification', handleNotification);
  }, []);

  useEffect(() => {
    if (!staffDataError) return;
    setNotifications((current) => [...current, {
      id: ++nextNotificationId.current,
      type: 'warning',
      title: 'Some school data could not refresh',
      message: 'You can continue, but some records may be out of date.',
      details: staffDataError,
    }].slice(-3));
  }, [staffDataError]);

  useEffect(() => {
    if (!error || error.includes('fetch') || error.includes('Failed to fetch')) return;
    setNotifications((current) => [...current, {
      id: ++nextNotificationId.current,
      type: 'warning',
      title: 'Live attendance data could not refresh',
      message: 'The displayed attendance records may be out of date.',
      details: error,
    }].slice(-3));
  }, [error]);

  useEffect(() => {
    setSidebarOpen(false);
    setUserMenuOpen(false);
  }, [location.pathname]);

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="app-shell">
    {accountModalOpen && <AccountModal onClose={() => setAccountModalOpen(false)} />}
      <div className="app-toast-stack" aria-label="System notifications">
        {notifications.map((notification) => (
          <AppToast
            key={notification.id}
            notification={notification}
            onDismiss={(id) => setNotifications((current) => current.filter((item) => item.id !== id))}
          />
        ))}
      </div>
      <aside className={`app-sidebar ${sidebarOpen ? 'is-open' : ''}`}>
        <div className="app-sidebar__brand">
          <div className="app-sidebar__logo">
            <img src={schoolSeal} alt="Looc National High School seal" />
          </div>
          <div className="app-sidebar__brand-copy">
            <strong>LNHS</strong>
            <span>Attendance System</span>
          </div>
        </div>

        <nav className="app-sidebar__nav" aria-label="Main navigation">
          {nav.map((section) => (
            <div key={section.group} className="app-sidebar__group">
              {section.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => `app-sidebar__link ${isActive ? 'active' : ''}`}
                  onClick={() => setSidebarOpen(false)}
                >
                  <item.icon size={15} />
                  <span>{item.to === '/dashboard' && isTeacher ? 'My Classes' : item.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="app-sidebar__footer">
          <div>School ID: 301765</div>
          <div>v2.0 · © LNHS 2026</div>
        </div>
      </aside>

      <div
        className={`app-sidebar-scrim ${sidebarOpen ? 'is-open' : ''}`}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />

      <div className="app-main">
        {/* Institutional strip */}
        <div className="app-gov-strip" role="presentation">
          <span>Republic of the Philippines</span>
          <span className="app-gov-strip__sep">·</span>
          <span>Department of Education</span>
          <span className="app-gov-strip__sep">·</span>
          <span>Official Use Only</span>
        </div>

        <header className="app-topbar app-header">
          <button
            type="button"
            className="app-topbar__menu"
            onClick={() => setSidebarOpen((isOpen) => !isOpen)}
            aria-label="Toggle navigation"
            aria-expanded={sidebarOpen}
          >
            {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
          </button>

          <div className="app-header__left">
            <img className="app-header__seal" src={schoolSeal} alt="" />
            <div className="app-header__school">
              <strong className="app-header__name">Looc National High School</strong>
              <span className="app-header__motto">Discipline Builds Tomorrow</span>
            </div>
          </div>

          <div className="app-topbar__right app-header__right">
            <div className="app-topbar__user app-header__user">
              <button
                onClick={() => setUserMenuOpen((isOpen) => !isOpen)}
                className="account-trigger app-header__user-trigger"
                aria-expanded={userMenuOpen}
                aria-haspopup="menu"
                aria-label={`Account menu for ${displayName}`}
                title="Account options"
                type="button"
              >
                <div className="account-trigger-avatar app-header__avatar">
                  {avatarUrl
                    ? <img className="account-trigger-avatar__image" src={avatarUrl} alt="" />
                    : <span>{avatarInitials}</span>}
                </div>
                <span className="account-trigger-copy app-header__user-info">
                  <strong className="app-header__user-name">{displayName}</strong>
                  <small className="app-header__user-role">{roleLabel}</small>
                </span>
                <ChevronDown size={13} className="account-trigger-chevron" />
              </button>

              {userMenuOpen && (
                <div className="account-menu app-header__dropdown" role="menu">
                  <div className="account-menu__header app-account-menu__header">
                    <div className="account-menu__profile">
                      <div className="account-menu__avatar">
                        {avatarUrl
                          ? <img src={avatarUrl} alt="" />
                          : <span>{avatarInitials}</span>}
                      </div>
                      <div className="account-menu__identity">
                        <span className="account-menu__greeting">Welcome back</span>
                        <div className="account-menu__name">{displayName}</div>
                      </div>
                    </div>
                    <div className="app-account-menu__details">
                      <div className="account-menu__email">{user?.email}</div>
                      <span className="badge badge-navy app-account-menu__role"><ShieldCheck size={13} aria-hidden="true" />{roleLabel}</span>
                    </div>
                  </div>
                  <div className="account-menu__links">
                    <button
                      type="button"
                      onClick={() => { setUserMenuOpen(false); setAccountModalOpen(true); }}
                      className="app-account-menu__action"
                      role="menuitem"
                    >
                      <span className="app-account-menu__action-icon"><Settings size={16} aria-hidden="true" /></span>
                      <span className="app-account-menu__action-copy">
                        <strong>Manage account</strong>
                        <small>School settings and preferences</small>
                      </span>
                      <ChevronRight className="app-account-menu__action-chevron" size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="app-account-menu__action app-account-menu__action--signout"
                      role="menuitem"
                    >
                      <span className="app-account-menu__action-icon"><LogOut size={16} aria-hidden="true" /></span>
                      <span className="app-account-menu__action-copy"><strong>Sign out</strong></span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className={`app-content${location.pathname === '/settings' ? ' app-content--settings' : ''}${location.pathname === '/students' ? ' app-content--students' : ''}`} onClick={() => setUserMenuOpen(false)}>
          {children}
        </main>
      </div>
    </div>
  );
}
````

## src/components/Loader.css

**Program name:** Loader
**Description:** Provides the reusable loader interface component and its interactions.
**Called by:** `src/components/Loader.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` css
.app-loader {
  position: fixed;
  inset: 0;
  z-index: 10000;
  overflow: hidden;
  background: #0a1628;
  opacity: 1;
  transition: opacity 320ms ease;
}

.app-loader--exiting {
  pointer-events: none;
  opacity: 0;
}

.app-loader__photo,
.app-loader__shade {
  position: absolute;
  inset: -12px;
  width: calc(100% + 24px);
  height: calc(100% + 24px);
}

.app-loader__photo {
  z-index: 0;
  object-fit: cover;
  object-position: center 48%;
  filter: grayscale(.5) brightness(.2) blur(4px);
  transform: scale(1.02);
}

.app-loader__shade {
  z-index: 1;
  background: linear-gradient(180deg, rgba(3, 7, 13, .45), rgba(10, 22, 40, .4) 44%, rgba(0, 0, 0, .72));
}

.app-loader__vignette {
  position: absolute;
  inset: 0;
  z-index: 2;
  box-shadow: inset 0 0 150px rgba(0, 0, 0, .9);
  pointer-events: none;
}

.app-loader__spotlight {
  position: absolute;
  top: 0;
  left: 50%;
  z-index: 2;
  width: 600px;
  height: 100%;
  transform: translateX(-50%);
  background: radial-gradient(ellipse at top, rgba(255, 255, 255, .15) 0%, transparent 70%);
  pointer-events: none;
}

.app-loader__seal {
  position: absolute;
  top: 15%;
  left: 50%;
  z-index: 3;
  width: clamp(92px, 12vw, 120px);
  height: clamp(92px, 12vw, 120px);
  object-fit: contain;
  filter: drop-shadow(0 0 20px rgba(201, 162, 39, .5));
  mix-blend-mode: screen;
  animation: app-loader-float 2s ease-in-out infinite;
}

.app-loader__road {
  position: absolute;
  right: 0;
  bottom: 17%;
  left: 0;
  z-index: 1;
  height: 5px;
  border-top: 1px solid rgba(255, 255, 255, .24);
  background: linear-gradient(180deg, rgba(10, 16, 22, .4), rgba(5, 9, 14, .82));
}

.app-loader__road span {
  position: absolute;
  top: 1px;
  left: 0;
  width: 100%;
  height: 1px;
  background: repeating-linear-gradient(90deg, transparent 0 38px, rgba(255, 255, 255, .28) 38px 64px, transparent 64px 96px);
}

.loader-student-gif {
  position: absolute;
  bottom: calc(17% - 10px);
  left: -20%;
  z-index: 4;
  width: 140px;
  height: 140px;
  display: block;
  object-fit: contain;
  filter: brightness(0) invert(1) drop-shadow(0 1px 2px rgba(0, 0, 0, .65));
  animation: walk-across 8.4s linear infinite;
}

.app-loader__caption {
  position: absolute;
  right: 16px;
  bottom: 5%;
  left: 16px;
  z-index: 4;
  text-align: center;
  animation: app-loader-caption-in 700ms ease 1.2s both;
  text-shadow: 0 1px 8px rgba(0, 0, 0, .8);
}

.app-loader__name {
  margin: 0;
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 1.8px;
}

.app-loader__status {
  margin: 6px 0 0;
  color: rgba(255, 255, 255, .72);
  font-size: 12px;
}

.app-loader__progress {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 5;
  height: 2px;
  overflow: hidden;
  background: rgba(255, 255, 255, .12);
}

.app-loader__progress span {
  display: block;
  width: 28%;
  height: 100%;
  background: #c9a227;
  box-shadow: 0 0 8px rgba(201, 162, 39, .5);
  animation: app-loader-progress 1.6s ease-in-out infinite;
}

@keyframes app-loader-float {
  0%, 100% { transform: translate(-50%, 0); }
  50% { transform: translate(-50%, -12px); }
}

@keyframes walk-across {
  0% {
    left: -20%;
    opacity: 0;
  }
  10% {
    opacity: 1;
  }
  80% {
    left: 100%;
    opacity: 1;
  }
  100% {
    left: 120%;
    opacity: 0;
  }
}

@keyframes app-loader-progress { from { transform: translateX(-110%); } to { transform: translateX(390%); } }

@keyframes app-loader-caption-in {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}

@media (max-width: 600px) {
  .app-loader__seal { top: 8%; width: 92px; height: 92px; }
  .loader-student-gif { width: 140px; }
  .app-loader__caption { bottom: 6%; }
  .app-loader__name { font-size: 11px; letter-spacing: 1.3px; }
}

````

## src/components/Loader.jsx

**Program name:** Loader
**Description:** Provides the reusable loader interface component and its interactions.
**Called by:** `src/App.jsx`, `src/pages/Login.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import './Loader.css';
import schoolPhoto from '../imports/lnhs-banner.png';
import teamSeal from '../imports/TEAM SEAL.png';
import walkingStudentAnimation from '../imports/walking-student.gif';

export default function Loader({ exiting = false }) {
  return (
    <div
      className={`app-loader${exiting ? ' app-loader--exiting' : ''}`}
      role="status"
      aria-live="polite"
      aria-label="Entering Looc National High School campus"
    >
      <img className="app-loader__photo" src={schoolPhoto} alt="" aria-hidden="true" />
      <div className="app-loader__shade" aria-hidden="true" />
      <div className="app-loader__vignette" aria-hidden="true" />
      <div className="app-loader__spotlight" aria-hidden="true" />

      <img className="app-loader__seal" src={teamSeal} alt="" aria-hidden="true" />

      <div className="app-loader__road" aria-hidden="true">
        <span />
      </div>

      <img
        className="loader-student-gif"
        src={walkingStudentAnimation}
        alt=""
        aria-hidden="true"
        decoding="async"
      />

      <div className="app-loader__caption">
        <p className="app-loader__name">LNHS ATTENDSYNC</p>
        <p className="app-loader__status">Preparing secure session...</p>
      </div>

      <div className="app-loader__progress" aria-hidden="true">
        <span />
      </div>
    </div>
  );
}
````

## src/components/Modal.jsx

**Program name:** Modal
**Description:** Provides the reusable modal interface component and its interactions.
**Called by:** `src/components/AccountModal.jsx`, `src/pages/Parents.jsx`, `src/pages/Scanner.jsx`, `src/pages/Sections.jsx`, `src/pages/Settings.jsx`, `src/pages/Students.jsx`, `src/pages/Teachers.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export default function Modal({ title, onClose, children, footer, maxWidth = '480px', className = '', portal = false }) {
  const dialogRef = useRef(null);

  // Trap focus and close on Escape
  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    const prev = document.activeElement;
    el.focus();

    const handleKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
      prev?.focus();
    };
  }, [onClose]);

  const content = (
    <div
      className={`modal-overlay animate-fade-in ${className ? `${className}-overlay` : ''}`}
      onClick={(e) => e.target === e.currentTarget && onClose?.()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div
        ref={dialogRef}
        className={`modal animate-fade-in ${className}`}
        style={{ maxWidth }}
        tabIndex={-1}
      >
        <div className="modal-header">
          <span className="modal-title" id="modal-title">{title}</span>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-gray-100 transition-colors"
            style={{ color: '#94a3b8', background: 'none', border: 'none', cursor: 'pointer' }}
            aria-label="Close dialog"
          >
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );

  return portal && typeof document !== 'undefined'
    ? createPortal(content, document.body)
    : content;
}
````

## src/components/PageCover.jsx

**Program name:** PageCover
**Description:** Provides the reusable page cover interface component and its interactions.
**Called by:** `src/pages/About.jsx`, `src/pages/Attendance.jsx`, `src/pages/AuditLogs.jsx`, `src/pages/Dashboard.jsx`, `src/pages/Parents.jsx`, `src/pages/Reports.jsx`, `src/pages/Sections.jsx`, `src/pages/Settings.jsx`, `src/pages/SmsLogs.jsx`, `src/pages/Students.jsx`, `src/pages/Teachers.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import bannerPhoto from '../imports/lnhs-banner.png';

export default function PageCover({ eyebrow, title, subtitle, actions }) {
  return (
    <header className="page-cover">
      <div className="page-cover__bg" style={{ backgroundImage: `url(${bannerPhoto})` }} aria-hidden="true" />
      <div className="page-cover__overlay" aria-hidden="true" />
      <div className="page-cover__accent page-cover__accent--top-right" aria-hidden="true" />
      <div className="page-cover__accent page-cover__accent--bottom-left" aria-hidden="true" />
      <div className="page-cover__content">
        <div className="page-cover__text">
          {eyebrow && <div className="page-cover__eyebrow">{eyebrow}</div>}
          <h1 className="page-cover__title">{title}</h1>
          {subtitle && <p className="page-cover__subtitle">{subtitle}</p>}
        </div>
        {actions && <div className="page-cover__actions">{actions}</div>}
      </div>
    </header>
  );
}
````

## src/components/Pagination.jsx

**Program name:** Pagination
**Description:** Provides the reusable pagination interface component and its interactions.
**Called by:** `src/pages/Attendance.jsx`, `src/pages/AuditLogs.jsx`, `src/pages/Parents.jsx`, `src/pages/SmsLogs.jsx`, `src/pages/Students.jsx`, `src/pages/Teachers.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
export default function Pagination({ totalItems, currentPage, pageSize, onPageChange, itemLabel = 'items' }) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(currentPage, 1), totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(safePage * pageSize, totalItems);
  const pages = Array.from({ length: totalPages }, (_, index) => index + 1);

  return (
    <nav className="pagination-bar" aria-label={`${itemLabel} pagination`}>
      <span className="pagination-info">Showing {start} to {end} of {totalItems} {itemLabel}</span>
      <div className="pagination-controls">
        <button className="pagination-btn" type="button" disabled={safePage <= 1} onClick={() => onPageChange(safePage - 1)} aria-label="Previous page">
          Prev
        </button>
        {pages.map((page) => (
          <button
            key={page}
            className="pagination-btn"
            type="button"
            aria-current={page === safePage ? 'page' : undefined}
            onClick={() => onPageChange(page)}
          >
            {page}
          </button>
        ))}
        <button className="pagination-btn" type="button" disabled={safePage >= totalPages} onClick={() => onPageChange(safePage + 1)} aria-label="Next page">
          Next
        </button>
      </div>
    </nav>
  );
}
````

## src/components/SortableHeader.jsx

**Program name:** SortableHeader
**Description:** Provides the reusable sortable header interface component and its interactions.
**Called by:** `src/pages/Attendance.jsx`, `src/pages/AuditLogs.jsx`, `src/pages/Parents.jsx`, `src/pages/SmsLogs.jsx`, `src/pages/Students.jsx`, `src/pages/Teachers.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';

export function sortRows(rows, sortColumn, sortDirection, getSortValue = (row, column) => row[column]) {
  if (!sortColumn) return [...rows];
  const direction = sortDirection === 'desc' ? -1 : 1;
  return [...rows].sort((left, right) => {
    const leftValue = getSortValue(left, sortColumn);
    const rightValue = getSortValue(right, sortColumn);
    if (leftValue == null && rightValue == null) return 0;
    if (leftValue == null) return 1 * direction;
    if (rightValue == null) return -1 * direction;

    let comparison;
    if (leftValue instanceof Date && rightValue instanceof Date) {
      comparison = leftValue.getTime() - rightValue.getTime();
    } else if (typeof leftValue === 'number' && typeof rightValue === 'number') {
      comparison = leftValue - rightValue;
    } else if (typeof leftValue === 'boolean' && typeof rightValue === 'boolean') {
      comparison = Number(leftValue) - Number(rightValue);
    } else {
      comparison = String(leftValue).localeCompare(String(rightValue), undefined, { numeric: true, sensitivity: 'base' });
    }
    return comparison * direction;
  });
}

export default function SortableHeader({ label, column, sortColumn, sortDirection, onSort }) {
  const active = sortColumn === column;
  const Icon = active ? (sortDirection === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
  const ariaSort = active ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none';

  return (
    <th className={`sortable${active ? ' is-sorted' : ''}`} aria-sort={ariaSort}>
      <button
        className="table-sort-button"
        type="button"
        onClick={() => onSort(column)}
        aria-label={`Sort by ${label}${active ? `, ${sortDirection}ending` : ''}`}
      >
        <span>{label}</span>
        <Icon className="sort-icon" size={13} aria-hidden="true" />
      </button>
    </th>
  );
}
````

## src/components/StudentIdCard.css

**Program name:** StudentIdCard
**Description:** Provides the reusable student id card interface component and its interactions.
**Called by:** `src/components/StudentIdCard.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` css
/* ═══════════════════════════════════════════════════════════════════════
   STUDENT ID CARD — Institutional DepEd style
   QR stays on pure white for scanner readability
   ═══════════════════════════════════════════════════════════════════════ */

.student-id-sheet {
  display: flex;
  flex-direction: column;
  align-items: center;
  height: 100%;
  width: 100%;
  max-width: 100%;
  overflow: hidden;
  gap: 8px;
}

.student-id-preview-modal {
  width: min(960px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.modal-overlay.student-id-preview-modal-overlay {
  position: fixed;
  inset: 0;
  height: 100vh !important;
  align-items: flex-start !important;
  overflow: hidden;
  padding-top: 16px;
  padding-bottom: 16px;
}

.student-id-preview-modal .modal-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: flex-start;
  min-height: 0;
  overflow: auto;
  padding: 12px;
}

.student-id-toolbar {
  align-self: flex-start;
  width: min(100%, 810px);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  color: var(--text-main);
  font-family: inherit;
}

.student-id-toolbar strong,
.student-id-toolbar span { display: block; }
.student-id-toolbar strong { font-size: 15px; font-weight: 600; }
.student-id-toolbar span { margin-top: 2px; color: var(--text-muted); font-size: 11px; }
.student-id-toolbar .student-id-export-status { margin-top: 4px; color: var(--text-secondary); font-size: 11px; }
.student-id-toolbar-top { display: flex; align-items: flex-start; justify-content: space-between; width: 100%; gap: 12px; }

.student-id-viewport {
  display: flex;
  flex: 1 1 auto;
  align-items: flex-start;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  width: 100%;
  overflow: auto;
  padding: 6px;
  box-sizing: border-box;
}

.student-id-card-scaler {
  position: relative;
  flex: 0 0 auto;
}

.student-id-export-buttons { display: flex; gap: 8px; }
.student-id-side-switch { display: flex; gap: 4px; margin-left: auto; }
.student-id-side-switch button {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-sub);
  cursor: pointer;
  font-size: 11px;
  font-weight: 600;
}
.student-id-side-switch button.active {
  border-color: var(--navy-800);
  background: var(--navy-800);
  color: #fff;
}
.student-id-export-buttons button {
  min-height: 32px;
  padding: 0 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-main);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
}
.student-id-export-buttons button:hover {
  background: var(--bg-hover);
  border-color: var(--border-strong);
}

/* ── The card itself ── */
.student-id-card {
  position: absolute;
  top: 0;
  left: 0;
  width: 539.8px;
  height: 856px;
  transform-origin: top left;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #ffffff;
  border: 1px solid #d0d7de;
  border-radius: 8px;
  color: #1f2328;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}

/* Gold top/bottom strip */
.id-card__goldline {
  height: 8px;
  background: linear-gradient(90deg, #a06c0a 0%, #e0ac40 50%, #a06c0a 100%);
  flex-shrink: 0;
}
.id-card__goldline--bottom { margin-top: auto; }

/* FRONT ------------------------------------------------------------- */
.student-id-card__front {
  display: flex;
  flex: 1;
  flex-direction: column;
  overflow: hidden;
}

.id-card__gov {
  padding: 14px 20px 10px;
  text-align: center;
  border-bottom: 1px solid #e6eaee;
  background: #fafbfc;
}

.id-card__gov-line {
  font-size: 10px;
  font-weight: 500;
  color: #57606a;
  line-height: 1.5;
  letter-spacing: .01em;
}
.id-card__gov-line--sm { font-size: 9px; color: #8a959e; margin-top: 1px; }

.id-card__brand {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 22px 12px;
  border-bottom: 1px solid #e6eaee;
}

.id-card__brand-seal {
  width: 60px;
  height: 60px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  overflow: hidden;
  border: 2px solid #c8962a;
  border-radius: 50%;
  background: #fff;
}
.id-card__brand-seal img { width: 100%; height: 100%; object-fit: contain; }

.id-card__brand-copy { min-width: 0; }
.id-card__brand-filipino {
  font-size: 9px;
  font-weight: 700;
  color: #a06c0a;
  letter-spacing: .06em;
  text-transform: uppercase;
  line-height: 1.3;
}
.id-card__brand-name {
  font-size: 15px;
  font-weight: 800;
  color: #0f2440;
  line-height: 1.15;
  margin-top: 2px;
}
.id-card__brand-line {
  font-size: 9.5px;
  color: #57606a;
  letter-spacing: .14em;
  text-transform: uppercase;
  margin-top: 3px;
}

.id-card__school-id {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 6px 20px;
  background: #0f2440;
  color: #ffffff;
  font-size: 10.5px;
  letter-spacing: .06em;
}
.id-card__school-id-label { color: #c8ddf5; text-transform: uppercase; font-weight: 600; }
.id-card__school-id-value {
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-weight: 700;
  font-size: 12px;
}

.id-card__body {
  display: flex;
  flex: 1;
  gap: 18px;
  padding: 18px 22px;
  min-height: 0;
}

.id-card__photo {
  width: 172px;
  height: 200px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  overflow: hidden;
  border: 3px solid #c8962a;
  border-radius: 4px;
  background: #f4f6f8;
}
.id-card__photo img { width: 100%; height: 100%; object-fit: cover; }
.id-card__photo-placeholder {
  color: #8a959e;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .1em;
}

.id-card__details {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.id-card__name {
  font-size: 22px;
  font-weight: 800;
  color: #0f2440;
  line-height: 1.12;
  word-break: break-word;
}

.id-card__code {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 8px 0 14px;
  padding-bottom: 10px;
  border-bottom: 1px solid #e6eaee;
}
.id-card__code-label {
  font-size: 9.5px;
  color: #57606a;
  letter-spacing: .12em;
  text-transform: uppercase;
  font-weight: 600;
}
.id-card__code-value {
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: 14px;
  font-weight: 700;
  color: #0f2440;
}

.id-card__fields {
  display: grid;
  gap: 6px;
  margin: 0;
  font-size: 11px;
}
.id-card__fields > div {
  display: grid;
  grid-template-columns: 78px 1fr;
  gap: 8px;
  align-items: baseline;
}
.id-card__fields dt {
  color: #57606a;
  font-size: 9.5px;
  letter-spacing: .06em;
  text-transform: uppercase;
  font-weight: 600;
}
.id-card__fields dd {
  margin: 0;
  color: #1f2328;
  font-size: 11px;
  font-weight: 600;
  word-break: break-word;
}

.id-card__signatures {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 24px;
  padding: 8px 22px 12px;
  margin-top: auto;
}
.id-card__signature { text-align: center; }
.id-card__signature-line {
  height: 1px;
  background: #57606a;
  margin-bottom: 4px;
}
.id-card__signature-label {
  font-size: 9px;
  color: #57606a;
  letter-spacing: .08em;
  text-transform: uppercase;
  font-weight: 600;
}

/* Co-branding strip at the bottom of the front */
.id-card__cobrand {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  padding: 10px 20px;
  border-top: 1px solid #e6eaee;
  background: #fafbfc;
}
.id-card__cobrand-cell {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.id-card__cobrand-seal {
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  overflow: hidden;
}
.id-card__cobrand-seal img { width: 100%; height: 100%; object-fit: contain; }
.id-card__cobrand-seal--text {
  border: 1px solid #c8962a;
  border-radius: 50%;
  color: #0f2440;
  font-size: 8px;
  font-weight: 800;
}
.id-card__cobrand-copy { min-width: 0; line-height: 1.15; }
.id-card__cobrand-label {
  font-size: 7.5px;
  font-weight: 700;
  color: #8a959e;
  letter-spacing: .12em;
  text-transform: uppercase;
}
.id-card__cobrand-title {
  font-size: 9.5px;
  font-weight: 700;
  color: #0f2440;
  margin-top: 1px;
  word-break: break-word;
}
.id-card__cobrand-sub {
  font-size: 8px;
  color: #57606a;
  margin-top: 1px;
  word-break: break-word;
}

.id-card__foot {
  display: flex;
  justify-content: space-between;
  padding: 10px 22px;
  border-top: 1px solid #e6eaee;
  background: #fafbfc;
  color: #8a959e;
  font-size: 9px;
  letter-spacing: .04em;
}

/* BACK -------------------------------------------------------------- */
.student-id-card__back {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex: 1;
  padding: 18px 22px 14px;
  background: #ffffff;
  overflow: hidden;
}

.id-card__back-header {
  text-align: center;
  padding-bottom: 10px;
  border-bottom: 1px solid #e6eaee;
  width: 100%;
}
.id-card__back-brand {
  font-size: 13px;
  font-weight: 800;
  color: #0f2440;
  letter-spacing: .02em;
}
.id-card__back-brand-sub {
  font-size: 9px;
  color: #57606a;
  letter-spacing: .12em;
  text-transform: uppercase;
  margin-top: 2px;
}

.id-card__back-qr-frame {
  margin: 18px 0 14px;
  padding: 14px;
  border: 3px solid #c8962a;
  border-radius: 4px;
  background: #ffffff;
}

.id-card__back-qr {
  display: grid;
  place-items: center;
  width: 280px;
  height: 280px;
  background: #ffffff;
}
.id-card__back-qr img {
  display: block;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}
.id-card__qr-fallback {
  color: #8a959e;
  font-size: 12px;
  font-weight: 600;
}

.id-card__back-caption {
  font-size: 15px;
  font-weight: 800;
  color: #0f2440;
  letter-spacing: .12em;
  margin-top: 4px;
}

.id-card__back-sub {
  margin-top: 4px;
  font-size: 10.5px;
  color: #57606a;
  text-align: center;
  max-width: 320px;
  line-height: 1.5;
}

.id-card__back-steps {
  margin-top: 10px;
  padding: 8px 12px;
  border: 1px solid #e6eaee;
  border-radius: 3px;
  background: #fafbfc;
  width: 100%;
  max-width: 380px;
}
.id-card__back-steps-title {
  font-size: 8.5px;
  font-weight: 700;
  color: #0f2440;
  letter-spacing: .1em;
  text-transform: uppercase;
  margin-bottom: 4px;
}
.id-card__back-steps-list {
  margin: 0;
  padding-left: 16px;
  font-size: 9px;
  color: #57606a;
  line-height: 1.5;
}
.id-card__back-steps-list li { margin-bottom: 2px; }

.id-card__back-note {
  margin-top: 14px;
  padding: 10px 12px;
  border: 1px solid #e6eaee;
  border-left: 3px solid #c8962a;
  border-radius: 3px;
  background: #fafbfc;
  font-size: 9.5px;
  color: #57606a;
  line-height: 1.55;
  text-align: left;
  max-width: 340px;
}

.id-card__back-footer {
  margin-top: auto;
  padding: 8px 0;
  width: 100%;
  border-top: 1px solid #e6eaee;
  display: grid;
  gap: 3px;
}
.id-card__back-footer-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  color: #8a959e;
  font-size: 8.5px;
}
.id-card__back-footer-row strong {
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-weight: 600;
  color: #1f2328;
}

/* ── Photo controls (outside the card) ── */
.student-id-card__controls {
  display: flex;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
}
.student-id-print {
  padding: 9px 16px;
  border: 1px solid var(--navy-800);
  border-radius: var(--radius-sm);
  background: var(--navy-800);
  color: #fff;
  cursor: pointer;
  font-family: inherit;
  font-weight: 600;
  font-size: 12px;
}
.student-id-print:hover { background: var(--navy-900); border-color: var(--navy-900); }
.student-id-photo-button { position: relative; overflow: hidden; }
.student-id-photo-button input { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }

/* Crop editor */
.student-id-crop-editor {
  display: grid;
  grid-template-columns: 220px 1fr;
  gap: 14px;
  width: min(100%, 540px);
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-card);
}
.student-id-crop-preview {
  width: 220px;
  height: 220px;
  overflow: hidden;
  border: 3px solid #c8962a;
  border-radius: 6px;
  background: #e8eef5;
}
.student-id-crop-preview img { width: 100%; height: 100%; object-fit: cover; transform-origin: center; }
.student-id-crop-controls { display: grid; align-content: center; gap: 10px; }
.student-id-crop-controls label { display: grid; gap: 4px; color: var(--text-sub); font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; }
.student-id-crop-controls input { width: 100%; accent-color: var(--navy-800); }
.student-id-crop-actions { grid-column: 1 / -1; display: flex; justify-content: flex-end; gap: 8px; }
.student-id-print-secondary { background: var(--bg-card); color: var(--navy-800); border-color: var(--border-strong); }

/* ── Mobile ── */
@media (max-width: 640px) {
  .student-id-toolbar { align-items: flex-start; flex-direction: column; width: 100%; }
  .student-id-side-switch, .student-id-export-buttons { width: 100%; margin-left: 0; }
  .student-id-side-switch button, .student-id-export-buttons button { flex: 1 1 auto; }
  .student-id-viewport { padding: 12px; }
  .id-card__cobrand { gap: 6px; padding-right: 14px; padding-left: 14px; }
  .id-card__cobrand-cell { gap: 5px; }
  .id-card__cobrand-seal { width: 28px; height: 28px; }
  .id-card__cobrand-title { font-size: 8.5px; }
  .id-card__cobrand-sub { font-size: 7px; }
  .student-id-crop-editor { grid-template-columns: 1fr; }
  .student-id-crop-preview { width: min(220px, 100%); justify-self: center; }
  .student-id-crop-actions { grid-column: auto; }
}

/* CR100 upscale: 66 × 100 mm university ID size */
.student-id-card {
  width: 660px;
  height: 1000px;
}

.student-id-preview-modal {
  width: min(1080px, calc(100vw - 32px));
}

.student-id-toolbar {
  width: min(100%, 990px);
}

.id-card__goldline { height: 10px; }
.id-card__gov { padding: 16px 24px 12px; }
.id-card__gov-line { font-size: 13px; line-height: 1.45; }
.id-card__gov-line--sm { font-size: 12px; margin-top: 2px; }

.id-card__brand { padding: 18px 26px 14px; gap: 16px; }
.id-card__brand-seal {
  width: 74px;
  height: 74px;
  border-width: 3px;
}
.id-card__brand-filipino { font-size: 11px; letter-spacing: .07em; }
.id-card__brand-name { font-size: 19px; margin-top: 3px; line-height: 1.15; }
.id-card__brand-line { font-size: 12px; margin-top: 4px; letter-spacing: .16em; }

.id-card__school-id { padding: 8px 24px; gap: 10px; font-size: 13px; }
.id-card__school-id-value { font-size: 15px; }

.id-card__body { padding: 22px 26px; gap: 22px; }
.id-card__photo {
  width: 210px;
  height: 254px;
  border-width: 4px;
}
.id-card__photo-placeholder { font-size: 14px; }

.id-card__name { font-size: 27px; line-height: 1.1; }
.id-card__code { margin: 10px 0 16px; padding-bottom: 12px; gap: 10px; }
.id-card__code-label { font-size: 12px; letter-spacing: .12em; }
.id-card__code-value { font-size: 17px; }

.id-card__fields { gap: 8px; font-size: 13.5px; }
.id-card__fields > div { grid-template-columns: 96px 1fr; gap: 10px; }
.id-card__fields dt { font-size: 12px; letter-spacing: .06em; }
.id-card__fields dd { font-size: 13.5px; }

.id-card__signatures { gap: 30px; padding: 10px 26px 14px; }
.id-card__signature-line { height: 1.5px; margin-bottom: 5px; }
.id-card__signature-label { font-size: 12px; letter-spacing: .08em; }

.id-card__cobrand { gap: 16px; padding: 14px 26px; }
.id-card__cobrand-cell { gap: 10px; }
.id-card__cobrand-seal { width: 46px; height: 46px; }
.id-card__cobrand-label { font-size: 10.5px; letter-spacing: .12em; }
.id-card__cobrand-title { font-size: 13px; margin-top: 2px; }
.id-card__cobrand-sub { font-size: 11.5px; margin-top: 1px; }

.id-card__foot { padding: 12px 26px; font-size: 12px; letter-spacing: .04em; }

.student-id-card__back { padding: 22px 26px 16px; }
.id-card__back-header { padding-bottom: 12px; }
.id-card__back-brand { font-size: 16px; }
.id-card__back-brand-sub { font-size: 12px; letter-spacing: .12em; margin-top: 3px; }

.id-card__back-qr-frame { margin: 22px 0 16px; padding: 18px; border-width: 4px; }
.id-card__back-qr { width: 320px; height: 320px; }
.id-card__qr-fallback { font-size: 15px; }
.id-card__back-caption { font-size: 19px; margin-top: 6px; letter-spacing: .14em; }
.id-card__back-sub { margin-top: 5px; font-size: 13.5px; max-width: 400px; line-height: 1.45; }

.id-card__back-steps { margin-top: 14px; padding: 12px 16px; max-width: 480px; }
.id-card__back-steps-title { font-size: 12px; margin-bottom: 6px; letter-spacing: .1em; }
.id-card__back-steps-list { font-size: 12px; line-height: 1.45; padding-left: 20px; }
.id-card__back-steps-list li { margin-bottom: 3px; }

.id-card__back-note { margin-top: 12px; padding: 10px 14px; font-size: 12px; line-height: 1.45; max-width: 480px; }
.id-card__back-footer { padding: 12px 0; gap: 5px; }
.id-card__back-footer-row { font-size: 11px; }
.id-card__back-footer-row strong { font-size: 11.5px; }

@media print {
  @page { size: 66mm 100mm; margin: 0; }
  .student-id-card {
    width: 66mm !important;
    height: 100mm !important;
  }
}

/* Force side-by-side cards when the browser viewport is desktop-width. */
@media (min-width: 901px) {
  .student-id-pair {
    flex-direction: row !important;
    gap: 24px !important;
    align-items: flex-start !important;
  }
  .student-id-pair.is-stacked { flex-direction: row !important; }
  .student-id-viewport {
    overflow: hidden !important;
    align-items: center !important;
  }
}

.student-id-preview-modal {
  width: min(1200px, calc(100vw - 20px)) !important;
  max-width: 1200px !important;
}

/* Exported PNG/PDF cards are rasterized at 3x, then placed at CR100 size. */
.student-id-card--export .id-card__gov-line { font-size: 24px; line-height: 1.3; }
.student-id-card--export .id-card__gov-line--sm { font-size: 20px; }
.student-id-card--export .id-card__brand-filipino { font-size: 18px; }
.student-id-card--export .id-card__brand-name { font-size: 28px; }
.student-id-card--export .id-card__brand-line { font-size: 20px; }
.student-id-card--export .id-card__school-id,
.student-id-card--export .id-card__school-id-value { font-size: 22px; }
.student-id-card--export .id-card__name { font-size: 32px; }
.student-id-card--export .id-card__code-label { font-size: 20px; }
.student-id-card--export .id-card__code-value { font-size: 22px; }
.student-id-card--export .id-card__fields dt { font-size: 18px; }
.student-id-card--export .id-card__fields dd { font-size: 20px; }
.student-id-card--export .id-card__fields > div { grid-template-columns: 132px minmax(0, 1fr); }
.student-id-card--export .id-card__signature-label { font-size: 17px; }
.student-id-card--export .id-card__cobrand-label { font-size: 17px; }
.student-id-card--export .id-card__cobrand-title { font-size: 20px; }
.student-id-card--export .id-card__cobrand-sub { font-size: 18px; }
.student-id-card--export .id-card__foot { flex-direction: column; align-items: center; gap: 2px; font-size: 20px; line-height: 1.2; text-align: center; }
.student-id-card--export .id-card__back-brand { font-size: 24px; }
.student-id-card--export .id-card__back-brand-sub { font-size: 20px; }
.student-id-card--export .id-card__back-caption { font-size: 24px; }
.student-id-card--export .id-card__back-sub { font-size: 18px; }
.student-id-card--export .id-card__back-steps-title { font-size: 18px; }
.student-id-card--export .id-card__back-steps-list { font-size: 17px; line-height: 1.35; }
.student-id-card--export .id-card__back-note { font-size: 17px; line-height: 1.35; }
.student-id-card--export .id-card__back-footer-row { font-size: 16px; }
.student-id-card--export .id-card__back-footer-row strong { font-size: 18px; }

@media print {
  @page { size: 66mm 100mm; margin: 0; }

  html,
  body {
    width: 66mm !important;
    height: 100mm !important;
    margin: 0 !important;
    overflow: visible !important;
    print-color-adjust: exact !important;
    -webkit-print-color-adjust: exact !important;
  }

  body * { visibility: hidden !important; }

  .modal-overlay.student-id-preview-modal-overlay,
  .modal.student-id-preview-modal,
  .student-id-preview-modal .modal-body,
  .student-id-sheet,
  .student-id-sheet * { visibility: visible !important; }

  .modal-overlay.student-id-preview-modal-overlay,
  .modal.student-id-preview-modal,
  .student-id-preview-modal .modal-body {
    position: static !important;
    display: block !important;
    width: 66mm !important;
    max-width: none !important;
    height: auto !important;
    max-height: none !important;
    margin: 0 !important;
    padding: 0 !important;
    overflow: visible !important;
    border: 0 !important;
    border-radius: 0 !important;
    background: #fff !important;
    box-shadow: none !important;
    -webkit-backdrop-filter: none !important;
    backdrop-filter: none !important;
  }

  .student-id-sheet {
    position: static !important;
    display: block !important;
    width: 66mm !important;
    max-width: none !important;
    height: auto !important;
    overflow: visible !important;
    print-color-adjust: exact !important;
    -webkit-print-color-adjust: exact !important;
  }

  .student-id-toolbar,
  .student-id-card__controls,
  .student-id-crop-editor,
  .student-id-side__label,
  .no-print { display: none !important; }

  .student-id-viewport {
    display: block !important;
    width: 66mm !important;
    height: auto !important;
    min-height: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    overflow: visible !important;
  }

  .student-id-pair { display: block !important; width: 66mm !important; height: auto !important; }
  .student-id-side { display: block !important; width: 66mm !important; page-break-after: always; break-after: page; }
  .student-id-side:last-child { page-break-after: auto; break-after: auto; }

  .student-id-card-scaler {
    position: relative !important;
    width: 66mm !important;
    height: 100mm !important;
    margin: 0 !important;
    overflow: hidden !important;
  }

  .student-id-card {
    position: relative !important;
    top: auto !important;
    left: auto !important;
    display: flex !important;
    box-sizing: border-box !important;
    width: 66mm !important;
    height: 100mm !important;
    transform: none !important;
    transform-origin: top left !important;
    overflow: hidden !important;
    border: .2mm solid #1f2328 !important;
    border-radius: 0 !important;
    background: #fff !important;
    color: #1f2328 !important;
    box-shadow: none !important;
    print-color-adjust: exact !important;
    -webkit-print-color-adjust: exact !important;
  }

  .student-id-card__front,
  .student-id-card__back {
    display: flex !important;
    flex: 1 1 auto !important;
    flex-direction: column !important;
    min-width: 0 !important;
    min-height: 0 !important;
    overflow: hidden !important;
  }

  .id-card__goldline {
    flex: 0 0 1mm !important;
    height: 1mm !important;
    background: #c8962a !important;
  }

  .id-card__gov {
    flex: 0 0 auto !important;
    padding: 1.5mm 2mm 1mm !important;
    background: #fafbfc !important;
  }
  .id-card__gov-line { font-size: 8pt !important; line-height: 1.2 !important; }
  .id-card__gov-line--sm { margin-top: .3mm !important; font-size: 7pt !important; }

  .id-card__brand { flex: 0 0 auto !important; gap: 2mm !important; padding: 2mm 3mm !important; }
  .id-card__brand-seal { width: 11mm !important; height: 11mm !important; border-width: .5mm !important; }
  .id-card__brand-filipino { font-size: 6.5pt !important; line-height: 1.15 !important; }
  .id-card__brand-name { margin-top: .4mm !important; font-size: 10pt !important; line-height: 1.1 !important; }
  .id-card__brand-line { margin-top: .5mm !important; font-size: 7pt !important; letter-spacing: .08em !important; }

  .id-card__school-id { flex: 0 0 auto !important; gap: 1.5mm !important; padding: 1.2mm 2mm !important; background: #0f2440 !important; color: #fff !important; font-size: 7.5pt !important; }
  .id-card__school-id-value { font-size: 8pt !important; }

  .id-card__body { flex: 1 1 auto !important; gap: 2mm !important; padding: 3mm !important; overflow: hidden !important; }
  .id-card__photo { flex: 0 0 20mm !important; width: 20mm !important; height: 24mm !important; border-width: .7mm !important; border-radius: .5mm !important; }
  .id-card__details { flex: 1 1 auto !important; width: auto !important; min-width: 0 !important; }
  .id-card__name { font-size: 10pt !important; line-height: 1.1 !important; }
  .id-card__code { flex-wrap: wrap !important; gap: 1mm !important; margin: 1mm 0 1.5mm !important; padding-bottom: 1mm !important; }
  .id-card__code-label { font-size: 7pt !important; letter-spacing: .04em !important; }
  .id-card__code-value { font-size: 8pt !important; }
  .id-card__fields { gap: 1mm !important; font-size: 7pt !important; }
  .id-card__fields > div { grid-template-columns: 13mm minmax(0, 1fr) !important; gap: 1mm !important; }
  .id-card__fields dt { font-size: 6.5pt !important; letter-spacing: 0 !important; }
  .id-card__fields dd { font-size: 7pt !important; line-height: 1.15 !important; }

  .id-card__signatures { flex: 0 0 auto !important; gap: 4mm !important; padding: 1mm 3mm 2mm !important; margin-top: auto !important; }
  .id-card__signature-label { font-size: 6.5pt !important; letter-spacing: .02em !important; }

  .id-card__cobrand { flex: 0 0 auto !important; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important; gap: 2mm !important; padding: 1.5mm 2.5mm !important; background: #fafbfc !important; }
  .id-card__cobrand-cell { align-items: center !important; gap: 1mm !important; }
  .id-card__cobrand-seal { flex: 0 0 7mm !important; width: 7mm !important; height: 7mm !important; }
  .id-card__cobrand-label { font-size: 6pt !important; letter-spacing: .04em !important; }
  .id-card__cobrand-title { font-size: 7pt !important; line-height: 1.1 !important; }
  .id-card__cobrand-sub { font-size: 6.5pt !important; line-height: 1.1 !important; }

  .id-card__foot {
    flex: 0 0 auto !important;
    flex-direction: column !important;
    align-items: center !important;
    gap: .4mm !important;
    padding: 1mm 2mm !important;
    background: #fafbfc !important;
    font-size: 7pt !important;
    line-height: 1.1 !important;
    letter-spacing: 0 !important;
    text-align: center !important;
  }

  .student-id-card__back { align-items: center !important; padding: 3mm 4mm 2mm !important; background: #fff !important; }
  .id-card__back-header { flex: 0 0 auto !important; padding-bottom: 1.5mm !important; }
  .id-card__back-brand { font-size: 10pt !important; line-height: 1.1 !important; }
  .id-card__back-brand-sub { margin-top: .5mm !important; font-size: 7pt !important; letter-spacing: .08em !important; }
  .id-card__back-qr-frame { flex: 0 0 auto !important; margin: 2mm 0 1.5mm !important; padding: 1.5mm !important; border-width: .8mm !important; border-radius: .5mm !important; }
  .id-card__back-qr { width: 27mm !important; height: 27mm !important; }
  .id-card__back-caption { flex: 0 0 auto !important; margin-top: 1mm !important; font-size: 9pt !important; letter-spacing: .08em !important; }
  .id-card__back-sub { flex: 0 0 auto !important; max-width: 54mm !important; margin-top: .7mm !important; font-size: 7pt !important; line-height: 1.2 !important; }
  .id-card__back-steps { flex: 0 0 auto !important; width: 100% !important; max-width: none !important; margin-top: 1.5mm !important; padding: 1.5mm 2mm !important; border-radius: .5mm !important; background: #fafbfc !important; }
  .id-card__back-steps-title { margin-bottom: .7mm !important; font-size: 7pt !important; letter-spacing: .05em !important; }
  .id-card__back-steps-list { padding-left: 4mm !important; font-size: 6.5pt !important; line-height: 1.2 !important; }
  .id-card__back-steps-list li { margin-bottom: .4mm !important; }
  .id-card__back-note { flex: 0 0 auto !important; max-width: none !important; margin-top: 1.5mm !important; padding: 1.5mm 2mm !important; border-left-width: .8mm !important; border-radius: .5mm !important; background: #fafbfc !important; font-size: 6.5pt !important; line-height: 1.2 !important; }
  .id-card__back-footer { flex: 0 0 auto !important; gap: .5mm !important; padding: 1.5mm 0 0 !important; margin-top: auto !important; }
  .id-card__back-footer-row { font-size: 6.5pt !important; }
  .id-card__back-footer-row strong { min-width: 18mm !important; font-size: 7pt !important; }
}

@media print {
  @page { size: 66mm 100mm; margin: 0; }

  html,
  body {
    width: 66mm !important;
    margin: 0 !important;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }

  .student-id-sheet,
  .student-id-sheet * {
    visibility: visible !important;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }

  .student-id-sheet {
    position: absolute !important;
    inset: 0 auto auto 0 !important;
    display: block !important;
    width: 66mm !important;
    max-width: none !important;
    height: auto !important;
    overflow: visible !important;
  }

  .student-id-card {
    box-sizing: border-box !important;
    width: 66mm !important;
    height: 100mm !important;
    border: .2mm solid #1f2328 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: #fff !important;
  }

  .id-card__goldline { background: #c8962a !important; }
  .id-card__school-id { background: #0f2440 !important; color: #fff !important; }

  .id-card__gov-line { font-size: 9.5pt !important; line-height: 1.2 !important; }
  .id-card__gov-line--sm { font-size: 8.5pt !important; }
  .id-card__brand-filipino,
  .id-card__brand-line { font-size: 8.5pt !important; }
  .id-card__back-brand-sub { font-size: 8.5pt !important; }
  .id-card__brand-name,
  .id-card__back-brand { font-size: 11pt !important; }
  .id-card__school-id,
  .id-card__code-value,
  .id-card__back-caption { font-size: 9.5pt !important; }
  .id-card__code-label,
  .id-card__fields dt,
  .id-card__signature-label,
  .id-card__cobrand-label,
  .id-card__back-steps-title,
  .id-card__back-steps-list,
  .id-card__back-footer-row { font-size: 8.5pt !important; }
  .id-card__cobrand-sub,
  .id-card__back-note,
  .id-card__back-sub,
  .id-card__fields dd { font-size: 9pt !important; }
  .id-card__cobrand-title,
  .id-card__back-footer-row strong { font-size: 9pt !important; }
  .id-card__foot { font-size: 9pt !important; }

  .id-card__fields > div { grid-template-columns: 24mm minmax(0, 1fr) !important; gap: 1mm !important; }
  .id-card__foot { gap: 2mm; padding: 2mm 3mm !important; }
  .id-card__back-steps { padding: 2mm 3mm !important; }
  .id-card__back-steps-list { line-height: 1.25 !important; }
  .id-card__back-note { line-height: 1.3 !important; }

  .student-id-toolbar,
  .student-id-card__controls,
  .student-id-crop-editor,
  .student-id-side__label,
  .no-print { display: none !important; }
}

/* Keep the preview above the page and constrain both scaled card faces to it. */
.modal-overlay.student-id-preview-modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center !important;
  justify-content: center;
  width: 100%;
  height: 100vh !important;
  height: 100dvh !important;
  padding: 16px;
  overflow: auto;
  background: rgba(5, 12, 22, .68);
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}

.modal.student-id-preview-modal {
  position: relative;
  z-index: 1;
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  width: min(1080px, calc(100vw - 32px)) !important;
  max-width: 1080px !important;
  height: min(820px, calc(100dvh - 32px)) !important;
  max-height: calc(100dvh - 32px) !important;
  margin: auto;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  box-shadow: 0 24px 72px rgba(0, 0, 0, .32);
}

.student-id-preview-modal .modal-header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  min-height: 48px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}

.student-id-preview-modal .modal-title {
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 700;
}

.student-id-preview-modal .modal-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 10px 14px 14px;
  overflow: hidden;
  background: var(--surface);
}

.student-id-preview-modal .student-id-sheet {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

.student-id-preview-modal .student-id-toolbar {
  flex: 0 0 auto;
  width: 100%;
  max-width: none;
  margin: 0 0 8px;
  padding: 0 0 8px;
  border-bottom: 1px solid var(--border);
}

.student-id-preview-modal .student-id-viewport {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  width: 100%;
  align-items: center !important;
  justify-content: center;
  overflow: auto !important;
  padding: 8px;
}

.student-id-preview-modal .student-id-pair {
  flex: 0 0 auto;
  width: max-content;
  height: auto;
  align-items: flex-start;
}

.student-id-preview-modal .student-id-side {
  flex: 0 0 auto;
}

.student-id-preview-modal .student-id-card-scaler {
  flex: 0 0 auto;
}

.student-id-preview-modal .student-id-card {
  box-sizing: border-box;
}

@media (max-width: 720px) {
  .modal-overlay.student-id-preview-modal-overlay { padding: 8px; }
  .modal.student-id-preview-modal {
    width: calc(100vw - 16px) !important;
    height: calc(100dvh - 16px) !important;
    max-height: calc(100dvh - 16px) !important;
  }
  .student-id-preview-modal .modal-body { padding: 8px; }
  .student-id-preview-modal .student-id-toolbar-top { align-items: flex-start; }
}

/* ID card refinements: square photo and higher-contrast metadata */
.id-card__photo {
  width: 220px;
  height: 220px;
  border-width: 4px;
}

.id-card__cobrand {
  gap: 14px;
  padding: 12px 22px;
}
.id-card__cobrand-cell {
  gap: 8px;
  align-items: flex-start;
}
.id-card__cobrand-seal {
  width: 40px;
  height: 40px;
}
.id-card__cobrand-title {
  font-size: 11px;
  line-height: 1.2;
}
.id-card__cobrand-sub {
  font-size: 9.5px;
  line-height: 1.25;
  margin-top: 1px;
}

.id-card__back-footer-row {
  color: #57606a;
  font-size: 11px;
}
.id-card__back-footer-row span { color: #8a959e; }
.id-card__back-footer-row strong {
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-weight: 700;
  color: #0f2440;
  font-size: 11.5px;
  min-width: 70px;
  text-align: right;
}
.id-card__back-footer-row strong:empty::after {
  content: '—';
  color: #8a959e;
}

/* ID preview: native-size card with scroll instead of height-based shrinking */
.student-id-preview-modal {
  width: min(900px, calc(100vw - 24px));
  max-width: 900px;
  height: calc(100vh - 24px) !important;
  max-height: calc(100vh - 24px) !important;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.student-id-preview-modal .modal-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  padding: 12px 16px 16px;
}

.student-id-viewport {
  display: flex;
  flex: 1 1 auto;
  align-items: flex-start;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  width: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 8px;
  box-sizing: border-box;
}

.student-id-card-scaler {
  position: relative;
  flex: 0 0 auto;
  margin: 0 auto;
}

.student-id-card {
  position: absolute;
  top: 0;
  left: 0;
  width: 660px;
  height: 1000px;
  transform-origin: top left;
  background: #ffffff;
  border: 1px solid #d0d7de;
  border-radius: 8px;
  color: #1f2328;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  overflow: hidden;
}

.student-id-toolbar {
  width: 100%;
  max-width: 660px;
  padding: 4px 0 6px;
  border-bottom: 1px solid var(--border-subtle);
  margin: 0 auto 6px;
  flex-shrink: 0;
}
.student-id-toolbar strong { font-size: 13px; }
.student-id-toolbar span { font-size: 10px; }

.student-id-card__controls {
  width: 100%;
  max-width: 660px;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
  margin: 6px auto 0;
  flex-shrink: 0;
}
.student-id-print { padding: 7px 12px; font-size: 11px; }

@media (max-width: 720px) {
  .student-id-preview-modal {
    width: calc(100vw - 12px);
    max-width: calc(100vw - 12px);
  }
  .student-id-viewport {
    overflow-y: auto;
    overflow-x: hidden;
    justify-content: center;
    padding: 8px;
  }
  .student-id-card-scaler { margin: 0; }
}

@media print {
  .student-id-toolbar,
  .student-id-card__controls,
  .student-id-crop-editor { display: none !important; }
  .student-id-preview-modal,
  .student-id-preview-modal .modal-body,
  .student-id-viewport {
    width: 66mm !important;
    max-width: 66mm !important;
    height: auto !important;
    max-height: none !important;
    padding: 0 !important;
    margin: 0 !important;
    overflow: visible !important;
    background: transparent !important;
  }
}

/* Side-by-side ID preview: front and back visible together */
.student-id-preview-modal {
  width: min(1000px, calc(100vw - 24px)) !important;
  max-width: 1000px !important;
  height: calc(100vh - 24px) !important;
  max-height: calc(100vh - 24px) !important;
  overflow: hidden;
}

.student-id-preview-modal .modal-body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  padding: 10px 14px 14px;
  overflow: hidden;
}

.student-id-toolbar {
  width: 100%;
  padding-bottom: 8px;
  margin-bottom: 8px;
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
}

.student-id-toolbar-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.student-id-toolbar strong { font-size: 13px; }
.student-id-toolbar span { font-size: 10.5px; }

.student-id-viewport {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  padding: 4px;
  box-sizing: border-box;
}

.student-id-pair {
  display: flex;
  gap: 24px;
  align-items: flex-start;
  justify-content: center;
  width: 100%;
  height: 100%;
}

.student-id-pair.is-stacked {
  flex-direction: column;
  gap: 16px;
  align-items: center;
}

.student-id-side {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.student-id-side__label {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: .14em;
  color: var(--text-muted);
  text-transform: uppercase;
}

.student-id-card-scaler {
  position: relative;
  flex: 0 0 auto;
}

.student-id-card {
  position: absolute;
  top: 0;
  left: 0;
  width: 660px;
  height: 1000px;
  transform-origin: top left;
  background: #ffffff;
  border: 1px solid #d0d7de;
  border-radius: 8px;
  overflow: hidden;
}

.student-id-card__controls {
  display: flex;
  justify-content: center;
  gap: 8px;
  padding-top: 10px;
  margin-top: 8px;
  border-top: 1px solid var(--border-subtle);
  flex-shrink: 0;
}

.student-id-side-switch { display: none; }

@media (max-width: 900px) {
  .student-id-pair.is-stacked { flex-direction: column; }
  .student-id-viewport {
    overflow-y: auto;
    align-items: flex-start;
    padding: 8px;
  }
}

@media print {
  @page { size: 66mm 100mm; margin: 0; }

  body * { visibility: hidden !important; }
  .student-id-sheet,
  .student-id-sheet * { visibility: visible !important; }

  .student-id-toolbar,
  .student-id-card__controls,
  .student-id-crop-editor,
  .student-id-side__label { display: none !important; }

  .student-id-viewport {
    padding: 0 !important;
    overflow: visible !important;
    display: block !important;
  }
  .student-id-preview-modal .student-id-viewport {
    width: 66mm !important;
    height: auto !important;
    min-height: 0 !important;
    max-height: none !important;
    overflow: visible !important;
  }

  .student-id-pair {
    display: block !important;
    gap: 0 !important;
  }

  .student-id-side {
    display: block !important;
    page-break-after: always;
    break-after: page;
  }
  .student-id-side:last-child { page-break-after: auto; break-after: auto; }

  .student-id-card-scaler {
    width: 66mm !important;
    height: 100mm !important;
    position: relative !important;
  }

  .student-id-card {
    position: static !important;
    width: 66mm !important;
    height: 100mm !important;
    transform: none !important;
    border: .2mm solid #1f2328;
    border-radius: 1mm;
    box-shadow: none !important;
  }
}

/* Force side-by-side cards when the browser viewport is desktop-width. */
@media screen and (min-width: 901px) {
  .student-id-pair {
    flex-direction: row !important;
    gap: 24px !important;
    align-items: flex-start !important;
  }
  .student-id-pair.is-stacked { flex-direction: row !important; }
  .student-id-viewport {
    overflow: hidden !important;
    align-items: center !important;
  }
}

.student-id-preview-modal {
  width: min(1200px, calc(100vw - 20px)) !important;
  max-width: 1200px !important;
}
````

## src/components/StudentIdCard.jsx

**Program name:** StudentIdCard
**Description:** Provides the reusable student id card interface component and its interactions.
**Called by:** `src/pages/Students.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import './StudentIdCard.css';
import lnhsLogo from '../imports/LNHS LOGO.png';
import bsitSeal from '../imports/TEAM SEAL.png';

const ID_WIDTH_MM = 66;
const ID_HEIGHT_MM = 100;
const CARD_WIDTH = 660;
const ID_HEIGHT_PX = 1000;
const QR_EXPORT_SIZE = 2400;
const SCHOOL_YEAR = '2026-2027';
const VALID_UNTIL = 'March 2027';
const SCHOOL_ID = '301765';
const GAP_PX = 24;

function formatIssuedDate(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function StudentIdCard({ student, onPrint, onPhotoUpload, onExport, autoExportPdf = false, onAutoExportComplete }) {
  const [qrImage, setQrImage] = useState('');
  const [qrReady, setQrReady] = useState(false);
  const [printRequested, setPrintRequested] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const [scale, setScale] = useState(0.5);
  const [stacked, setStacked] = useState(false);
  const [photoDraft, setPhotoDraft] = useState(null);
  const [photoScale, setPhotoScale] = useState(1);
  const [photoX, setPhotoX] = useState(0);
  const [photoY, setPhotoY] = useState(0);
  const [photoSaving, setPhotoSaving] = useState(false);
  const viewportRef = useRef(null);
  const frontRef = useRef(null);
  const backRef = useRef(null);
  const printStartedRef = useRef(false);
  const exportStartedRef = useRef(false);
  const qrValue = student.qrValue || student.qrUuid || student.studentCode || student.code || student.id;

  useEffect(() => {
    let active = true;
    setQrReady(false);
    if (!qrValue) {
      setQrImage('');
      setQrReady(true);
      return () => { active = false; };
    }
    QRCode.toDataURL(String(qrValue), {
      width: QR_EXPORT_SIZE,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: { dark: '#000000', light: '#ffffff' },
    }).then((url) => {
      if (active) {
        setQrImage(url);
        setQrReady(true);
      }
    }).catch(() => {
      if (active) {
        setQrImage('');
        setQrReady(true);
      }
    });
    return () => { active = false; };
  }, [qrValue]);

  const waitForCardAssets = useCallback(async () => {
    const images = [frontRef.current, backRef.current]
      .flatMap((card) => Array.from(card?.querySelectorAll('img') || []));
    await Promise.all(images.map((image) => {
      if (typeof image.decode === 'function') return image.decode().catch(() => {});
      if (image.complete) return Promise.resolve();
      return new Promise((resolve) => {
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', resolve, { once: true });
      });
    }));
    await document.fonts?.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, []);

  useEffect(() => {
    if (!printRequested) {
      printStartedRef.current = false;
      return undefined;
    }
    if (!qrReady || printStartedRef.current) return undefined;

    printStartedRef.current = true;
    let active = true;
    const printWhenReady = async () => {
      await waitForCardAssets();
      if (!active) return;
      setPrintRequested(false);
      window.print();
    };
    printWhenReady();
    return () => {
      active = false;
      printStartedRef.current = false;
    };
  }, [printRequested, qrReady, waitForCardAssets]);

  function requestPrint() {
    onPrint?.();
    setPrintRequested(true);
  }

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    const resize = () => {
      const rect = viewport.getBoundingClientRect();
      const isNarrow = window.innerWidth < 900;
      setStacked(isNarrow);
      const innerW = rect.width - 32;
      const innerH = rect.height - 32;
      let nextScale;
      if (isNarrow) {
        const widthScale = innerW / CARD_WIDTH;
        const heightScale = (innerH / 2 - GAP_PX) / ID_HEIGHT_PX;
        nextScale = Math.min(widthScale, heightScale);
      } else {
        const widthScale = ((innerW - GAP_PX) / 2) / CARD_WIDTH;
        const heightScale = innerH / ID_HEIGHT_PX;
        nextScale = Math.min(widthScale, heightScale);
      }
      setScale(Math.max(Math.min(nextScale, 1), 0.25));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  const exportCard = useCallback(async (cardElement) => {
    if (!cardElement) return null;
    const clone = cardElement.cloneNode(true);
    clone.classList.add('student-id-card--export');
    clone.style.width = `${CARD_WIDTH}px`;
    clone.style.height = `${ID_HEIGHT_PX}px`;
    clone.style.maxWidth = 'none';
    clone.style.transform = 'none';
    clone.style.position = 'fixed';
    clone.style.left = '0';
    clone.style.top = '0';
    clone.style.zIndex = '-1';
    clone.style.visibility = 'hidden';
    clone.style.boxShadow = 'none';
    document.body.appendChild(clone);
    try {
      return await html2canvas(clone, {
        width: CARD_WIDTH,
        height: ID_HEIGHT_PX,
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        windowWidth: CARD_WIDTH,
        windowHeight: ID_HEIGHT_PX,
        scrollX: 0,
        scrollY: 0,
        onclone: (clonedDocument) => {
          const captureCard = clonedDocument.querySelector('.student-id-card--export');
          if (!captureCard) return;
          captureCard.style.left = '0';
          captureCard.style.top = '0';
          captureCard.style.position = 'fixed';
          captureCard.style.zIndex = 'auto';
          captureCard.style.visibility = 'visible';
        },
      });
    } finally {
      clone.remove();
    }
  }, []);

  async function downloadPNG() {
    const frontCanvas = await exportCard(frontRef.current);
    const backCanvas = await exportCard(backRef.current);
    const safeId = (student.studentCode || student.code || student.id || 'student')
      .toString()
      .replace(/[^A-Za-z0-9-]/g, '');
    if (frontCanvas) {
      const link = document.createElement('a');
      link.download = `${safeId}-ID-front.png`;
      link.href = frontCanvas.toDataURL('image/png');
      link.click();
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (backCanvas) {
      const link = document.createElement('a');
      link.download = `${safeId}-ID-back.png`;
      link.href = backCanvas.toDataURL('image/png');
      link.click();
    }
    onExport?.('png');
  }

  async function downloadPDF() {
    setExportStatus('Rendering front of ID…');
    const frontCanvas = await exportCard(frontRef.current);
    setExportStatus('Rendering back of ID…');
    const backCanvas = await exportCard(backRef.current);
    if (!frontCanvas && !backCanvas) {
      setExportStatus('Unable to render the ID cards.');
      return;
    }
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [ID_WIDTH_MM, ID_HEIGHT_MM] });
    if (frontCanvas) {
      pdf.addImage(frontCanvas.toDataURL('image/png'), 'PNG', 0, 0, ID_WIDTH_MM, ID_HEIGHT_MM);
    }
    if (backCanvas) {
      if (frontCanvas) pdf.addPage([ID_WIDTH_MM, ID_HEIGHT_MM], 'portrait');
      pdf.addImage(backCanvas.toDataURL('image/png'), 'PNG', 0, 0, ID_WIDTH_MM, ID_HEIGHT_MM);
    }
    const safeId = (student.studentCode || student.code || student.id || 'student')
      .toString()
      .replace(/[^A-Za-z0-9-]/g, '');
    setExportStatus('Preparing PDF download…');
    pdf.save(`${safeId}-ID.pdf`);
    onExport?.('pdf');
    setExportStatus('PDF export started.');
  }

  useEffect(() => {
    if (!autoExportPdf) {
      exportStartedRef.current = false;
      return undefined;
    }
    if (!qrReady || exportStartedRef.current) return undefined;

    exportStartedRef.current = true;
    let active = true;
    const exportWhenReady = async () => {
      await waitForCardAssets();
      if (!active) return;
      await downloadPDF();
      if (active) onAutoExportComplete?.();
    };
    exportWhenReady().catch(() => {
      if (active) setExportStatus('Unable to export the PDF. Use Export PDF to retry.');
      if (active) onAutoExportComplete?.();
    }).finally(() => {
      if (active) exportStartedRef.current = false;
    });
    return () => {
      active = false;
      exportStartedRef.current = false;
    };
  }, [autoExportPdf, onAutoExportComplete, qrReady, waitForCardAssets]);

  function handlePhotoSelect(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setPhotoDraft({ file, url: URL.createObjectURL(file) });
    setPhotoScale(1);
    setPhotoX(0);
    setPhotoY(0);
    event.target.value = '';
  }

  async function saveCroppedPhoto() {
    if (!photoDraft || !onPhotoUpload) return;
    setPhotoSaving(true);
    try {
      const image = new Image();
      image.src = photoDraft.url;
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
      });
      const outputSize = 900;
      const canvas = document.createElement('canvas');
      canvas.width = outputSize;
      canvas.height = outputSize;
      const context = canvas.getContext('2d');
      const coverScale = Math.max(outputSize / image.naturalWidth, outputSize / image.naturalHeight) * photoScale;
      const drawWidth = image.naturalWidth * coverScale;
      const drawHeight = image.naturalHeight * coverScale;
      const offsetScale = outputSize / 260;
      context.drawImage(
        image,
        (outputSize - drawWidth) / 2 + photoX * offsetScale,
        (outputSize - drawHeight) / 2 + photoY * offsetScale,
        drawWidth,
        drawHeight,
      );
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
      if (!blob) throw new Error('Unable to crop the selected photo.');
      await onPhotoUpload(new File([blob], `${student.id || 'student'}-photo.jpg`, { type: 'image/jpeg' }));
      URL.revokeObjectURL(photoDraft.url);
      setPhotoDraft(null);
    } finally {
      setPhotoSaving(false);
    }
  }

  const rawCode = student.studentCode || student.code || student.id;
  const normalizedCode = rawCode
    ? String(rawCode).replace(/[^A-Za-z0-9-]/g, '').toUpperCase()
    : '';
  const studentCode = normalizedCode && !normalizedCode.startsWith('LNHS-')
    ? `LNHS-${normalizedCode}`
    : normalizedCode;
  const issuedDate = formatIssuedDate(
    student.idCardGeneratedAt || student.createdAt || new Date().toISOString(),
  );
  const cardSerial = studentCode ? `${studentCode}-A` : '';
  const cardStyle = { transform: `scale(${scale})` };
  const wrapperStyle = { width: CARD_WIDTH * scale, height: ID_HEIGHT_PX * scale };

  return (
    <div className="student-id-sheet">
      <div className="student-id-toolbar no-print">
        <div className="student-id-toolbar-top">
          <div>
            <span>Portrait CR100 • {ID_WIDTH_MM} × {ID_HEIGHT_MM} mm</span>
            {exportStatus && <span className="student-id-export-status" role="status">{exportStatus}</span>}
          </div>
          <div className="student-id-export-buttons">
            <button type="button" onClick={downloadPNG}>Export PNG</button>
            <button type="button" onClick={downloadPDF}>Export PDF</button>
          </div>
        </div>
      </div>

      <main ref={viewportRef} className="student-id-viewport">
        <div className={`student-id-pair ${stacked ? 'is-stacked' : 'is-side-by-side'}`}>
          <div className="student-id-side">
            <div className="student-id-side__label">FRONT</div>
            <div className="student-id-card-scaler" style={wrapperStyle}>
              <div ref={frontRef} className="student-id-card" data-side="front" style={cardStyle}>
                <div className="student-id-card__front">
                <div className="id-card__goldline" aria-hidden="true" />

                <div className="id-card__gov">
                  <div className="id-card__gov-line">Republic of the Philippines</div>
                  <div className="id-card__gov-line">Department of Education</div>
                  <div className="id-card__gov-line id-card__gov-line--sm">Region IV-B MIMAROPA · Division of Romblon</div>
                </div>

                <div className="id-card__brand">
                  <div className="id-card__brand-seal">
                    <img src={lnhsLogo} alt="LNHS seal" />
                  </div>
                  <div className="id-card__brand-copy">
                    <div className="id-card__brand-filipino">Mataas na Paaralang Nasyonal ng Looc</div>
                    <div className="id-card__brand-name">Looc National High School</div>
                    <div className="id-card__brand-line">Student Identification Card</div>
                  </div>
                </div>

                <div className="id-card__school-id">
                  <span className="id-card__school-id-label">School ID</span>
                  <span className="id-card__school-id-value">{SCHOOL_ID}</span>
                </div>

                <div className="id-card__body">
                  <div className="id-card__photo">
                    {student.photoUrl
                      ? <img src={student.photoUrl} alt={`${student.name} student ID`} />
                      : <span className="id-card__photo-placeholder">PHOTO</span>}
                  </div>

                  <div className="id-card__details">
                    <div className="id-card__name">{student.name || 'Student Name'}</div>
                    <div className="id-card__code">
                      <span className="id-card__code-label">Student No.</span>
                      <span className="id-card__code-value">{studentCode}</span>
                    </div>

                    <dl className="id-card__fields">
                      <div>
                        <dt>School Year</dt>
                        <dd>{SCHOOL_YEAR}</dd>
                      </div>
                      <div>
                        <dt>Strand</dt>
                        <dd>{student.strand || 'N/A'}</dd>
                      </div>
                      <div>
                        <dt>Section</dt>
                        <dd>{student.section || 'N/A'}</dd>
                      </div>
                      <div>
                        <dt>Adviser</dt>
                        <dd>{student.adviser || 'N/A'}</dd>
                      </div>
                      <div>
                        <dt>Validity</dt>
                        <dd>Until {VALID_UNTIL}</dd>
                      </div>
                    </dl>
                  </div>
                </div>

                <div className="id-card__signatures">
                  <div className="id-card__signature">
                    <div className="id-card__signature-line" />
                    <div className="id-card__signature-label">Student Signature</div>
                  </div>
                  <div className="id-card__signature">
                    <div className="id-card__signature-line" />
                    <div className="id-card__signature-label">Adviser</div>
                  </div>
                </div>

                <div className="id-card__cobrand">
                  <div className="id-card__cobrand-cell">
                    <div className="id-card__cobrand-seal">
                      <img src={lnhsLogo} alt="LNHS seal" />
                    </div>
                    <div className="id-card__cobrand-copy">
                      <div className="id-card__cobrand-label">Issued by</div>
                      <div className="id-card__cobrand-title">Looc National High School</div>
                      <div className="id-card__cobrand-sub">Senior High School</div>
                    </div>
                  </div>
                  <div className="id-card__cobrand-cell">
                    <div className="id-card__cobrand-seal">
                      <img src={bsitSeal} alt="BSIT Builders seal" />
                    </div>
                    <div className="id-card__cobrand-copy">
                      <div className="id-card__cobrand-label">Produced by</div>
                      <div className="id-card__cobrand-title">Romblon State University</div>
                      <div className="id-card__cobrand-sub">BSIT Capstone 2026</div>
                    </div>
                  </div>
                </div>

                <div className="id-card__foot">
                  <span>Property of Looc National High School</span>
                  <span>Valid for school attendance only</span>
                </div>

                <div className="id-card__goldline id-card__goldline--bottom" aria-hidden="true" />
                </div>
              </div>
            </div>
          </div>

          <div className="student-id-side">
            <div className="student-id-side__label">BACK</div>
            <div className="student-id-card-scaler" style={wrapperStyle}>
              <div ref={backRef} className="student-id-card" data-side="back" style={cardStyle}>
                <div className="student-id-card__back">
                <div className="id-card__goldline" aria-hidden="true" />

                <div className="id-card__back-header">
                  <div className="id-card__back-brand">Looc National High School</div>
                  <div className="id-card__back-brand-sub">Attendance Monitoring System</div>
                </div>

                <div className="id-card__back-qr-frame">
                  <div className="id-card__back-qr">
                    {qrImage
                      ? <img src={qrImage} alt="Student attendance QR code" />
                      : <span className="id-card__qr-fallback">QR unavailable</span>}
                  </div>
                </div>

                <div className="id-card__back-caption">SCAN FOR ATTENDANCE</div>
                <div className="id-card__back-sub">Present this side to the attendance scanner at the gate.</div>

                <div className="id-card__back-steps">
                  <div className="id-card__back-steps-title">How to use this card</div>
                  <ol className="id-card__back-steps-list">
                    <li>Present this side to the attendance scanner at the school gate.</li>
                    <li>Wait for the scanner to confirm your attendance.</li>
                    <li>Keep the QR code clean and fully visible at all times.</li>
                  </ol>
                </div>

                <div className="id-card__back-note">
                  This card is the property of Looc National High School. If found, please return it to the school office.
                  Do not bend, punch, or expose the QR code to heat or moisture.
                </div>

                <div className="id-card__back-footer">
                  <div className="id-card__back-footer-row">
                    <span>School ID</span>
                    <strong>{SCHOOL_ID}</strong>
                  </div>
                  <div className="id-card__back-footer-row">
                    <span>Issued</span>
                    <strong>{issuedDate}</strong>
                  </div>
                  <div className="id-card__back-footer-row">
                    <span>Card Serial</span>
                    <strong>{cardSerial}</strong>
                  </div>
                  <div className="id-card__back-footer-row">
                    <span>Valid until</span>
                    <strong>{VALID_UNTIL}</strong>
                  </div>
                </div>

                <div className="id-card__goldline id-card__goldline--bottom" aria-hidden="true" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      <div className="student-id-card__controls no-print">
        {onPhotoUpload && (
          <label className="student-id-print student-id-photo-button">
            {student.photoUrl ? 'Replace Photo' : 'Add Photo'}
            <input type="file" accept="image/jpeg,image/png" onChange={handlePhotoSelect} />
          </label>
        )}
        {onPrint && (
          <button className="student-id-print" type="button" onClick={requestPrint}>Print Student ID</button>
        )}
      </div>

      {photoDraft && (
        <div className="student-id-crop-editor no-print">
          <div className="student-id-crop-preview">
            <img
              src={photoDraft.url}
              alt="Crop preview"
              style={{ transform: `translate(${photoX}px, ${photoY}px) scale(${photoScale})` }}
            />
          </div>
          <div className="student-id-crop-controls">
            <label>Zoom <input type="range" min="1" max="2.5" step="0.01" value={photoScale} onChange={(event) => setPhotoScale(Number(event.target.value))} /></label>
            <label>Horizontal <input type="range" min="-80" max="80" value={photoX} onChange={(event) => setPhotoX(Number(event.target.value))} /></label>
            <label>Vertical <input type="range" min="-80" max="80" value={photoY} onChange={(event) => setPhotoY(Number(event.target.value))} /></label>
          </div>
          <div className="student-id-crop-actions">
            <button type="button" className="student-id-print student-id-print-secondary" onClick={() => { URL.revokeObjectURL(photoDraft.url); setPhotoDraft(null); }}>Cancel</button>
            <button type="button" className="student-id-print" onClick={saveCroppedPhoto} disabled={photoSaving}>
              {photoSaving ? 'Saving Photo…' : 'Save Photo'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
````

## src/components/SystemCompanion.jsx

**Program name:** SystemCompanion
**Description:** Provides the reusable system companion interface component and its interactions.
**Called by:** No direct in-workspace importer detected (entry point or standalone module).
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect, useState, useRef } from 'react';
import { Activity, Bot, CircleHelp, ShieldCheck, Wifi, WifiOff, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';

function getLocalReply(prompt, { online, hasDataError }) {
  const text = prompt.trim().toLowerCase();
  if (!text) return 'Ask about attendance, data health, security checks, or how to use this system.';
  if (text.includes('security') || text.includes('attack') || text.includes('malicious')) {
    return 'Security controls are server-enforced: Firebase token verification, role checks, section access checks, signed QR validation, CORS validation, and rate limits. Review Audit Logs for investigation; no automatic destructive action is taken.';
  }
  if (text.includes('data') || text.includes('database') || text.includes('error')) {
    return hasDataError ? 'The data layer reports an error. Check the API health endpoint, Firebase connectivity, and the browser console before retrying.' : 'The data layer currently reports no application error. Live records come from Firebase and the staff API.';
  }
  if (text.includes('offline') || text.includes('online')) {
    return online ? 'The browser reports online connectivity. Firebase and the staff API still require valid configuration and authentication.' : 'The browser is offline. The companion is using its local fallback and cannot verify live records.';
  }
  if (text.includes('attendance') || text.includes('qr')) {
    return 'Use QR Scanner for signed student credentials. The server decides Present or Late using the configured Asia/Manila cutoff.';
  }
  return 'I can provide local guidance and diagnostics. For live external knowledge, connect an approved AI provider through a reviewed backend integration.';
}

export default function SystemCompanion() {
  const [open, setOpen] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [prompt, setPrompt] = useState('');
  const [reply, setReply] = useState('');
  const wrapRef = useRef(null);
  const { user } = useAuth();
  const { error: dataError } = useData();

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
    };
    const onEsc = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const ask = (event) => {
    event.preventDefault();
    setReply(getLocalReply(prompt, { online, hasDataError: Boolean(dataError) }));
  };

  return (
    <div className="companion-entry" ref={wrapRef}>
      <button
        className="companion-orb"
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label="System Companion"
        title="System Companion"
      >
        <span className="companion-orb__core"><Bot size={12} /></span>
        <span className={`companion-orb__pulse ${online ? 'is-online' : 'is-offline'}`} />
      </button>
      {open && (
        <section className="companion-panel" aria-label="System Companion">
          <header className="companion-panel__header">
            <div className="companion-panel__title">
              <span className="companion-orb companion-orb--inline">
                <span className="companion-orb__core"><Bot size={14} /></span>
              </span>
              <div>
                <strong>System Companion</strong>
                <small>{online ? 'Online · local fallback' : 'Offline · local mode'}</small>
              </div>
            </div>
            <button type="button" className="companion-close" onClick={() => setOpen(false)} aria-label="Close companion"><X size={16} /></button>
          </header>
          <div className="companion-panel__body">
            <div className="companion-health-grid">
              <span><Activity size={12} /> App <b>Ready</b></span>
              <span>{online ? <Wifi size={12} /> : <WifiOff size={12} />} Net <b>{online ? 'Online' : 'Offline'}</b></span>
              <span><ShieldCheck size={12} /> Auth <b>{user ? 'Verified' : 'Waiting'}</b></span>
              <span><CircleHelp size={12} /> Data <b>{dataError ? 'Check' : 'Healthy'}</b></span>
            </div>
            {reply && <p className="companion-reply">{reply}</p>}
            <form className="companion-form" onSubmit={ask}>
              <input value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Ask about this system..." aria-label="Ask the system companion" />
              <button type="submit">Ask</button>
            </form>
          </div>
        </section>
      )}
    </div>
  );
}
````

## src/context/AuthContext.jsx

**Program name:** AuthContext
**Description:** Manages signed-in user state, profile loading, and authentication operations.
**Called by:** `src/App.jsx`, `src/components/AccountModal.jsx`, `src/components/AuthGuard.jsx`, `src/components/Layout.jsx`, `src/components/SystemCompanion.jsx`, `src/pages/AuditLogs.jsx`, `src/pages/Login.jsx`, `src/pages/Settings.jsx`, `src/pages/TeacherPortal.jsx`
**Tables used:** Firestore collections directly referenced: users.

```` jsx
import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { EmailAuthProvider, onAuthStateChanged, reauthenticateWithCredential, signInWithEmailAndPassword, signOut, updatePassword, updateProfile } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined);
  const [, setProfileRevision] = useState(0);
  const [role, setRole] = useState('');
  const [roleLoading, setRoleLoading] = useState(true);

  useEffect(() => {
    let requestId = 0;
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      const currentRequest = ++requestId;
      setUser(firebaseUser);
      setRoleLoading(true);
      if (!firebaseUser) {
        setRole('');
        setRoleLoading(false);
        return;
      }

      try {
        const token = await firebaseUser.getIdTokenResult();
        const profileSnapshot = await getDoc(doc(db, 'users', firebaseUser.uid));
        const profile = profileSnapshot.exists() ? profileSnapshot.data() : {};
        const profileRole = profile.role || '';
        const claimsRole = token.claims.admin === true ? 'admin' : token.claims.teacher === true ? 'teacher' : '';
        const isPendingTeacher = profileRole === 'pending'
          || (profileRole === 'teacher' && profile.approved === false);
        const resolvedRole = claimsRole === 'admin' || profileRole === 'admin'
          ? 'admin'
          : isPendingTeacher
            ? 'pending'
          : claimsRole === 'teacher' || profileRole === 'teacher'
            ? 'teacher'
            : 'student';
        if (currentRequest === requestId) {
          setRole(resolvedRole);
        }
      } catch (error) {
        console.warn('Failed to read role claims:', error);
        try {
          const token = await firebaseUser.getIdTokenResult();
          if (currentRequest === requestId) {
            setRole(token.claims.admin ? 'admin' : token.claims.teacher ? 'teacher' : 'student');
          }
        } catch {
          if (currentRequest === requestId) setRole('student');
        }
      } finally {
        if (currentRequest === requestId) setRoleLoading(false);
      }
    });

    return () => {
      requestId += 1;
      unsubscribe();
    };
  }, []);

  const login = useCallback(async (email, password) => {
    const startedAt = performance.now();
    try {
      const result = await signInWithEmailAndPassword(auth, email, password);
      return { ok: true, user: result.user, durationMs: performance.now() - startedAt };
    } catch (error) {
      console.error('Firebase sign-in failed:', error.code || 'unknown');
      return { ok: false, code: error.code, message: 'Unable to sign in with those credentials.', durationMs: performance.now() - startedAt };
    }
  }, []);

  const logout = useCallback(() => {
    return signOut(auth);
  }, []);

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    if (!auth.currentUser?.email) throw new Error('No authenticated admin account is available.');
    const credential = EmailAuthProvider.credential(auth.currentUser.email, currentPassword);
    await reauthenticateWithCredential(auth.currentUser, credential);
    await updatePassword(auth.currentUser, newPassword);
  }, []);

  const updateAccountProfile = useCallback(async (displayName, photoURL) => {
    const currentUser = auth.currentUser;
    const name = String(displayName || '').trim();
    if (!currentUser) throw new Error('No authenticated account is available.');
    if (!name) throw new Error('Display name is required.');
    await updateProfile(currentUser, { displayName: name, ...(photoURL ? { photoURL } : {}) });
    setProfileRevision((revision) => revision + 1);
  }, []);

  const isAdmin = role === 'admin';
  const isTeacher = role === 'teacher';

  return (
    <AuthContext.Provider value={{ user, login, logout, changePassword, updateAccountProfile, isAdmin, isTeacher, role, loading: user === undefined || roleLoading }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
````

## src/context/DataContext.jsx

**Program name:** DataContext
**Description:** Loads and exposes shared student and attendance data and related data operations.
**Called by:** `src/App.jsx`, `src/components/AccountModal.jsx`, `src/components/Layout.jsx`, `src/components/SystemCompanion.jsx`, `src/pages/Attendance.jsx`, `src/pages/AuditLogs.jsx`, `src/pages/Dashboard.jsx`, `src/pages/Parents.jsx`, `src/pages/Reports.jsx`, `src/pages/Scanner.jsx`, `src/pages/Sections.jsx`, `src/pages/Settings.jsx`, `src/pages/SmsLogs.jsx`, `src/pages/Students.jsx`, `src/pages/TeacherPortal.jsx`, `src/pages/Teachers.jsx`
**Tables used:** Firestore collections directly referenced: attendance, students, users.

```` jsx
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { collection, doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, db } from '../firebase';
import { normalizePhilippinePhone } from '../utils/phone';
import {
  enqueueOfflineAttendance as addOfflineAttendance,
  OFFLINE_ATTENDANCE_QUEUE_EVENT,
  OFFLINE_ATTENDANCE_SYNCED_EVENT,
  readOfflineAttendance,
  removeOfflineAttendance,
} from '../utils/offlineAttendance';

const DataContext = createContext(null);
const resolveApiBaseUrl = () => {
  if (typeof window !== 'undefined') {
    const { hostname } = window.location;
    const isLocalHost = ['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(hostname)
      || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(hostname);

    if (isLocalHost) return 'http://127.0.0.1:5000';
  }

  return (import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');
};
const API_URL = resolveApiBaseUrl();
const STAFF_DATA_REFRESH_MS = 15 * 60 * 1000;
const OFFLINE_SYNC_RETRY_MS = 10 * 1000;

async function readApiResponse(response) {
  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await response.json() : { error: (await response.text()).slice(0, 200) };
  if (!response.ok) throw new Error(body.error || `Request failed with status ${response.status}.`);
  return body;
}

async function fetchWithAuth(path, options = {}, { forceRefresh = false } = {}) {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Firebase authentication required.');

  const token = await currentUser.getIdToken(forceRefresh);
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      ...options.headers,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    const errorMessage = (await response.clone().text()).slice(0, 200);
    const parsed = (() => {
      try {
        return JSON.parse(errorMessage);
      } catch {
        return null;
      }
    })();
    const serverError = parsed?.error || errorMessage || 'Request failed.';

    if ((response.status === 401 || response.status === 403) && !forceRefresh && /Invalid Firebase authentication token|Admin access required|Firebase authentication required/i.test(serverError)) {
      return fetchWithAuth(path, options, { forceRefresh: true });
    }

    throw new Error(serverError);
  }

  const contentType = response.headers.get('content-type') || '';
  return contentType.includes('application/json') ? response.json() : { ok: true };
}

export async function staffApiGet(path) {
  return fetchWithAuth(path);
}

function normalizeRecord(snapshot) {
  const record = { id: snapshot.id, ...snapshot.data() };
  for (const key of ['date', 'time', 'createdAt']) {
    const value = record[key];
    if (value && typeof value.toDate === 'function') record[key] = value.toDate();
    if (record[key] instanceof Date) {
      record[key] = key === 'date'
        ? record[key].toISOString().slice(0, 10)
        : key === 'time'
          ? record[key].toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Manila' })
          : record[key].toISOString();
    }
  }
  return record;
}

function todayKey() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
}

function makeOfflineAttendanceEvent(student, period, scanInfo = {}) {
  const scannedDate = new Date(scanInfo.scannedAt || Date.now());
  if (Number.isNaN(scannedDate.getTime())) throw new Error('Invalid offline scan time.');
  const eventId = scanInfo.eventId || globalThis.crypto?.randomUUID?.()
    || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  return {
    eventId,
    studentId: student.id,
    period,
    date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(scannedDate),
    time: new Intl.DateTimeFormat('en-US', {
      hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Manila',
    }).format(scannedDate),
    scannedAt: scannedDate.toISOString(),
  };
}

export function DataProvider({ children }) {
  const [data, setData] = useState({ students: [], attendance: [], sections: [], teachers: [], parentContacts: [], smsLogs: [], auditLogs: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [staffDataError, setStaffDataError] = useState('');
  const [offlineAttendance, setOfflineAttendance] = useState([]);
  const [offlineSyncError, setOfflineSyncError] = useState('');
  const [networkOnline, setNetworkOnline] = useState(false);
  const offlineSyncInProgress = useRef(false);
  const networkCheckInProgress = useRef(false);

  const refreshOfflineAttendance = useCallback((uid = auth.currentUser?.uid) => {
    const queued = uid ? readOfflineAttendance(uid) : [];
    setOfflineAttendance(queued);
    return queued;
  }, []);

  const queueOfflineAttendance = useCallback((event) => {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Firebase authentication required.');
    const queued = addOfflineAttendance(currentUser.uid, event);
    setOfflineAttendance(queued);
    setOfflineSyncError('');
    return queued;
  }, []);

  const checkApiConnection = useCallback(async () => {
    if (!navigator.onLine) {
      setNetworkOnline(false);
      return false;
    }
    if (networkCheckInProgress.current) return false;

    networkCheckInProgress.current = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(`${API_URL}/health/ready`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const reachable = response.ok;
      setNetworkOnline(reachable);
      return reachable;
    } catch {
      setNetworkOnline(false);
      return false;
    } finally {
      window.clearTimeout(timeout);
      networkCheckInProgress.current = false;
    }
  }, []);

  const syncOfflineAttendance = useCallback(async (apiReachable = false) => {
    const currentUser = auth.currentUser;
    if (!currentUser || !navigator.onLine || offlineSyncInProgress.current) return;
    if (!apiReachable && !(await checkApiConnection())) return;
    const uid = currentUser.uid;
    if (auth.currentUser?.uid !== uid) return;
    const queued = readOfflineAttendance(uid);
    setOfflineAttendance(queued);
    if (!queued.length) {
      setOfflineSyncError('');
      return;
    }

    offlineSyncInProgress.current = true;
    try {
      for (const event of queued) {
        if (!navigator.onLine || auth.currentUser?.uid !== uid) break;
        const token = await currentUser.getIdToken();
        const response = await fetch(`${API_URL}/attendance/record`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            studentId: event.studentId,
            period: event.period,
            scannedAt: event.scannedAt,
            offlineEventId: event.eventId,
          }),
        });
        const result = await response.json().catch(() => ({}));

        if (response.status === 409 && result.duplicate === true) {
          const remaining = removeOfflineAttendance(uid, event.eventId);
          setOfflineAttendance(remaining);
          setOfflineSyncError('');
          window.dispatchEvent(new CustomEvent(OFFLINE_ATTENDANCE_SYNCED_EVENT, {
            detail: { eventId: event.eventId, duplicate: true },
          }));
          continue;
        }
        if (!response.ok || !result.recorded) {
          throw new Error(result.error || `Offline sync failed (${response.status}).`);
        }

        const attendanceRecord = {
          ...result,
          status: result.arrivalStatus || result.status,
          sectionId: result.sectionId || '',
        };
        setData((current) => ({
          ...current,
          attendance: [
            ...current.attendance.filter((record) => record.id !== attendanceRecord.id),
            attendanceRecord,
          ],
        }));
        const remaining = removeOfflineAttendance(uid, event.eventId);
        setOfflineAttendance(remaining);
        setOfflineSyncError('');
        window.dispatchEvent(new CustomEvent(OFFLINE_ATTENDANCE_SYNCED_EVENT, {
          detail: { eventId: event.eventId, record: attendanceRecord },
        }));
      }
    } catch (syncError) {
      if (syncError?.name === 'TypeError' || /network|fetch failed|load failed/i.test(syncError?.message || '')) setNetworkOnline(false);
      setOfflineSyncError(syncError.message || 'Attendance sync is waiting to retry.');
    } finally {
      offlineSyncInProgress.current = false;
    }
  }, [checkApiConnection]);

  useEffect(() => {
    const handleQueueChange = (event) => {
      if (event.detail?.uid === auth.currentUser?.uid) refreshOfflineAttendance(event.detail.uid);
    };
    const handleStorageChange = () => refreshOfflineAttendance();
    window.addEventListener(OFFLINE_ATTENDANCE_QUEUE_EVENT, handleQueueChange);
    window.addEventListener('storage', handleStorageChange);
    return () => {
      window.removeEventListener(OFFLINE_ATTENDANCE_QUEUE_EVENT, handleQueueChange);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [refreshOfflineAttendance]);

  useEffect(() => {
    let active = true;
    const checkAndSync = async () => {
      if (!navigator.onLine) {
        setNetworkOnline(false);
        return;
      }
      const reachable = await checkApiConnection();
      if (active && reachable) await syncOfflineAttendance(true);
    };
    const handleOffline = () => setNetworkOnline(false);
    window.addEventListener('online', checkAndSync);
    window.addEventListener('offline', handleOffline);
    checkAndSync();
    const retryTimer = window.setInterval(checkAndSync, OFFLINE_SYNC_RETRY_MS);
    return () => {
      active = false;
      window.removeEventListener('online', checkAndSync);
      window.removeEventListener('offline', handleOffline);
      window.clearInterval(retryTimer);
    };
  }, [checkApiConnection, syncOfflineAttendance]);

  useEffect(() => {
    let disposeUserData = () => {};
    let authRequestId = 0;
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
    const currentRequest = ++authRequestId;
    disposeUserData();
    disposeUserData = () => {};
    refreshOfflineAttendance(currentUser?.uid);
    setOfflineSyncError('');
    if (!currentUser) {
      setData({ students: [], attendance: [], sections: [], teachers: [], parentContacts: [], smsLogs: [], auditLogs: [] });
      setLoading(false);
      setError('');
      setStaffDataError('');
      return;
    }

    try {
      const tokenResult = await currentUser.getIdTokenResult();
      if (currentRequest !== authRequestId) return;
      let profileRole = '';
      try {
        const profileSnapshot = await getDoc(doc(db, 'users', currentUser.uid));
        profileRole = profileSnapshot.exists() ? profileSnapshot.data()?.role || '' : '';
      } catch {
        profileRole = '';
      }
      if (currentRequest !== authRequestId) return;
      const isAdmin = tokenResult.claims.admin === true || profileRole === 'admin';
      const isTeacher = tokenResult.claims.teacher === true || profileRole === 'teacher';
      if (isAdmin || isTeacher) syncOfflineAttendance();
      if (isTeacher && !isAdmin) {
        setData({ students: [], attendance: [], sections: [], teachers: [], parentContacts: [], smsLogs: [], auditLogs: [] });
        setError('');
        setStaffDataError('');
        let cancelled = false;
        const loadTeacherData = async () => {
          try {
            const [studentResult, attendanceResult] = await Promise.all([
              staffApiGet('/students'),
              staffApiGet('/attendance'),
            ]);
            if (cancelled) return;
            setData((current) => ({
              ...current,
              students: studentResult.students || [],
              attendance: attendanceResult.attendance || [],
            }));
            setError('');
          } catch (requestError) {
            if (!cancelled) setError(requestError.message || 'Unable to load assigned-section records.');
          } finally {
            if (!cancelled) setLoading(false);
          }
        };
        loadTeacherData();
        const refreshTimer = window.setInterval(loadTeacherData, 60000);
        disposeUserData = () => {
          cancelled = true;
          window.clearInterval(refreshTimer);
        };
        return;
      }
      if (!isAdmin) {
        setData({ students: [], attendance: [], sections: [], teachers: [], parentContacts: [], smsLogs: [], auditLogs: [] });
        setLoading(false);
        setError('');
        setStaffDataError('');
        return;
      }
    } catch (tokenError) {
      if (currentRequest !== authRequestId) return;
      setError(tokenError.message || 'Unable to verify account role.');
      setLoading(false);
      return;
    }

    let students = [];
    let attendance = [];
    let cancelled = false;
    const update = () => {
      if (!cancelled) setData((current) => ({ ...current, students, attendance }));
    };
    const handleError = (snapshotError) => {
      if (cancelled) return;
      setError(snapshotError.message || 'Unable to load live attendance data.');
      setLoading(false);
    };
    const unsubscribeStudents = onSnapshot(collection(db, 'students'), (snapshot) => {
      students = snapshot.docs.map(normalizeRecord);
      update();
      setLoading(false);
    }, handleError);
    const unsubscribeAttendance = onSnapshot(collection(db, 'attendance'), (snapshot) => {
      attendance = snapshot.docs.map(normalizeRecord);
      update();
    }, handleError);

    let staffRefresh;
    async function loadStaffData() {
      try {
        const tokenResult = await currentUser.getIdTokenResult();
        if (tokenResult.claims.admin !== true) return;
        const endpoints = [['sections', '/admin/sections'], ['teachers', '/admin/teachers'], ['parentContacts', '/parent-contacts'], ['smsLogs', '/sms-logs'], ['auditLogs', '/admin/audit-logs']];
        const results = await Promise.all(endpoints.map(async ([key, path]) => {
          try {
            const record = await fetchWithAuth(path, {}, { forceRefresh: false });
            return { key, value: record[key] || record.contacts || record.logs || [] };
          } catch (requestError) {
            const reason = requestError?.name === 'TypeError'
              ? 'network/CORS failure'
              : requestError?.message || 'request failed';
            return { key, error: reason };
          }
        }));
        if (cancelled) return;

        const successfulResults = results.filter((result) => 'value' in result);
        if (successfulResults.length) {
          setData((current) => ({
            ...current,
            ...Object.fromEntries(successfulResults.map(({ key, value }) => [key, value])),
          }));
        }

        const failedResults = results.filter((result) => result.error);
        setStaffDataError(failedResults.length
          ? failedResults.map(({ key, error: reason }) => `${key}: ${reason}`).join('; ')
          : '');
      } catch (requestError) {
        if (!cancelled) {
          setStaffDataError(requestError?.name === 'TypeError'
            ? 'Unable to retrieve the Firebase sign-in token.'
            : requestError.message || 'Unable to load administrative data.');
        }
      }
    }
    loadStaffData();
    staffRefresh = window.setInterval(loadStaffData, STAFF_DATA_REFRESH_MS);
    disposeUserData = () => {
      cancelled = true;
      if (staffRefresh) window.clearInterval(staffRefresh);
      unsubscribeStudents();
      unsubscribeAttendance();
    };
    });
    return () => {
      authRequestId += 1;
      disposeUserData();
      unsubscribe();
    };
  }, [refreshOfflineAttendance, syncOfflineAttendance]);

  async function recordAttendance(student, period, scanInfo = {}) {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Firebase authentication required.');
    const offlineEvent = makeOfflineAttendanceEvent(student, period, scanInfo);
    const queueForSync = () => {
      queueOfflineAttendance(offlineEvent);
      if (navigator.onLine) window.setTimeout(() => syncOfflineAttendance(), 0);
      return { pendingSync: true, offlineEventId: offlineEvent.eventId, studentId: student.id, period };
    };
    if (!navigator.onLine) return queueForSync();

    let response;
    try {
      const token = await currentUser.getIdToken();
      response = await fetch(`${API_URL}/attendance/record`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ qrValue: student.qrValue || student.qrUuid || student.studentCode || student.code || student.id, period }),
      });
    } catch (requestError) {
      if (requestError.name === 'TypeError') return queueForSync();
      throw requestError;
    }
    if (!response.ok && (response.status === 408 || response.status === 429 || response.status >= 500)) return queueForSync();
    const result = await readApiResponse(response);
    if (result.recorded) {
      const attendanceRecord = {
        ...result,
        status: result.arrivalStatus || result.status,
        sectionId: result.sectionId || student.sectionId || student.section || '',
      };
      setData((current) => ({
        ...current,
        attendance: [
          ...current.attendance.filter((record) => record.id !== attendanceRecord.id),
          attendanceRecord,
        ],
      }));
    }
    return result;
  }

  async function recordExcusedAttendance(studentId, period, reason = '') {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Firebase authentication required.');
    const token = await currentUser.getIdToken();
    const response = await fetch(`${API_URL}/attendance/excuse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ studentId, period, reason }),
    });
    const result = await readApiResponse(response);
    if (result.recorded) {
      setData((current) => ({
        ...current,
        attendance: [
          ...current.attendance.filter((record) => record.id !== result.id),
          result,
        ],
      }));
    }
    return result;
  }

  async function uploadStudentPhoto(studentId, photoFile) {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Firebase authentication required.');
    const token = await currentUser.getIdToken(true);
    const imageBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(photoFile);
    });
    const response = await fetch(`${API_URL}/admin/upload-student-photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ studentId, imageBase64, contentType: photoFile.type }),
    });
    const result = await readApiResponse(response);
    return result.photoUrl;
  }

  async function uploadAccountPhoto(photoFile) {
    if (!(photoFile instanceof File)) throw new Error('Choose a profile photo first.');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(photoFile.type)) {
      throw new Error('Choose a JPG, PNG, or WebP image.');
    }
    if (photoFile.size > 7 * 1024 * 1024) throw new Error('Profile photos must be smaller than 7 MB.');

    const imageBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(photoFile);
    });
    const result = await adminRequest('/admin/upload-profile-photo', 'POST', {
      imageBase64,
      contentType: photoFile.type,
    });
    return result.photoUrl;
  }

  async function adminRequest(path, method, payload) {
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) throw new Error('Firebase authentication required.');
      const token = await currentUser.getIdToken();
      const response = await fetch(`${API_URL}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      return await readApiResponse(response);
    } catch (requestError) {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('school-app:notification', {
          detail: {
            type: 'error',
            title: 'Changes not saved',
            message: 'We could not complete that request. Please try again.',
            details: requestError?.message || '',
          },
        }));
      }
      throw requestError;
    }
  }

  async function saveStudent(student, photoFile) {
    const photoUrl = photoFile ? await uploadStudentPhoto(student.id, photoFile) : student.photoUrl;
    let updatedStudent = { ...student, ...(photoUrl ? { photoUrl } : {}) };
    const existingStudent = data.students.find((record) => record.id === updatedStudent.id);
    const existingParentContact = data.parentContacts.find((contact) => contact.studentId === updatedStudent.id);
    if (!updatedStudent.qrValue && !updatedStudent.qrUuid) {
      await setDoc(doc(db, 'students', updatedStudent.id), updatedStudent, { merge: true });
      const qr = await adminRequest('/qr/generate', 'POST', {
        studentId: updatedStudent.id,
        studentCode: updatedStudent.studentCode || updatedStudent.code || updatedStudent.id,
        sectionId: updatedStudent.sectionId || updatedStudent.section || '',
      });
      updatedStudent = { ...updatedStudent, qrValue: qr.qrContent, qrUuid: qr.qrUuid };
    }
    await setDoc(doc(db, 'students', updatedStudent.id), updatedStudent, { merge: true });
    const previousParentName = existingParentContact?.parentName || existingStudent?.parentName || '';
    const previousParentPhone = normalizePhilippinePhone(existingParentContact?.parentPhone || existingStudent?.parentPhone || '');
    const nextParentName = updatedStudent.parentName?.trim() || '';
    const nextParentPhone = normalizePhilippinePhone(updatedStudent.parentPhone || '');
    const parentContactChanged = !existingStudent
      || nextParentName !== previousParentName.trim()
      || nextParentPhone !== previousParentPhone;
    if (parentContactChanged && nextParentName && nextParentPhone) {
      await adminRequest('/parent-contacts', 'POST', { studentId: updatedStudent.id, parentName: updatedStudent.parentName, parentPhone: updatedStudent.parentPhone });
    }
    return updatedStudent;
  }

  const deleteStudent = async (id) => {
    const result = await adminRequest(`/admin/students/${encodeURIComponent(id)}`, 'DELETE');
    setData((current) => ({
      ...current,
      students: current.students.filter((student) => student.id !== id),
      parentContacts: current.parentContacts.filter((contact) => contact.studentId !== id),
    }));
    return result;
  };

  const saveSection = async (section) => {
    const result = await adminRequest('/admin/sections', 'POST', { action: 'save', ...section });
    if (result.section) setData((current) => ({ ...current, sections: [...current.sections.filter((item) => item.id !== (result.sectionId || section.id)), { id: result.sectionId || section.id, ...result.section }] }));
    return result;
  };
  const saveTeacher = async (teacher) => {
    const payload = { action: 'save', ...teacher };
    if (!teacher.id && !teacher.uid) payload.uid = crypto.randomUUID();
    const result = await adminRequest('/admin/teachers', 'POST', payload);
    if (result.teacher) {
      const savedTeacher = { ...result.teacher, id: result.teacher.id || teacher.id || result.teacher.uid };
      setData((current) => ({
        ...current,
        teachers: [...current.teachers.filter((item) => item.id !== savedTeacher.id), savedTeacher],
      }));
    }
    return result;
  };
  const saveParentContact = async (contact) => {
    const result = await adminRequest('/parent-contacts', 'POST', contact);
    if (result.contact) setData((current) => ({ ...current, parentContacts: [...current.parentContacts.filter((item) => item.id !== result.contactId), { id: result.contactId, ...result.contact }] }));
    return result;
  };
  const deleteParentContact = async (contactId) => {
    const result = await adminRequest(`/parent-contacts/${contactId}`, 'DELETE');
    setData((current) => ({ ...current, parentContacts: current.parentContacts.filter((item) => item.id !== contactId) }));
    return result;
  };
  const deleteSection = async (id) => {
    const result = await adminRequest(`/admin/sections/${encodeURIComponent(id)}`, 'DELETE');
    setData((current) => ({ ...current, sections: current.sections.filter((section) => section.id !== id) }));
    return result;
  };
  const deleteTeacher = async (id) => {
    const result = await adminRequest(`/admin/teachers/${encodeURIComponent(id)}`, 'DELETE');
    setData((current) => ({
      ...current,
      teachers: current.teachers.filter((teacher) => teacher.id !== id && teacher.uid !== id),
    }));
    return result;
  };
  const retrySmsLog = async (logId) => {
    const sourceLog = data.smsLogs.find((log) => log.id === logId);
    const result = await adminRequest(`/admin/sms-logs/${encodeURIComponent(logId)}/retry`, 'POST', {});
    const retryLog = {
      id: result.retryLogId,
      retryOf: logId,
      studentId: sourceLog?.studentId || '',
      attendanceId: sourceLog?.attendanceId || '',
      period: sourceLog?.period || '',
      phone: sourceLog?.phone || '',
      message: sourceLog?.message || '',
      status: result.status || 'failed',
      provider: sourceLog?.provider || '',
      mode: result.mode || '',
      reason: result.reason || '',
      createdAt: new Date().toISOString(),
      manual: sourceLog?.manual === true,
    };
    setData((current) => ({ ...current, smsLogs: [retryLog, ...current.smsLogs] }));
    return result;
  };
  const saveAttendanceSettings = (cutoff) => adminRequest('/admin/settings/attendance', 'POST', { cutoff });
  const saveSmsTemplates = async ({ present, late, absent }) => adminRequest('/admin/settings/sms-templates', 'POST', { present, late, absent });
  const saveSmsRuntime = async ({ mode, disabled, dailyCapPerStudent }) => adminRequest('/admin/settings/sms-runtime', 'POST', { mode, disabled, dailyCapPerStudent });
  async function generateStudentQr(student) {
    const result = await adminRequest('/qr/generate', 'POST', {
      studentId: student.id,
      studentCode: student.studentCode || student.code || student.id,
      sectionId: student.sectionId || student.section || '',
    });
    const updated = { ...student, qrValue: result.qrContent, qrUuid: result.qrUuid };
    await setDoc(doc(db, 'students', student.id), updated, { merge: true });
    return updated;
  }

  return <DataContext.Provider value={{ ...data, loading, error, staffDataError, offlineAttendance, pendingAttendanceCount: offlineAttendance.length, offlineSyncError, networkOnline, today: todayKey(), recordAttendance, recordExcusedAttendance, saveStudent, deleteStudent, uploadAccountPhoto, generateStudentQr, saveSection, saveTeacher, saveParentContact, deleteParentContact, deleteSection, deleteTeacher, retrySmsLog, saveAttendanceSettings, saveSmsTemplates, saveSmsRuntime }}>{children}</DataContext.Provider>;
}

export function useData() {
  const context = useContext(DataContext);
  if (!context) throw new Error('useData must be used within DataProvider');
  return context;
}
````

## src/context/ThemeContext.jsx

**Program name:** ThemeContext
**Description:** Loads and updates the saved application theme preference.
**Called by:** `src/App.jsx`, `src/components/AccountModal.jsx`, `src/pages/Settings.jsx`
**Tables used:** Firestore collections directly referenced: settings.

```` jsx
import { createContext, useContext, useEffect, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';

const ThemeContext = createContext(null);
const THEME_REF = doc(db, 'settings', 'theme');
const VALID_THEMES = ['light', 'dark'];
const DEFAULT_THEME = 'light';
const LOCAL_THEME_KEY = 'lnhs-theme-preference';

function readLocalTheme() {
  try {
    const savedTheme = window.localStorage.getItem(LOCAL_THEME_KEY);
    return VALID_THEMES.includes(savedTheme) ? savedTheme : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(readLocalTheme);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const unsubscribe = onSnapshot(
      THEME_REF,
      (snapshot) => {
        const value = snapshot.exists() ? snapshot.data()?.name : null;
        setThemeState(VALID_THEMES.includes(value) ? value : readLocalTheme());
        setReady(true);
      },
      (error) => {
        console.warn('Theme sync failed, keeping local preference:', error?.message);
        setThemeState(readLocalTheme());
        setReady(true);
      },
    );

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (ready) document.documentElement.dataset.theme = theme;
  }, [theme, ready]);

  const setTheme = async (next) => {
    if (!VALID_THEMES.includes(next)) return;

    setThemeState(next);
    document.documentElement.dataset.theme = next;
    try {
      window.localStorage.setItem(LOCAL_THEME_KEY, next);
    } catch {
      console.warn('Unable to persist the local theme preference.');
    }

    try {
      await setDoc(THEME_REF, { name: next }, { merge: true });
      return true;
    } catch (error) {
      console.warn('Failed to persist theme:', error?.message);
      return false;
    }
  };

  return (
    <ThemeContext.Provider value={{
      theme,
      setTheme,
      ready,
      darkMode: theme === 'dark',
      toggleDarkMode: () => setTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'dark' : 'light'),
    }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}
````

## src/firebase.js

**Program name:** firebase
**Description:** Initializes the Firebase client and exports Authentication and Firestore instances.
**Called by:** `src/context/AuthContext.jsx`, `src/context/DataContext.jsx`, `src/context/ThemeContext.jsx`, `src/pages/Scanner.jsx`
**Tables used:** None directly referenced.

```` javascript
import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
````

## src/index.css

**Program name:** index
**Description:** Defines presentation styles for index.
**Called by:** `src/main.jsx`
**Tables used:** None directly referenced.

```` css
/*
  LNHS ATTENDANCE MONITORING SYSTEM - Design System
  Institutional / DepEd style - light + dark only, no galaxy
*/

@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Work+Sans:wght@400;500;600;700&display=swap');
@import 'tailwindcss';
@import './styles/tokens.css';

/* Base reset */
*, *::before, *::after { box-sizing: border-box; }
html, body, #root { width: 100%; min-width: 0; min-height: 100%; }
html {
  font-family: var(--font);
  font-size: var(--fs-base);
  line-height: 1.5;
  color: var(--text-secondary);
  background: var(--bg);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
body { margin: 0; overflow-x: hidden; background: var(--bg); color: var(--text-secondary); }
h1, h2, h3, h4, h5, h6 { font-family: inherit; font-weight: 600; margin: 0; color: var(--text-primary); line-height: 1.25; }
button, input, select, textarea { font-family: inherit; font-size: inherit; color: inherit; }
.font-mono, .mono { font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace; }
input[type='password']::-ms-reveal,
input[type='password']::-ms-clear { display: none; }
input[type='password']::-webkit-credentials-auto-fill-button,
input[type='password']::-webkit-textfield-decoration-container { display: none !important; visibility: hidden; pointer-events: none; }

/* === Login page (banner hero) === */
/* Scrollbar */
* { scrollbar-width: thin; scrollbar-color: var(--border-strong) transparent; }
::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 4px; }
::-webkit-scrollbar-thumb:hover { background: var(--text-muted); }

/* Page structure */
.layout-main, .layout-page, .card, .grid, .flex { min-width: 0; }
.layout-main { overflow-x: hidden; }
.layout-page { position: relative; overflow-x: hidden; overflow-y: auto; padding: 20px; scroll-padding-top: 60px; background: var(--bg-page); }
.overflow-x-auto { width: 100%; max-width: 100%; min-width: 0; overflow-x: auto; overflow-y: hidden; -webkit-overflow-scrolling: touch; }

/* Shared dialogs */
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow-y: auto;
  padding: 20px;
  background: rgba(5, 12, 24, .68);
  -webkit-backdrop-filter: blur(2px);
  backdrop-filter: blur(2px);
}
.modal {
  display: flex;
  width: min(100%, 560px);
  max-height: min(90vh, 900px);
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  background: var(--surface);
  color: var(--text-secondary);
  box-shadow: var(--shadow-modal);
}
.modal-header,
.modal-footer { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: .75rem; padding: .9rem 1rem; }
.modal-header { border-bottom: 1px solid var(--border); }
.modal-title { color: var(--text-primary); font-size: .95rem; font-weight: 700; }
.modal-body { min-height: 0; overflow-y: auto; padding: 1rem; }
.modal-footer { justify-content: flex-end; border-top: 1px solid var(--border); background: var(--surface-alt); }
.parent-search .field-input { padding-left: 2.5rem; }

/* Page header */
.page-title { font-family: inherit; font-weight: 600; font-size: 1.25rem; color: var(--text-main); line-height: 1.25; }
.page-sub { color: var(--text-muted); font-size: .82rem; margin-top: 2px; }

/* === Page cover === */
.page-cover {
  position: relative;
  isolation: isolate;
  min-height: 172px;
  margin: -20px -20px 1rem;
  overflow: hidden;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.page-cover__bg,
.page-cover__overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.page-cover__bg {
  z-index: 0;
  background-size: cover;
  background-position: center 54%;
}
.page-cover__overlay {
  z-index: 1;
  background: linear-gradient(90deg, rgba(10, 22, 40, .9) 0%, rgba(10, 22, 40, .72) 42%, rgba(10, 22, 40, .22) 70%, rgba(10, 22, 40, .04) 100%);
}
.page-cover__bg,
.page-cover__overlay,
.page-cover__accent {
  -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 calc(100% - 24px), transparent 100%);
  mask-image: linear-gradient(to bottom, #000 0%, #000 calc(100% - 24px), transparent 100%);
}
.page-cover__accent {
  position: absolute;
  background: linear-gradient(135deg, #C9A227 0%, #D9A833 100%);
  pointer-events: none;
  z-index: 2;
}
.page-cover__accent--top-right {
  top: 0;
  right: 0;
  width: 200px;
  height: 200px;
  clip-path: polygon(75% 0, 100% 0, 100% 100%, 25% 100%);
  opacity: .6;
}
.page-cover__accent--bottom-left {
  bottom: 0;
  left: 0;
  width: 160px;
  height: 80px;
  clip-path: polygon(0 0, 100% 100%, 0 100%);
  opacity: .58;
}
.page-cover__content {
  position: relative;
  z-index: 3;
  display: flex;
  min-height: 172px;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
  padding: 1.65rem 1.75rem;
}
.page-cover__text { min-width: 0; max-width: 48rem; }
.page-cover__eyebrow {
  margin-bottom: .35rem;
  color: rgba(255, 255, 255, .76);
  font-size: .7rem;
  font-weight: 600;
  line-height: 1.4;
  text-transform: uppercase;
}
.page-cover__title {
  margin: 0;
  color: #fff;
  font-family: var(--font-display);
  font-size: 2rem;
  font-weight: 700;
  line-height: 1.15;
}
.page-cover__subtitle {
  max-width: 42rem;
  margin: .4rem 0 0;
  color: rgba(255, 255, 255, .82);
  font-size: .82rem;
  line-height: 1.5;
}
.page-cover__actions {
  display: flex;
  flex: 0 1 auto;
  align-items: center;
  justify-content: flex-end;
  gap: .5rem;
  flex-wrap: wrap;
}
.page-cover__actions .status-pill {
  display: inline-flex;
  min-height: 32px;
  align-items: center;
  gap: .4rem;
  padding: .35rem .65rem;
  border: 1px solid rgba(255, 255, 255, .3);
  border-radius: var(--r-md);
  background: rgba(10, 22, 40, .68);
  color: #fff;
  font-size: var(--fs-xs);
  font-weight: 600;
  white-space: nowrap;
}
.page-cover__actions .status-pill--ok { border-color: rgba(134, 239, 172, .55); background: rgba(20, 83, 45, .78); color: #f0fdf4; }
.page-cover__actions .status-pill--err { border-color: rgba(252, 165, 165, .6); background: rgba(127, 29, 29, .82); color: #fff; }
.dashboard-page .page-cover { margin-bottom: 0; }
@media (max-width: 900px) {
  .page-cover__content { min-height: 140px; align-items: flex-start; flex-direction: column; padding: 1.25rem 1.5rem; }
  .page-cover__title { font-size: 1.375rem; }
  .page-cover__subtitle { font-size: .78rem; }
  .page-cover__actions { width: 100%; justify-content: flex-start; }
}
@media (max-width: 768px) {
  .page-cover__accent--top-right {
    width: 120px;
    height: 120px;
  }
  .page-cover__accent--bottom-left {
    width: 100px;
    height: 45px;
  }
}

/* === Admin data tables === */
.data-table thead th {
  padding: 14px 16px;
  border-bottom: 0;
  background: var(--navy-900);
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0;
}
.data-table tbody td {
  padding: 14px 16px;
  border-bottom: 1px solid var(--border-light);
  background: var(--surface);
}
.data-table tbody tr:last-child td { border-bottom: 0; }
.data-table thead th.sortable { padding: 0; }
.table-sort-button {
  display: flex;
  width: 100%;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  gap: .45rem;
  padding: 12px 16px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  letter-spacing: 0;
  text-align: left;
  text-transform: inherit;
  cursor: pointer;
}
.table-sort-button:hover { background: rgba(255, 255, 255, .08); }
.table-sort-button .sort-icon { flex: 0 0 auto; color: rgba(255, 255, 255, .48); }
.data-table th.is-sorted .sort-icon { color: #fff; }
.pill-strand,
.pill-status,
.badge-strand {
  display: inline-block;
  min-height: 24px;
  align-items: center;
  gap: .4rem;
  padding: 3px 10px;
  border: 1px solid var(--border-light);
  border-radius: 6px;
  background: var(--surface-alt);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
}
.pill-strand[data-strand="STEM"],
.badge-strand[data-strand="STEM"] {
  background: #e3eaf5;
  color: #1a3050;
  border-color: #c4d0e0;
}
.pill-strand[data-strand="ABM"],
.badge-strand[data-strand="ABM"] {
  background: #dff0ed;
  color: #1a6b66;
  border-color: #b8dcd7;
}
.pill-strand[data-strand="HUMSS"],
.badge-strand[data-strand="HUMSS"] {
  background: #f5ede0;
  color: #9e7a3a;
  border-color: #e6d4b8;
}
.pill-strand[data-strand="GAS"],
.badge-strand[data-strand="GAS"] {
  background: #ede8f5;
  color: #5a3d8a;
  border-color: #d4c8e6;
}
.pill-strand[data-strand="TVL"],
.pill-strand[data-strand="Sports"],
.badge-strand[data-strand="TVL"],
.badge-strand[data-strand="Sports"] {
  background: #f5e8e6;
  color: #b84a42;
  border-color: #e6c4c0;
}
.badge-strand:not([data-strand]),
.badge-strand[data-strand=""],
.pill-strand:not([data-strand]),
.pill-strand[data-strand=""] {
  background: var(--neutral-bg);
  color: var(--text-muted);
  border-color: var(--border);
}
.pill-status::before { width: 7px; height: 7px; flex: 0 0 auto; border-radius: 50%; background: var(--neutral); content: ''; }
.pill-status--active::before,
.pill-status--approved::before,
.pill-status--enabled::before { background: var(--positive); }
.pill-status--inactive::before,
.pill-status--pending::before { background: var(--text-light); }
.row-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 6px; }
.data-table tbody .row-actions .btn {
  min-height: 28px;
  padding: 5px 9px;
  border-width: 1px;
  border-radius: var(--r-sm);
  font-size: 11px;
  line-height: 1.2;
  white-space: nowrap;
}
.data-table tbody .row-actions .btn svg { width: 12px; height: 12px; }
.data-table tbody .row-actions .table-action--edit,
.data-table tbody .row-actions .table-action--preview,
.data-table tbody .row-actions .table-action--export { border-color: var(--info-border); background: var(--surface); color: var(--info); }
.data-table tbody .row-actions .table-action--edit:hover,
.data-table tbody .row-actions .table-action--preview:hover,
.data-table tbody .row-actions .table-action--export:hover { background: var(--info-bg); }
.data-table tbody .row-actions .table-action--delete,
.data-table tbody .row-actions .table-action--remove { border-color: var(--danger-border); background: var(--surface); color: var(--danger); }
.data-table tbody .row-actions .table-action--delete:hover,
.data-table tbody .row-actions .table-action--remove:hover { background: var(--danger-bg); }
.data-table tbody .row-actions .table-action--approve,
.data-table tbody .row-actions .table-action--retry { border-color: var(--positive-border); background: var(--surface); color: var(--positive); }
.data-table tbody .row-actions .table-action--approve:hover,
.data-table tbody .row-actions .table-action--retry:hover { background: var(--positive-bg); }
.pagination-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: .75rem 1rem;
  border-top: 1px solid var(--border);
  background: var(--surface);
}
.pagination-info { color: var(--text-muted); font-size: var(--fs-sm); }
.pagination-controls { display: flex; align-items: center; gap: .35rem; flex-wrap: wrap; }
.pagination-btn {
  display: inline-grid;
  min-width: 30px;
  min-height: 30px;
  place-items: center;
  padding: 0 .5rem;
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  background: var(--surface);
  color: var(--text-secondary);
  font-size: var(--fs-sm);
  cursor: pointer;
}
.pagination-btn[aria-current="page"] { border-color: var(--navy-900); background: var(--navy-900); color: #fff; }
.pagination-btn:disabled { background: var(--surface-alt); color: var(--text-light); cursor: not-allowed; }
.pagination-btn:focus-visible { outline: 2px solid var(--navy-500); outline-offset: 2px; }
@media (max-width: 640px) {
  .data-table thead th { padding: 11px 12px; }
  .table-sort-button { min-height: 40px; padding: 10px 12px; }
  .data-table tbody td { padding: 11px 12px; }
  .pagination-bar { align-items: flex-start; flex-direction: column; }
}

/* Cards */
.card { background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius); }
.card-header { display: flex; align-items: center; justify-content: space-between; gap: .75rem; padding: .75rem 1rem; border-bottom: 1px solid var(--border); background: var(--bg-hover); }
.card-title { font-family: inherit; font-weight: 600; font-size: .875rem; color: var(--text-main); }
.card-body { padding: 1rem; }

/* Buttons */
.btn, .btn-solid {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-sm);
  padding: var(--sp-sm) var(--sp-xl);
  border-radius: var(--r-md);
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-secondary);
  font-family: inherit;
  font-size: var(--fs-sm);
  font-weight: 500;
  line-height: 1.4;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  transition: background .12s ease, border-color .12s ease, color .12s ease;
}
.btn:hover, .btn-solid:hover { background: var(--surface-alt); border-color: var(--border-strong); }
.btn:active, .btn-solid:active { background: var(--neutral-bg); }
.btn:focus-visible, .btn-solid:focus-visible { outline: 2px solid var(--navy-500); outline-offset: 1px; }
.btn-primary, .btn-dark, .btn-solid.btn-primary, .btn-solid.btn-dark { background: var(--navy-900); color: #fff; border-color: var(--navy-900); }
.btn-primary:hover, .btn-dark:hover, .btn-solid.btn-primary:hover, .btn-solid.btn-dark:hover { background: var(--navy-800); border-color: var(--navy-800); color: #fff; }
.btn-secondary, .btn-ghost, .btn-success, .btn-solid.btn-secondary, .btn-solid.btn-ghost, .btn-solid.btn-success { background: var(--surface); color: var(--text-secondary); border-color: var(--border); }
.btn-secondary:hover, .btn-ghost:hover, .btn-success:hover, .btn-solid.btn-secondary:hover, .btn-solid.btn-ghost:hover, .btn-solid.btn-success:hover { background: var(--surface-alt); border-color: var(--border-strong); color: var(--text-primary); }
.btn-outline, .btn-gold, .btn-solid.btn-outline, .btn-solid.btn-gold { background: transparent; color: var(--text-secondary); border-color: var(--border); }
.btn-outline:hover, .btn-gold:hover, .btn-solid.btn-outline:hover, .btn-solid.btn-gold:hover { background: var(--surface-alt); border-color: var(--border-strong); }
.btn-destructive, .btn-danger, .btn-solid.btn-destructive, .btn-solid.btn-danger { background: var(--danger); color: #fff; border-color: var(--danger); }
.btn-destructive:hover, .btn-danger:hover, .btn-solid.btn-destructive:hover, .btn-solid.btn-danger:hover { background: #a63d36; border-color: #a63d36; color: #fff; }
.btn:disabled, .btn-solid:disabled { opacity: .5; cursor: not-allowed; pointer-events: none; }
.btn-loading { opacity: .6; pointer-events: none; }
.btn-sm { padding: 6px 12px; font-size: var(--fs-xs); }
.btn-lg { padding: 10px 22px; font-size: var(--fs-md); }
.btn-icon { padding: 6px 8px; }

/* Form fields */
.field-label { display: block; margin-bottom: .3rem; font-family: inherit; font-weight: 500; font-size: .78rem; color: var(--text-sub); }
.field-label .req { color: var(--red-600); margin-left: 2px; }
.field-input { width: 100%; padding: .4rem .65rem; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg-card); color: var(--text-main); font-family: inherit; font-size: .85rem; line-height: 1.4; outline: none; transition: border-color .12s ease, box-shadow .12s ease; }
.field-input:hover { border-color: var(--border-strong); }
.field-input:focus { border-color: var(--navy-700); box-shadow: 0 0 0 3px rgba(30, 73, 118, .15); }
.field-input.error { border-color: var(--red-600); background: var(--red-50); }
.field-input.error:focus { box-shadow: 0 0 0 3px rgba(185, 28, 28, .15); }
.field-input::placeholder { color: var(--text-muted); }
.field-input:disabled { background: var(--bg-hover); color: var(--text-muted); cursor: not-allowed; }
.field-hint { margin-top: .25rem; font-size: .72rem; color: var(--text-muted); }
.field-error { margin-top: .25rem; font-size: .72rem; color: var(--red-700); font-weight: 500; }
select.field-input { padding-right: 1.75rem; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 10 10'%3E%3Cpath fill='%2357606a' d='M5 7L1 3h8z'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right .65rem center; appearance: none; -webkit-appearance: none; }
textarea.field-input { resize: vertical; min-height: 4rem; }

/* Data tables */
.data-table { width: 100%; border-collapse: collapse; font-size: .82rem; background: var(--bg-card); }
.data-table th { font-family: inherit; font-weight: 600; font-size: .72rem; text-transform: uppercase; letter-spacing: .04em; color: var(--text-sub); background: var(--bg-hover); border-bottom: 1px solid var(--border); padding: .5rem .75rem; text-align: left; white-space: nowrap; }
.data-table td { padding: .5rem .75rem; border-bottom: 1px solid var(--border-subtle); vertical-align: middle; font-size: .82rem; color: var(--text-main); }
.data-table tbody tr:hover td { background: var(--bg-hover); }
.data-table tbody tr:last-child td { border-bottom: none; }

/* Badges */
.badge { display: inline-flex; align-items: center; gap: .25rem; padding: .15em .55em; border-radius: var(--radius-sm); font-family: inherit; font-size: .7rem; font-weight: 600; letter-spacing: .02em; white-space: nowrap; line-height: 1.5; }
.badge-present, .badge-sent, .badge-active, .badge-approved { background: var(--green-100); color: var(--green-700); border: 1px solid transparent; }
.badge-late, .badge-pending { background: var(--amber-100); color: var(--amber-700); border: 1px solid transparent; }
.badge-absent, .badge-failed, .badge-inactive { background: var(--red-100); color: var(--red-700); border: 1px solid transparent; }
.badge-simulated { background: var(--bg-sunken); color: var(--text-sub); border: 1px solid var(--border); }
.badge-navy { background: var(--info-bg); color: var(--text-primary); border: 1px solid var(--info-border); }

/* Alerts */
.alert { display: flex; align-items: flex-start; gap: .5rem; padding: .65rem .85rem; border-radius: var(--radius-sm); font-size: .82rem; line-height: 1.5; }
.alert-error { background: var(--red-50); border: 1px solid var(--red-100); color: var(--red-700); }
.alert-warn { background: var(--amber-50); border: 1px solid var(--amber-100); color: var(--amber-700); }
.account-menu { background: var(--bg-card); color: var(--text-main); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow-menu); overflow: hidden; }
.account-menu__header { padding: .75rem .9rem; border-bottom: 1px solid var(--border); }
.account-menu__name { font-weight: 600; font-size: .85rem; color: var(--text-main); margin-bottom: 2px; }
.account-menu__email { font-size: .72rem; color: var(--text-muted); margin-bottom: .4rem; word-break: break-all; }
.account-menu__links { padding: .3rem; }
.account-menu-link { display: flex; align-items: center; gap: .5rem; width: 100%; padding: .45rem .6rem; border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent; color: var(--text-main); font-family: inherit; font-size: .82rem; font-weight: 500; text-align: left; cursor: pointer; transition: background .12s ease; }
.account-menu-link:hover { background: var(--bg-hover); }
.account-menu-link svg { color: var(--text-sub); flex-shrink: 0; }
.account-menu-link:hover svg { color: var(--text-main); }
.account-menu-link--danger { color: var(--red-700); }
.account-menu-link--danger:hover { background: var(--red-50); }
.account-menu-link--danger svg, .account-menu-link--danger:hover svg { color: var(--red-700); }
.account-menu-row { display: flex; align-items: center; gap: .5rem; padding: .35rem .5rem; border-bottom: 1px solid var(--border-subtle); margin-bottom: .3rem; }

/* Animations */
@keyframes fade-in { from { opacity: 0; } to { opacity: 1; } }
.animate-fade-in { animation: fade-in .15s ease-out both; }

/* Print */
@media print { .no-print { display: none !important; } }

.sf2-controls { display: grid; gap: 1rem; margin-bottom: 1.25rem; padding: 1rem 0; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
.sf2-controls__heading, .sf2-controls__footer, .sf2-preview-actions { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
.sf2-controls__heading h2 { margin: .15rem 0 0; color: var(--text-primary); font-size: 1.15rem; }
.sf2-eyebrow { margin: 0; color: var(--text-muted); font-size: .72rem; font-weight: 700; text-transform: uppercase; }
.sf2-control-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .75rem; }
.sf2-control-field { display: grid; gap: .35rem; min-width: 0; color: var(--text-secondary); font-size: .78rem; font-weight: 600; }
.sf2-controls__footer { flex-wrap: wrap; }
.sf2-preview { margin-top: 1.25rem; }
.sf2-preview-actions { margin-bottom: .5rem; }
.sf2-preview-actions__buttons { display: flex; flex-wrap: wrap; gap: .5rem; }
.sf2-internal-note { margin: 0 0 .75rem; color: var(--text-muted); font-size: .75rem; }
.sf2-scroll { overflow-x: auto; }
.sf2-print-root { min-width: 1120px; padding: 1rem; border: 1px solid var(--border); background: #fff; color: #17212b; font-family: Arial, sans-serif; }
.sf2-report-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; padding-bottom: .7rem; border-bottom: 2px solid #283845; }
.sf2-report-heading p { margin: 0 0 .2rem; font-size: .68rem; }
.sf2-report-heading h2 { margin: .2rem 0; font-size: 1.15rem; }
.sf2-report-heading strong { font-size: .72rem; }
.sf2-report-heading__month { font-weight: 700; text-align: right; }
.sf2-meta { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .35rem .7rem; padding: .7rem 0; }
.sf2-meta > div { display: flex; gap: .35rem; min-width: 0; font-size: .68rem; }
.sf2-meta span { flex: 0 0 auto; color: #586574; }
.sf2-meta strong { overflow-wrap: anywhere; }
.sf2-table-scroll { overflow: visible; }
.sf2-table { width: 100%; min-width: 1080px; border-collapse: collapse; table-layout: auto; }
.sf2-table th, .sf2-table td { min-width: 22px; padding: 3px 2px; border: 1px solid #59636d; color: #17212b; font-size: .62rem; line-height: 1.2; text-align: center; }
.sf2-table th { background: #edf1f4; font-weight: 700; }
.sf2-table th:first-child, .sf2-table td:first-child { min-width: 26px; }
.sf2-table th:nth-child(2), .sf2-table td:nth-child(2) { min-width: 70px; }
.sf2-table .sf2-learner-name { min-width: 180px; text-align: left; }
.sf2-total-row { background: #e8edf1; font-weight: 700; }
.sf2-legend { padding-top: .6rem; font-size: .67rem; }
.sf2-signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 3rem; padding-top: 2rem; }
.sf2-signatures > div { display: grid; gap: 1.5rem; text-align: center; }
.sf2-signatures strong { min-height: 1rem; border-bottom: 1px solid #59636d; }
.sf2-signatures span { font-size: .68rem; }

@page sf2-landscape { size: landscape; margin: 8mm; }
@media print {
  body.print-sf2 { page: sf2-landscape; }
  body.print-sf2 #root * { visibility: hidden !important; }
  body.print-sf2 #root .sf2-print-root,
  body.print-sf2 #root .sf2-print-root * { visibility: visible !important; }
  body.print-sf2 #root .sf2-print-root { position: absolute !important; top: 0; left: 0; width: 100% !important; min-width: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; box-shadow: none !important; }
  body.print-sf2 .sf2-scroll, body.print-sf2 .sf2-table-scroll { overflow: visible !important; }
  body.print-sf2 .sf2-table { min-width: 0 !important; width: 100% !important; }
  body.print-sf2 .sf2-table th, body.print-sf2 .sf2-table td { min-width: 0 !important; padding: 2px 1px; font-size: 6pt; }
  body.print-sf2 .sf2-table .sf2-learner-name { min-width: 105px !important; }
  body.print-sf2 .sf2-meta > div { font-size: 7pt; }
  body.print-sf2 .sf2-report-heading h2 { font-size: 13pt; }
}

@media (max-width: 800px) {
  .sf2-control-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .sf2-controls__heading, .sf2-preview-actions { align-items: flex-start; flex-direction: column; }
}

/* Responsive */
@media (max-width: 640px) {
  .layout-page { padding: 12px; }
  .modal-overlay { padding: 12px; }
  .modal { max-height: calc(100dvh - 24px); }
  .modal .grid-cols-2 { grid-template-columns: minmax(0, 1fr); }
  .data-table th, .data-table td { padding: .4rem .5rem; font-size: .78rem; }
}

/* =====================================================================
   LAYOUT - Sidebar + institutional header
   File 2 of 8
   ===================================================================== */

.app-shell {
  display: flex;
  height: 100vh;
  width: 100%;
  overflow: hidden;
  background: var(--bg-page);
}

/* Sidebar */
.app-sidebar {
  display: flex;
  flex-direction: column;
  width: 240px;
  flex-shrink: 0;
  background: var(--sidebar-bg);
  color: #c8ddf5;
  border-right: 0;
  overflow: hidden;
  transition: width .18s ease;
}

.app-sidebar__brand {
  display: flex;
  align-items: center;
  gap: .65rem;
  padding: .5rem 1rem;
  border-bottom: 0;
  flex-shrink: 0;
}

.app-sidebar__logo {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid rgba(224, 172, 64, .65);
  border-radius: 50%;
  background: #fff;
}

.app-sidebar__logo img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.app-sidebar__brand-copy {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
  min-width: 0;
}

.app-sidebar__brand-copy strong {
  color: #fff;
  font-size: .82rem;
  font-weight: 700;
  letter-spacing: .01em;
}

.app-sidebar__brand-copy span {
  margin-top: 2px;
  color: #8aa4bd;
  font-size: .58rem;
  font-weight: 500;
  letter-spacing: .08em;
  text-transform: uppercase;
}

/* Sidebar navigation */
.app-sidebar__nav {
  flex: 1 1 auto;
  overflow-y: auto;
  overflow-x: hidden;
  padding: .5rem 0 .75rem;
}

.app-sidebar__group {
  padding: .5rem 0 .25rem;
}

.app-sidebar__group-label {
  padding: .4rem 1rem .25rem;
  color: #6a8fa8;
  font-size: .62rem;
  font-weight: 600;
  letter-spacing: .1em;
  text-transform: uppercase;
}

.app-sidebar__link {
  display: flex;
  align-items: center;
  gap: .6rem;
  padding: .5rem 1rem;
  color: #c8ddf5;
  text-decoration: none;
  font-size: .82rem;
  font-weight: 500;
  border-left: 3px solid transparent;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.app-sidebar__link svg {
  color: #7a9ec0;
  flex-shrink: 0;
  transition: color .12s ease;
}

.app-sidebar__link:hover {
  background: rgba(255, 255, 255, .05);
  color: #fff;
}

.app-sidebar__link:hover svg {
  color: #e0ac40;
}

.app-sidebar__link.active {
  background: rgba(255, 255, 255, .035);
  color: #fff;
  font-weight: 600;
  border-left-color: var(--gold-400);
}

.app-sidebar__link.active svg {
  color: var(--gold-400);
}

/* Sidebar footer */
.app-sidebar__footer {
  padding: .6rem 1rem;
  border-top: 1px solid rgba(255, 255, 255, .06);
  color: #6a8fa8;
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: .62rem;
  line-height: 1.5;
  flex-shrink: 0;
}

/* Main column */
.app-main {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* Top header strip */
.app-topbar {
  display: flex;
  align-items: center;
  gap: 1rem;
  min-height: 56px;
  padding: 0 1rem;
  flex-shrink: 0;
  background: var(--header-bg);
  color: #fff;
  border-bottom: 0;
}

.app-topbar__menu {
  display: none;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid rgba(255, 255, 255, .15);
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, .06);
  color: #fff;
  cursor: pointer;
}

.app-topbar__title {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
  min-width: 0;
}

.app-topbar__title strong {
  color: #fff;
  font-size: .85rem;
  font-weight: 600;
}

.app-topbar__title span {
  margin-top: 1px;
  color: #8aa4bd;
  font-size: .62rem;
  letter-spacing: .06em;
  text-transform: uppercase;
}

/* Header clock */
.app-topbar__clock {
  display: flex;
  align-items: center;
  gap: .5rem;
  padding: .35rem .7rem;
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, .05);
  border: 1px solid rgba(255, 255, 255, .1);
  margin-left: auto;
  color: #c8ddf5;
  white-space: nowrap;
}

.app-topbar__clock svg {
  color: #e0ac40;
  flex-shrink: 0;
}

.app-topbar__clock-time {
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: .82rem;
  font-weight: 500;
  color: #fff;
  letter-spacing: .02em;
}

.app-topbar__clock-date {
  font-size: .68rem;
  color: #8aa4bd;
  border-left: 1px solid rgba(255, 255, 255, .12);
  padding-left: .5rem;
  margin-left: .35rem;
}

/* User trigger */
.app-topbar__user {
  position: relative;
  flex-shrink: 0;
}

.app-topbar .account-trigger {
  display: flex;
  align-items: center;
  gap: .5rem;
  height: 36px;
  padding: 3px 10px 3px 4px;
  border: 1px solid rgba(224, 172, 64, .45);
  border-radius: 999px;
  background: rgba(255, 255, 255, .05);
  color: #fff;
  cursor: pointer;
  transition: background .15s ease, border-color .15s ease;
}

.app-topbar .account-trigger:hover {
  background: rgba(224, 172, 64, .16);
  border-color: var(--gold-400);
}

.app-topbar .account-trigger-avatar {
  position: relative;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--gold-500);
  color: var(--navy-950);
  font-size: .72rem;
  font-weight: 700;
}

.app-topbar .account-trigger-status {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 8px;
  height: 8px;
  border: 2px solid var(--navy-900);
  border-radius: 50%;
  background: var(--green-600);
}

.app-topbar .account-trigger-copy {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  line-height: 1.15;
  text-align: left;
}

.app-topbar .account-trigger-copy strong {
  font-size: .74rem;
  font-weight: 600;
}

.app-topbar .account-trigger-copy small {
  margin-top: 1px;
  color: #8aa4bd;
  font-size: .58rem;
  letter-spacing: .06em;
  text-transform: uppercase;
}

.app-topbar .account-trigger svg.account-trigger-chevron {
  color: #8aa4bd;
  margin-left: 2px;
}

.app-topbar__user .account-menu {
  position: absolute;
  top: calc(100% + .5rem);
  right: 0;
  z-index: 80;
  width: 15rem;
}

/* Content area */
.app-content {
  flex: 1 1 auto;
  width: 100%;
  max-width: none;
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
  padding: 20px;
  background: var(--bg-page);
}
.app-content::-webkit-scrollbar { width: 0; height: 0; }

/* Mobile behavior */
@media (max-width: 900px) {
  .app-sidebar {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    z-index: 90;
    width: 260px;
    transform: translateX(-100%);
    transition: transform .2s ease;
  }

  .app-sidebar.is-open {
    transform: translateX(0);
  }

  .app-topbar__menu {
    display: grid;
  }

  .app-content { padding: 12px; }

  .app-topbar__clock-date { display: none; }
}

/* Scrim when mobile sidebar is open */
.app-sidebar-scrim {
  display: none;
}

@media (max-width: 900px) {
  .app-sidebar-scrim {
    position: fixed;
    inset: 0;
    z-index: 89;
    display: block;
    background: rgba(15, 36, 64, .5);
    opacity: 0;
    pointer-events: none;
    transition: opacity .2s ease;
  }

  .app-sidebar-scrim.is-open {
    opacity: 1;
    pointer-events: auto;
  }
}

@media (max-width: 600px) {
  .app-topbar {
    padding: 0 .75rem;
  }

  .app-topbar__menu {
    flex: 0 0 34px;
  }

  .app-topbar__title {
    flex: 1 1 auto;
  }

  .app-topbar__title strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .app-topbar__title span,
  .app-topbar .account-trigger-copy,
  .app-topbar .account-trigger svg.account-trigger-chevron {
    display: none;
  }

  .app-topbar .account-trigger {
    padding: 3px;
  }

  .app-topbar__user,
  .app-topbar > .companion-entry {
    flex: 0 0 auto;
  }
}

/* Dark theme tweaks */
html[data-theme='dark'] .app-sidebar {
  border-right-color: rgba(255, 255, 255, .06);
}

html[data-theme='dark'] .app-topbar {
  background: #0a0d12;
  border-bottom-color: #30363d;
}

/* SYSTEM COMPANION - Institutional style */
.companion-entry { position: relative; display: inline-flex; flex-shrink: 0; }
.companion-orb {
  position: relative;
  display: inline-grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px solid rgba(200, 150, 42, .4);
  border-radius: 50%;
  background: rgba(255, 255, 255, .05);
  color: #c8ddf5;
  cursor: pointer;
  transition: background .15s ease, border-color .15s ease;
}
.companion-orb:hover { background: rgba(200, 150, 42, .15); border-color: var(--gold-400, #e0ac40); }
.companion-orb:focus-visible { outline: 2px solid var(--gold-400, #e0ac40); outline-offset: 2px; }
.companion-orb__core { display: inline-grid; place-items: center; color: inherit; }
.companion-orb__pulse {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 9px;
  height: 9px;
  border: 2px solid var(--header-bg, #0f2440);
  border-radius: 50%;
  background: #22c55e;
}
.companion-orb__pulse.is-offline { background: #f59e0b; }
.companion-orb--inline {
  width: 28px;
  height: 28px;
  cursor: default;
  background: var(--bg-hover, #f6f8fa);
  border-color: var(--border, #d0d7de);
  color: var(--text-sub, #57606a);
}
.companion-orb--inline:hover { background: var(--bg-hover, #f6f8fa); border-color: var(--border, #d0d7de); }
.companion-panel {
  position: absolute;
  top: calc(100% + .5rem);
  right: 0;
  z-index: 80;
  width: min(340px, calc(100vw - 1.5rem));
  overflow: hidden;
  border: 1px solid var(--border, #d0d7de);
  border-radius: var(--radius, 6px);
  background: var(--bg-card, #fff);
  color: var(--text-main, #1f2328);
  box-shadow: var(--shadow-menu, 0 8px 24px rgba(31, 35, 40, .15));
  animation: fade-in .15s ease-out;
}
.companion-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: .65rem .85rem;
  border-bottom: 1px solid var(--border, #d0d7de);
  background: var(--bg-hover, #f6f8fa);
}
.companion-panel__title { display: flex; align-items: center; gap: .5rem; }
.companion-panel__title strong { display: block; color: var(--text-main, #1f2328); font-size: .82rem; font-weight: 600; }
.companion-panel__title small { display: block; margin-top: 1px; color: var(--text-muted, #8a959e); font-size: .68rem; }
.companion-close {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--text-muted, #8a959e);
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}
.companion-close:hover { background: var(--bg-sunken, #e9ecf0); color: var(--text-main, #1f2328); }
.companion-panel__body { padding: .75rem .85rem; }
.companion-health-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .35rem; }
.companion-health-grid span {
  display: flex;
  align-items: center;
  gap: .3rem;
  min-width: 0;
  padding: .4rem .5rem;
  border: 1px solid var(--border, #d0d7de);
  border-radius: var(--radius-sm, 4px);
  color: var(--text-sub, #57606a);
  font-size: .7rem;
  background: var(--bg-card, #fff);
}
.companion-health-grid b { margin-left: auto; color: var(--text-main, #1f2328); font-weight: 600; }
.companion-reply {
  margin: .6rem 0 0;
  padding: .55rem .7rem;
  border-left: 3px solid var(--gold-500, #c8962a);
  border-radius: 0 var(--radius-sm, 4px) var(--radius-sm, 4px) 0;
  background: var(--bg-hover, #f6f8fa);
  color: var(--text-sub, #57606a);
  font-size: .75rem;
  line-height: 1.5;
}
.companion-form { display: flex; gap: .35rem; margin-top: .6rem; }
.companion-form input {
  min-width: 0;
  flex: 1;
  padding: .4rem .6rem;
  border: 1px solid var(--border, #d0d7de);
  border-radius: var(--radius-sm, 4px);
  background: var(--bg-card, #fff);
  color: var(--text-main, #1f2328);
  font-size: .78rem;
  outline: none;
  transition: border-color .12s ease, box-shadow .12s ease;
}
.companion-form input:focus { border-color: var(--navy-700, #1e4976); box-shadow: 0 0 0 3px rgba(30, 73, 118, .12); }
.companion-form input::placeholder { color: var(--text-muted, #8a959e); }
.companion-form button {
  padding: .4rem .75rem;
  border: 1px solid var(--navy-800, #1a3a5c);
  border-radius: var(--radius-sm, 4px);
  background: var(--navy-800, #1a3a5c);
  color: #fff;
  font-size: .75rem;
  font-weight: 500;
  cursor: pointer;
  transition: background .12s ease;
}
.companion-form button:hover { background: var(--navy-900, #0f2440); }
html[data-theme='dark'] .companion-panel { background: var(--bg-card, #161b22); border-color: var(--border, #30363d); }
html[data-theme='dark'] .companion-panel__header { background: var(--bg-hover, #1c2128); border-bottom-color: var(--border, #30363d); }
html[data-theme='dark'] .companion-reply { background: var(--bg-hover, #1c2128); }
html[data-theme='dark'] .companion-health-grid span { background: var(--bg-card, #161b22); border-color: var(--border, #30363d); }
html[data-theme='dark'] .companion-form input { background: var(--bg-card, #161b22); border-color: var(--border, #30363d); color: var(--text-main, #e6edf3); }

@media (max-width: 640px) {
  .companion-panel { width: min(320px, calc(100vw - 1rem)); }
}

/* LOGIN - Institutional style */
html, body { overflow: hidden; }
.app-content { overflow-y: auto !important; }
.login-page {
  position: fixed;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 1.25rem;
  overflow: auto;
  background: var(--bg-page);
}
.login-card {
  width: 100%;
  max-width: 420px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
  box-shadow: var(--shadow-modal);
}
.login-card__gov { padding: .65rem 1rem; text-align: center; background: var(--bg-hover); border-bottom: 1px solid var(--border); }
.login-card__gov-line { font-size: .68rem; font-weight: 500; color: var(--text-sub); line-height: 1.5; }
.login-card__gov-line--sm { margin-top: 2px; font-size: .62rem; color: var(--text-muted); }
.login-card__school { padding: 1.25rem 1.25rem 1rem; text-align: center; border-bottom: 1px solid var(--border); }
.login-card__seal {
  display: grid;
  place-items: center;
  width: 88px;
  height: 88px;
  margin: 0 auto .7rem;
  overflow: hidden;
  border: 2px solid var(--border-strong);
  border-radius: 50%;
  background: var(--bg-card);
}
.login-card__seal img { width: 100%; height: 100%; object-fit: contain; }
.login-card__school-name { margin: 0; font-size: 1rem; font-weight: 600; color: var(--text-main); }
.login-card__school-sub { margin: 4px 0 0; font-size: .7rem; color: var(--text-sub); }
.login-card__school-id { margin: 3px 0 0; font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace; font-size: .68rem; color: var(--text-muted); }
.login-card__system { margin: .75rem 0 0; padding-top: .65rem; border-top: 1px solid var(--border); color: var(--text-sub); font-size: .66rem; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; }
.login-card__form-wrap { padding: 1.15rem 1.25rem 1.25rem; }
.login-card__form-header { display: flex; align-items: center; gap: .45rem; margin-bottom: .85rem; padding-bottom: .55rem; border-bottom: 1px solid var(--border); color: var(--text-main); font-size: .8rem; font-weight: 600; }
.login-card__form-header svg { color: var(--gold-600); }
.login-form { display: grid; gap: .85rem; }
.login-form__pw { position: relative; }
.login-form__pw .field-input { padding-right: 42px; }
.login-form__reveal { position: absolute; top: 50%; right: 8px; padding: 4px; transform: translateY(-50%); border: 0; border-radius: var(--radius-sm); background: none; color: var(--text-muted); cursor: pointer; }
.login-form__reveal:hover { color: var(--text-main); }
.login-form__submit { width: 100% !important; padding: .65rem 1.15rem !important; text-transform: none !important; font-size: .88rem !important; }
.login-form__help { margin: .25rem 0 0; color: var(--text-muted); font-size: .72rem; line-height: 1.5; text-align: center; }
.login-card__footer { display: flex; justify-content: space-between; align-items: center; padding: .55rem 1rem; border-top: 1px solid var(--border); background: var(--bg-hover); color: var(--text-muted); font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace; font-size: .64rem; }
.login-page__foot { position: fixed; right: 1rem; bottom: .5rem; left: 1rem; margin: 0; color: var(--text-muted); font-size: .68rem; text-align: center; }

/* === Login page (institutional) === */
.login-shell {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  min-height: 100vh;
  min-height: 100dvh;
  overflow: auto;
  background: var(--bg);
}
.login-brand {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-width: 0;
  padding: 64px;
  overflow: hidden;
  background: var(--navy-900);
  color: #fff;
}
.login-brand__gov { display: grid; gap: 3px; width: fit-content; padding-bottom: 20px; border-bottom: 1px solid rgba(255, 255, 255, .12); }
.login-brand__gov-line { color: rgba(255, 255, 255, .68); font-size: 11px; font-weight: 500; line-height: 1.5; }
.login-brand__gov-line--sm { color: rgba(255, 255, 255, .48); font-size: 10px; }
.login-brand__center { width: min(100%, 620px); padding: 3rem 0; margin: auto 0; text-align: center; }
.login-brand__seal-ring { display: grid; place-items: center; width: 248px; height: 248px; padding: 12px; margin: 0 auto 28px; border: 2px solid var(--gold-600); border-radius: 50%; }
.login-brand__seal {
  display: grid;
  place-items: center;
  width: 220px;
  height: 220px;
  margin: 0 auto;
  overflow: hidden;
  border-radius: 50%;
}
.login-brand__seal img { width: 100%; height: 100%; object-fit: contain; }
.login-brand__name { color: #fff; font-family: Georgia, 'Times New Roman', serif; font-size: 36px; font-weight: 600; letter-spacing: -.5px; line-height: 1.15; }
.login-brand__tagline { margin: 10px 0 0; color: rgba(255, 255, 255, .64); font-size: 14px; line-height: 1.5; }
.login-brand__id { margin: 8px 0 0; color: rgba(255, 255, 255, .48); font-size: 12px; letter-spacing: 1px; text-transform: uppercase; }
.login-brand__system { padding-top: 20px; margin: 0; border-top: 1px solid rgba(255, 255, 255, .12); color: rgba(255, 255, 255, .55); font-size: 12px; font-weight: 600; letter-spacing: 2px; text-transform: uppercase; }
.login-form-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  min-width: 0;
  min-height: 100vh;
  min-height: 100dvh;
  padding: 64px;
  background: var(--bg);
  color: var(--text-primary);
}
.login-form-panel__inner { position: relative; width: min(420px, 100%); padding: 48px; margin: 0; overflow: hidden; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); box-shadow: 0 4px 24px rgba(10, 22, 40, .06); }
.login-form-panel__inner::before { position: absolute; inset: 0 0 auto; height: 4px; border-radius: 10px 10px 0 0; background: var(--navy-700); content: ''; }
.login-form-panel__header { display: flex; align-items: center; gap: .55rem; padding-bottom: 16px; margin: 0 0 24px; border-bottom: 1px solid var(--border-light); color: var(--text-primary); font-size: 18px; font-weight: 600; }
.login-form-panel__header svg { flex: 0 0 auto; color: var(--text-muted); }
.login-form-panel__footer { position: absolute; right: 32px; bottom: 24px; color: var(--text-light); font-family: ui-monospace, 'SF Mono', Consolas, monospace; font-size: 11px; text-align: right; }
.login-form .field-label { font-family: inherit; font-size: 12px; }
.login-form { gap: 16px; }
.login-form__reveal:hover { color: var(--text-main); }
.login-form__submit { margin-top: 20px; }
.login-form__help { margin-top: 16px; font-size: 12px; }

@media (max-width: 899px) {
  .login-shell { grid-template-columns: minmax(0, 1fr); grid-template-rows: 300px minmax(480px, 1fr); }
  .login-brand { grid-row: 1; min-height: 300px; padding: 14px 24px 12px; }
  .login-brand__gov { gap: 1px; padding-bottom: 8px; }
  .login-brand__gov-line { font-size: 9px; line-height: 1.3; }
  .login-brand__gov-line--sm { font-size: 8px; }
  .login-brand__center { position: absolute; top: 56px; right: 12px; left: 12px; width: auto; padding: 0; margin: 0; }
  .login-brand__seal-ring { width: 132px; height: 132px; padding: 4px; margin-bottom: 8px; }
  .login-brand__seal { width: 120px; height: 120px; margin: 0; }
  .login-brand__name { font-size: 22px; line-height: 1.15; }
  .login-brand__tagline { margin-top: 4px; font-size: 12px; }
  .login-brand__id { margin-top: 2px; font-size: 10px; }
  .login-brand__system { position: absolute; right: 24px; bottom: 12px; left: 24px; padding-top: 8px; font-size: 10px; letter-spacing: 1.5px; }
  .login-form-panel { grid-row: 2; min-height: 480px; padding: 28px 24px 60px; }
  .login-form-panel__inner { padding: 36px 28px; }
  .login-form-panel__footer { right: 20px; bottom: 18px; left: 20px; }
}
@media (max-width: 480px) {
  .login-form-panel { padding-right: 16px; padding-left: 16px; }
  .login-form-panel__inner { padding: 32px 24px; }
}

/* === Login page (banner hero) === */
.login-shell {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: grid;
  grid-template-rows: auto 1fr auto;
  min-height: 100vh;
  min-height: 100dvh;
  overflow: auto;
  isolation: isolate;
  background: var(--navy-900);
}
.login-shell__banner {
  position: fixed;
  inset: 0;
  z-index: -2;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
}
.login-card-wrap { display: grid; place-items: center; padding: 32px 20px; }
.login-shell .login-card--banner {
  width: min(440px, 100%);
  max-width: 440px;
  padding: 48px 44px;
  border: 1px solid rgba(255, 255, 255, .45);
  border-radius: 16px;
  background: rgba(255, 255, 255, .98);
  box-shadow: 0 20px 60px rgba(0, 0, 0, .35);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
}
.login-shell .login-card__identity { text-align: center; }
.login-shell .login-card__seal { display: block; width: 64px; height: 64px; margin: 0 auto 20px; border: 0; border-radius: 50%; background: transparent; object-fit: contain; }
.login-shell .login-card__wordmark { color: var(--navy-900); font-size: 20px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase; }
.login-shell .login-card__motto { margin: 6px 0 24px; color: var(--text-muted); font-size: 13px; font-style: italic; text-align: center; }
.login-shell .login-card__divider { width: 60px; height: 2px; margin: 0 auto 24px; background: var(--navy-700); }
.login-shell .login-card__heading { display: flex; align-items: center; gap: 8px; margin-bottom: 20px; color: var(--text-primary); font-size: 15px; font-weight: 500; }
.login-shell .login-card__heading svg { flex: 0 0 auto; color: var(--navy-700); }
.login-shell .login-card__form { display: grid; gap: 16px; }
.login-shell .login-card__form .field-label { font-size: 12px; }
.login-shell .login-form__reveal:hover { color: var(--navy-700); }
.login-shell .login-form__submit { margin-top: 4px; }
.login-shell .login-form__help { margin-top: 4px; font-size: 12px; }
.login-footer { padding: 0 20px 20px; color: rgba(255, 255, 255, .6); font-family: ui-monospace, 'SF Mono', Consolas, monospace; font-size: 11px; text-align: center; }

html[data-theme='dark'] .login-shell .login-card--banner { border-color: var(--border); background: rgba(19, 31, 48, .98); }
html[data-theme='dark'] .login-shell .login-card__wordmark { color: var(--text-primary); }

@media (max-width: 899px) {
  .login-card-wrap { padding: 24px 16px; }
  .login-shell .login-card--banner { width: min(420px, 90vw); padding: 32px 24px; }
  .login-shell .login-card__seal { width: 52px; height: 52px; margin-bottom: 16px; }
  .login-shell .login-card__wordmark { font-size: 16px; }
  .login-shell .login-card__motto { margin-bottom: 20px; }
  .login-footer { padding-bottom: 16px; }
}

@media (max-width: 380px) {
  .login-shell .login-card--banner { width: 100%; padding: 28px 20px; }
}

/* === Login page (reference design) === */
.login-shell {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100dvh;
  overflow-x: hidden;
  overflow-y: auto;
  isolation: isolate;
  background: var(--navy-900);
}
.login-shell__banner { position: fixed; inset: 0; z-index: -2; width: 100%; height: 100%; object-fit: cover; object-position: center; }
.login-shell__overlay { position: fixed; inset: 0; z-index: -1; background: linear-gradient(90deg, rgba(10, 22, 40, .18) 0%, rgba(10, 22, 40, .08) 50%, rgba(10, 22, 40, .02) 100%); pointer-events: none; }
.login-system-badge { align-self: flex-end; max-width: 100%; padding: 12px 20px; border: 1px solid rgba(255, 255, 255, .15); border-left: 3px solid #C9A227; border-radius: 8px; background: rgba(10, 22, 40, .55); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); color: #fff; text-align: right; }
.login-system-badge__name { margin-bottom: 4px; color: #fff; font-size: 12px; font-weight: 700; letter-spacing: 1.2px; text-transform: uppercase; }
.login-system-badge__desc { color: rgba(255, 255, 255, .75); font-size: 10px; font-weight: 400; letter-spacing: .5px; line-height: 1.4; text-transform: uppercase; font-style: italic; }
.login-content { position: relative; z-index: 1; display: grid; flex: 1 0 auto; grid-template-columns: minmax(0, 1.2fr) minmax(320px, .8fr); align-items: center; gap: clamp(24px, 4vw, 48px); min-height: calc(100dvh - 56px); padding: clamp(24px, 4vh, 48px) clamp(24px, 4vw, 64px); }
.login-left { width: min(560px, 100%); min-width: 0; color: #fff; }
.login-left__seal-row { display: flex; align-items: center; gap: 20px; }
.login-left__seal { flex: 0 0 120px; width: 120px; height: 120px; padding: 4px; border: 2px solid #C9A227; border-radius: 50%; object-fit: contain; }
.login-left__accent { flex: 0 0 3px; width: 3px; height: 80px; background: #C9A227; }
.login-left__wordmark h1 { color: #fff; font-size: 36px; font-weight: 700; letter-spacing: -.5px; line-height: 1.1; }
.login-left__wordmark h1 span { display: block; }
.login-left__motto { margin: 8px 0 0; color: #C9A227; font-size: 18px; font-style: italic; }
.login-left__divider { width: 100px; height: 1px; margin: 32px 0; background: rgba(255, 255, 255, .2); }
.login-left__description { display: flex; align-items: flex-start; gap: 16px; max-width: 100%; }
.login-left__system-icon { display: grid; flex: 0 0 48px; place-items: center; width: 48px; height: 48px; border: 1px solid rgba(255, 255, 255, .12); border-radius: 10px; background: rgba(10, 22, 40, .55); color: #C9A227; }
.login-left__description h2 { margin: 2px 0 8px; color: #fff; font-size: 20px; font-weight: 600; }
.login-left__description p { margin: 0; color: rgba(255, 255, 255, .75); font-size: 14px; line-height: 1.6; }
.login-left__features { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 18px; margin-top: 36px; }
.login-left__feature { min-width: 0; color: rgba(255, 255, 255, .85); text-align: center; }
.login-left__feature > span { display: grid; place-items: center; width: 48px; height: 48px; margin: 0 auto 8px; border: 1px solid rgba(255, 255, 255, .14); border-radius: 50%; background: rgba(10, 22, 40, .45); color: #C9A227; }
.login-left__feature p { margin: 0; font-size: 11px; line-height: 1.4; }
.login-left__footer { margin-top: clamp(24px, 5vh, 48px); color: rgba(255, 255, 255, .6); }
.login-left__footer p { margin: 0; font-size: 11px; letter-spacing: 2px; text-transform: uppercase; }
.login-left__footer span { display: block; margin-top: 4px; color: #C9A227; font-size: 12px; font-style: italic; }
.login-right { display: flex; width: min(440px, 100%); min-width: 0; flex-direction: column; justify-content: center; gap: clamp(16px, 3vh, 28px); justify-self: end; }
.login-shell .login-card--reference { width: 100%; max-width: 440px; padding: clamp(24px, 4vh, 40px) clamp(20px, 3vw, 40px); border: 1px solid rgba(255, 255, 255, .25); border-radius: 16px; background: #fff; box-shadow: 0 24px 64px rgba(0, 0, 0, .4); }
.login-shell .login-card__title { text-align: center; }
.login-shell .login-card__title h2 { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 0; color: var(--navy-900); font-size: 20px; font-weight: 600; }
.login-shell .login-card__title h2 svg { color: var(--navy-700); }
.login-shell .login-card__title p { margin: 4px 0 0; color: var(--text-muted); font-size: 12px; }
.login-shell .login-card__divider { width: 100px; height: 1px; margin: 20px auto; background: var(--border); }
.login-shell .login-card__form { display: grid; gap: 16px; }
.login-shell .login-card__form .field-label { margin-bottom: 6px; font-size: 11px; letter-spacing: 1px; text-transform: uppercase; }
.login-shell .login-field { position: relative; }
.login-shell .login-field__icon { position: absolute; top: 50%; left: 11px; z-index: 1; transform: translateY(-50%); color: var(--text-muted); pointer-events: none; }
.login-shell .login-field .field-input { min-height: 44px; padding-left: 36px; }
.login-shell .login-form__pw .field-input { padding-right: 42px; }
.login-shell .login-form__reveal:hover { color: var(--navy-700); }
.login-shell .login-form__submit { display: flex; width: 100%; height: 48px; align-items: center; justify-content: center; gap: 8px; margin-top: 4px; padding: 0 16px; border: 1px solid #0a1628; border-radius: 8px; background: #0a1628; color: #fff; font-size: 14px; font-weight: 500; }
.login-shell .login-form__submit:hover:not(:disabled) { border-color: #1e293b; background: #1e293b; }
.login-shell .login-form__submit:focus-visible { outline: 2px solid var(--navy-500); outline-offset: 2px; }
.login-shell .login-form__submit.btn-morphing { width: 48px !important; min-width: 48px; height: 48px; margin-right: auto; margin-left: auto; padding: 0 !important; overflow: hidden; border-radius: 50%; transition: width .35s ease, height .35s ease, padding .35s ease, border-radius .35s ease, background-color .25s ease, border-color .25s ease, color .25s ease; }
.login-shell .login-form__submit.btn-hollow-circle,
.login-shell .login-form__submit.btn-qr-code { border: 2px solid #0a1628; background: #fff; color: #0a1628; }
.login-form__qr-icon { animation: login-qr-pop .22s ease-out both; }
@keyframes login-qr-pop { from { opacity: 0; transform: scale(.55); } to { opacity: 1; transform: scale(1); } }
.login-shell .login-form__help { margin: 0; font-size: 12px; }
.login-shell .login-card__authorized { display: flex; align-items: center; gap: 10px; margin: 24px 0 16px; color: var(--text-muted); font-size: 11px; letter-spacing: 1px; text-align: center; text-transform: uppercase; }
.login-shell .login-card__authorized::before, .login-shell .login-card__authorized::after { height: 1px; flex: 1; background: var(--border); content: ''; }
.login-shell .login-card__footer { margin: 0; color: var(--text-light); font-size: 11px; line-height: 1.5; text-align: center; }
.login-footer { align-self: flex-end; flex: 0 0 auto; margin-top: auto; padding: 0 clamp(16px, 2vw, 32px) clamp(12px, 2vh, 24px); color: rgba(255, 255, 255, .65); font-family: ui-monospace, 'SF Mono', Consolas, monospace; font-size: 11px; }
html[data-theme='dark'] .login-shell .login-card--reference { border-color: var(--border); background: var(--surface); }
html[data-theme='dark'] .login-shell .login-card__title h2 { color: var(--text-primary); }

@media (max-width: 1023px) {
  .login-content { grid-template-columns: minmax(0, 1fr) minmax(320px, .9fr); gap: 24px; padding-right: 32px; padding-left: 32px; }
  .login-left { width: 100%; }
  .login-left__wordmark h1 { font-size: 32px; }
  .login-left__features { gap: 10px; }
  .login-left__footer { margin-top: 24px; }
}

@media (min-width: 768px) and (max-height: 700px) {
  .login-content { padding-top: clamp(16px, 3vh, 32px); padding-bottom: clamp(16px, 3vh, 32px); }
  .login-left__divider { margin: 20px 0; }
  .login-left__features { margin-top: 20px; }
  .login-left__footer { margin-top: 20px; }
  .login-right { gap: clamp(12px, 2vh, 20px); }
  .login-system-badge { padding: 10px 16px; }
  .login-shell .login-card--reference { padding: clamp(20px, 3vh, 32px) clamp(20px, 3vw, 36px); }
  .login-shell .login-card__divider { margin: 12px auto; }
  .login-shell .login-card__form { gap: 12px; }
  .login-shell .login-card__authorized { margin: 14px 0 10px; }
}

@media (max-width: 767px) {
  .login-content { width: 100%; min-width: 0; flex-shrink: 1; grid-template-columns: minmax(0, 1fr); align-content: start; gap: clamp(24px, 4vh, 36px); min-height: 0; padding: clamp(20px, 4vh, 32px) 16px; overflow: visible; }
  .login-left { width: 100%; max-width: 560px; justify-self: center; }
  .login-left__seal-row { justify-content: center; gap: 12px; }
  .login-left__seal { flex-basis: 68px; width: 68px; height: 68px; padding: 3px; }
  .login-left__accent { flex-basis: 2px; width: 2px; height: 54px; }
  .login-left__wordmark h1 { font-size: 20px; line-height: 1.05; }
  .login-left__motto { margin-top: 4px; font-size: 13px; }
  .login-left__divider { width: 64px; margin: 12px auto; }
  .login-left__description { align-items: center; justify-content: center; gap: 10px; }
  .login-left__system-icon { flex-basis: 36px; width: 36px; height: 36px; border-radius: 8px; }
  .login-left__system-icon svg { width: 20px; height: 20px; }
  .login-left__description h2 { margin: 0; font-size: 14px; }
  .login-left__description p { display: none; }
  .login-left__features { grid-template-columns: repeat(auto-fit, minmax(64px, 1fr)); gap: 8px 4px; margin-top: 12px; }
  .login-left__feature > span { width: 32px; height: 32px; margin-bottom: 4px; }
  .login-left__feature > span svg { width: 18px; height: 18px; }
  .login-left__feature p { font-size: 9px; line-height: 1.2; }
  .login-left__footer { display: none; }
  .login-right { width: min(440px, 100%); justify-self: center; gap: 16px; }
  .login-system-badge { padding: 8px 12px; }
  .login-system-badge__name { font-size: 10px; }
  .login-system-badge__desc { font-size: 8px; }
  .login-shell .login-card--reference { max-width: none; padding: 24px 20px; }
  .login-shell .login-field .field-input { font-size: 16px; }
  .login-shell .login-card__divider { margin: 12px auto; }
  .login-shell .login-card__form { gap: 10px; }
  .login-shell .login-field .field-input { min-height: 40px; }
  .login-shell .login-form__submit { height: 44px; }
  .login-shell .login-card__authorized { margin: 14px 0 10px; }
  .login-footer { align-self: center; margin-top: auto; padding: 0 16px 10px; text-align: center; }
}

@media (max-width: 767px) {
  .mobile-card-table-wrap { overflow: visible; }
  .mobile-card-table,
  .mobile-card-table tbody { display: block; width: 100%; }
  .mobile-card-table { border-collapse: separate; border-spacing: 0; }
  .mobile-card-table thead {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  .mobile-card-table tbody { display: block; }
  .mobile-card-table tbody > tr:not(.mobile-card-row) { display: block; width: 100%; margin-bottom: .65rem; }
  .mobile-card-table tbody > tr:not(.mobile-card-row) > td { display: block; width: 100%; }
  .mobile-card-table .mobile-card-row {
    display: block;
    width: 100%;
    padding: .8rem;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg-card);
  }
  .mobile-card-table .mobile-card-row > td {
    display: block;
    width: 100%;
    min-width: 0;
    padding: .45rem 0;
    margin: 0;
    border: 0;
    background: transparent !important;
    overflow-wrap: break-word;
    word-break: normal;
    text-align: left;
  }
  .mobile-card-table .mobile-card-row > td:last-child { padding-bottom: 0; }
  .mobile-card-table .mobile-card-row > td::before {
    display: block;
    width: 100%;
    margin-bottom: .15rem;
    color: var(--text-muted);
    content: attr(data-label);
    font-family: inherit;
    font-size: .64rem;
    font-weight: 700;
    line-height: 1.3;
    text-transform: uppercase;
    white-space: nowrap;
    word-break: normal;
    overflow-wrap: normal;
  }
  .mobile-card-table .mobile-card-row > td[data-mobile-hidden='true'] { display: none; }
  .mobile-card-table .mobile-card-row > td[data-label='Actions'] .row-actions { justify-content: flex-start; flex-wrap: wrap; }
  .teachers-table .teacher-row-id { display: none; }
  .sms-logs-table .sms-log-student-code { display: none; }
  .audit-table .audit-action {
    display: inline-flex;
    align-items: center;
    width: fit-content;
    max-width: 100%;
    padding: .3rem .6rem;
    border-color: var(--border);
    border-radius: 999px;
    background: var(--surface-alt);
    word-break: normal;
    overflow-wrap: break-word;
  }
}

@media (max-width: 767px) and (max-height: 700px) {
  .login-content { gap: 20px; padding-top: 16px; }
  .login-left__seal { flex-basis: 56px; width: 56px; height: 56px; }
  .login-left__accent { height: 44px; }
  .login-left__wordmark h1 { font-size: 18px; }
  .login-left__motto { font-size: 12px; }
  .login-left__divider { margin: 8px auto; }
  .login-left__features { margin-top: 8px; }
  .login-shell .login-card--reference { padding: 18px 20px; }
  .login-shell .login-card__divider { margin: 8px auto; }
  .login-shell .login-card__form { gap: 8px; }
  .login-shell .login-field .field-input { min-height: 36px; }
  .login-shell .login-form__submit { height: 40px; }
  .login-shell .login-card__authorized { margin: 10px 0 8px; }
  .login-footer { padding-bottom: 6px; }
}

/* === Home / Landing page === */
.home-page { display: flex; min-height: 100vh; flex-direction: column; background: var(--bg); color: var(--text-secondary); font-family: 'Work Sans', sans-serif; }
.home-header { display: flex; min-height: 64px; align-items: center; justify-content: space-between; gap: 24px; padding: 12px clamp(24px, 5vw, 40px); border-bottom: 1px solid rgba(255, 255, 255, .08); background: linear-gradient(90deg, var(--navy-900), var(--navy-800)); color: #fff; }
.home-header__identity, .home-header__system { display: flex; min-width: 0; align-items: center; gap: 14px; }
.home-header__badge { display: block; width: 48px; height: 48px; flex: 0 0 48px; object-fit: contain; filter: brightness(1.8); mix-blend-mode: screen; }
.home-header__divider { width: 1px; height: 32px; flex: 0 0 1px; background: rgba(255, 255, 255, .2); }
.home-header__school { display: flex; min-width: 0; flex-direction: column; line-height: 1.2; }
.home-header__school strong { overflow: hidden; font-size: 15px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.home-header__school em { margin-top: 2px; color: #d9b641; font-size: 11px; font-style: italic; }
.home-header__system { gap: 16px; color: rgba(255, 255, 255, .8); font-size: 12px; white-space: nowrap; }
.home-header__accent { width: 36px; height: 2px; background: #C9A227; }
.home-hero { position: relative; display: flex; min-height: 0; align-items: stretch; isolation: isolate; overflow: hidden; background: var(--navy-900); }
.home-hero__photo, .home-hero__overlay { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.home-hero__photo { z-index: 0; object-fit: cover; object-position: center 48%; }
.home-hero__overlay { z-index: 1; background: linear-gradient(90deg, rgba(10, 22, 40, .92) 0%, rgba(10, 22, 40, .78) 48%, rgba(10, 22, 40, .38) 100%); }
.home-hero__content { position: relative; z-index: 3; width: min(100%, 800px); padding: clamp(28px, 5vh, 56px) clamp(24px, 6vw, 80px); color: #fff; }
.home-hero__seal { display: block; width: 72px; height: 72px; padding: 3px; margin-bottom: 16px; border: 2px solid #C9A227; border-radius: 50%; background: rgba(255, 255, 255, .94); object-fit: contain; }
.home-hero__eyebrow { margin: 0 0 6px; color: rgba(255, 255, 255, .78); font-size: 12px; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase; }
.home-hero h1 { max-width: 100%; color: #fff; font-family: 'Work Sans', sans-serif; font-size: clamp(28px, 3vw, 40px); font-weight: 700; line-height: 1.15; overflow-wrap: anywhere; }
.home-hero__description { max-width: 600px; margin: 12px 0 0; color: rgba(255, 255, 255, .86); font-size: 14px; line-height: 1.55; }
.home-actions { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 24px; }
.home-actions__primary { border-left: 3px solid #C9A227 !important; }
.home-actions__secondary { border-color: rgba(255, 255, 255, .85) !important; background: transparent !important; color: #fff !important; }
.home-actions__secondary:hover { background: rgba(255, 255, 255, .1) !important; }
.home-features { display: flex; flex: 1 0 auto; flex-direction: column; padding: 48px 24px; background: var(--surface); }
.home-features__heading { display: flex; align-items: center; justify-content: center; gap: 18px; margin-bottom: 12px; }
.home-features__heading span { width: 48px; height: 2px; background: #C9A227; }
.home-features__heading h2 { color: var(--text-primary); font-family: 'Work Sans', sans-serif; font-size: 24px; font-weight: 600; text-align: center; }
.home-features__grid { display: grid; width: min(100%, 920px); flex: 1 1 auto; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); align-content: start; gap: 16px 32px; margin: 0 auto; }
.home-feature { display: flex; min-width: 0; align-items: flex-start; gap: 20px; padding: 0 0 24px; border-bottom: 1px solid var(--border); }
.home-feature__icon { width: 24px; height: 24px; flex: 0 0 24px; color: #C9A227; }
.home-feature__copy { display: flex; min-width: 0; flex-direction: column; gap: 4px; }
.home-feature__copy h3 { margin: 0; color: var(--text-primary); font-family: 'Work Sans', sans-serif; font-size: 15px; font-weight: 600; line-height: 1.35; }
.home-feature__copy p { margin: 0; color: var(--text-muted); font-size: 13px; line-height: 1.5; }
.home-footer { display: flex; min-height: 64px; align-items: center; justify-content: space-between; gap: 20px; margin-top: auto; padding: 16px clamp(24px, 5.6vw, 80px); background: var(--navy-900); color: rgba(255, 255, 255, .65); font-size: 11px; }
.home-footer__identity { display: flex; align-items: center; gap: 12px; }
.home-footer__accent { width: 28px; height: 2px; background: #C9A227; }
.home-footer__divider { width: 1px; height: 16px; background: rgba(255, 255, 255, .24); }
.home-footer__version { white-space: nowrap; }
@media (min-width: 900px) and (max-height: 960px) {
  .home-hero__content { width: min(100%, 960px); padding: 24px clamp(24px, 4vw, 56px); }
  .home-hero__seal { width: 56px; height: 56px; margin-bottom: 8px; }
  .home-hero__description { max-width: 760px; margin-top: 8px; }
  .home-actions { gap: 12px; margin-top: 12px; }
  .home-features { padding: 24px; }
  .home-features__heading { margin-bottom: 8px; }
  .home-features__grid { gap: 12px; }
  .home-feature { padding-bottom: 12px; }
}
@media (min-width: 900px) and (max-height: 700px) {
  .home-header { min-height: 56px; padding-top: 8px; padding-bottom: 8px; }
  .home-hero__content { padding: 12px 28px; }
  .home-hero__seal { width: 48px; height: 48px; margin-bottom: 4px; }
  .home-hero__eyebrow { margin-bottom: 3px; font-size: 10px; }
  .home-hero h1 { font-size: clamp(24px, 2.4vw, 32px); }
  .home-hero__description { max-width: 760px; margin-top: 6px; font-size: 12px; line-height: 1.4; }
  .home-actions { gap: 10px; margin-top: 8px; }
  .home-features { padding: 8px 24px; }
  .home-features__heading { margin-bottom: 4px; }
  .home-features__heading h2 { font-size: 20px; }
  .home-features__grid { gap: 8px 20px; }
  .home-feature { padding-bottom: 6px; }
  .home-feature__copy h3 { font-size: 13px; }
  .home-feature__copy p { font-size: 11px; line-height: 1.3; }
}
@media (max-width: 899px) {
  .home-header { min-height: 60px; padding: 10px 20px; }
  .home-header__school, .home-header__divider { display: none; }
  .home-header__system { gap: 10px; font-size: 11px; }
  .home-header__accent { width: 24px; }
  .home-hero { min-height: 0; }
  .home-hero__overlay { background: linear-gradient(90deg, rgba(10, 22, 40, .9), rgba(10, 22, 40, .64)); }
  .home-hero__content { width: 100%; max-width: none; padding: clamp(32px, 8vh, 64px) 24px; }
  .home-hero__seal { width: 60px; height: 60px; margin-bottom: 12px; }
  .home-hero h1 { font-size: clamp(24px, 5vw, 32px); }
  .home-features { padding: 48px 24px; }
  .home-footer { justify-content: center; flex-wrap: wrap; text-align: center; }
}
@media (max-width: 599px) {
  .home-page { width: 100%; min-width: 0; overflow-x: hidden; }
  .home-header { gap: 12px; padding: 0 14px; }
  .home-header__badge { width: 40px; height: 40px; flex-basis: 40px; }
  .home-header__system { font-size: 10px; }
  .home-header__accent { display: none; }
  .home-hero { min-height: clamp(420px, 62svh, 560px); }
  .home-hero__overlay { background: linear-gradient(180deg, rgba(10, 22, 40, .46) 0%, rgba(10, 22, 40, .82) 100%); }
  .home-hero__content { width: 100%; min-width: 0; padding: clamp(20px, 5vh, 32px) 16px 24px; }
  .home-hero h1 { font-size: clamp(22px, 6vw, 28px); }
  .home-hero__description { font-size: 13px; }
  .home-actions { display: grid; grid-template-columns: minmax(0, 1fr); }
  .home-actions > .btn { width: 100%; }
  .home-features { padding: 40px 16px; }
  .home-features__heading { gap: 10px; margin-bottom: 12px; }
  .home-features__heading span { width: 28px; }
  .home-features__heading h2 { font-size: 21px; }
  .home-features__grid { grid-template-columns: minmax(0, 1fr); gap: 24px; }
  .home-feature { padding: 0 0 20px; }
  .home-feature:last-child { border-bottom: 0; }
  .home-footer { flex-direction: column; gap: 10px; padding: 18px 16px; }
  .home-footer__identity { justify-content: center; flex-wrap: wrap; gap: 8px; }
}
@media (max-width: 480px) {
  .login-page { padding: 1rem; }
  .login-card__seal { width: 76px; height: 76px; }
  .login-card__school { padding: 1rem; }
  .login-card__school-name { font-size: .95rem; }
  .login-card__form-wrap { padding: 1rem; }
}

/* DASHBOARD - Institutional */
.page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1.25rem;
  flex-wrap: wrap;
}

.page-header__actions {
  display: flex;
  gap: .4rem;
  flex-wrap: wrap;
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: .75rem;
  margin-bottom: 1rem;
}

.stat-card {
  padding: .85rem 1rem;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-left: 3px solid var(--border-strong);
  border-radius: var(--radius);
}

.stat-card--ok { border-left-color: var(--green-600); }
.stat-card--warn { border-left-color: var(--amber-600); }
.stat-card--err { border-left-color: var(--red-600); }
.stat-card__label { font-size: .7rem; font-weight: 500; color: var(--text-muted); letter-spacing: .04em; text-transform: uppercase; }
.stat-card__value { margin-top: .2rem; color: var(--text-main); font-size: 1.75rem; font-weight: 600; line-height: 1.1; }
.stat-card--ok .stat-card__value { color: var(--green-700); }
.stat-card--warn .stat-card__value { color: var(--amber-700); }
.stat-card--err .stat-card__value { color: var(--red-700); }
.stat-card__sub { margin-top: .15rem; color: var(--text-sub); font-size: .72rem; }

.rate-panel { padding: 1rem; margin-bottom: 1rem; }
.rate-panel__head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-bottom: .65rem; }
.rate-panel__title { display: flex; align-items: center; gap: .45rem; color: var(--text-main); font-size: .82rem; font-weight: 600; }
.rate-panel__title svg { color: var(--text-sub); }
.rate-panel__value { color: var(--text-main); font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace; font-size: 1.15rem; font-weight: 600; }
.rate-bar { display: flex; height: 10px; overflow: hidden; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg-sunken); }
.rate-bar__seg { height: 100%; transition: width .3s ease; }
.rate-bar__seg--present { background: var(--green-600); }
.rate-bar__seg--late { background: var(--amber-600); }
.rate-bar__seg--absent { background: var(--red-600); }
.rate-panel__legend { display: flex; gap: 1.25rem; flex-wrap: wrap; margin-top: .55rem; color: var(--text-sub); font-size: .75rem; }
.rate-panel__legend strong { color: var(--text-main); font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace; font-weight: 600; }
.dot { display: inline-block; width: 8px; height: 8px; margin-right: .35rem; border-radius: 2px; vertical-align: middle; }
.dot--present { background: var(--green-600); }
.dot--late { background: var(--amber-600); }
.dot--absent { background: var(--red-600); }

.dashboard-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1rem; }
.dashboard-grid > .card { min-width: 0; overflow: hidden; }
.dashboard-grid .data-table th,
.dashboard-grid .data-table td { padding: .4rem .55rem; }
.dashboard-grid .data-table th { font-size: .68rem; }
.dashboard-grid .data-table td { font-size: .78rem; }

.cell-name { color: var(--text-main); font-size: .82rem; font-weight: 600; }
.cell-sub { margin-top: 1px; color: var(--text-muted); font-size: .72rem; }
.mono { font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace; }
.center { text-align: center; }
.tone-ok { color: var(--green-700); font-weight: 600; }
.tone-warn { color: var(--amber-700); font-weight: 600; }
.tone-err { color: var(--red-700); font-weight: 600; }
.empty-row { padding: 2rem 1rem !important; color: var(--text-muted); font-size: .82rem; text-align: center; }
.text-link { padding: 0; border: 0; background: none; color: var(--text-secondary); font-size: .76rem; font-weight: 500; cursor: pointer; }
.text-link:hover { color: var(--text-primary); text-decoration: underline; }
.legend-inline { display: flex; gap: .75rem; color: var(--text-muted); font-size: .68rem; font-weight: 600; }
.rate-mini { display: flex; align-items: center; gap: .5rem; }
.rate-mini__track { flex: 1; min-width: 48px; height: 6px; overflow: hidden; border: 1px solid var(--border); border-radius: 3px; background: var(--bg-sunken); }
.rate-mini__fill { height: 100%; transition: width .3s ease; }
.rate-mini__fill--ok { background: var(--green-600); }
.rate-mini__fill--warn { background: var(--amber-600); }
.rate-mini__fill--err { background: var(--red-600); }
.rate-mini span { min-width: 36px; color: var(--text-sub); font-size: .74rem; text-align: right; }
html[data-theme='dark'] .stat-card { background: var(--bg-card); border-color: var(--border); }
html[data-theme='dark'] .rate-bar,
html[data-theme='dark'] .rate-mini__track { background: var(--bg-sunken); border-color: var(--border-strong); }

@media (max-width: 900px) {
  .dashboard-grid { grid-template-columns: minmax(0, 1fr); }
  .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 480px) {
  .page-header { gap: .65rem; }
  .page-header__actions { gap: .35rem; }
  .rate-panel__head { gap: .5rem; }
  .rate-panel__legend { gap: .5rem .85rem; }
}

/* === Dashboard === */
.dashboard-page { display: flex; flex-direction: column; gap: 16px; width: 100%; min-width: 0; }
.dashboard-page__header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 20px 24px; border: 1px solid var(--border-light); border-radius: 10px; background: linear-gradient(100deg, var(--surface) 0%, var(--surface-alt) 100%); }
.dashboard-page__eyebrow { margin: 0 0 4px; color: var(--text-muted); font-size: 10px; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase; }
.dashboard-page__header h1 { color: var(--text-primary); font-size: 26px; font-weight: 700; }
.dashboard-page__subtitle { margin: 4px 0 0; color: var(--text-muted); font-size: 13px; }
.dashboard-page__date { display: inline-flex; align-items: center; gap: 8px; color: var(--text-muted); font-size: 12px; white-space: nowrap; }
.dashboard-page__date svg { color: var(--navy-600); }
.dashboard-kpi-strip { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 16px; }
.dashboard-kpi { display: flex; min-width: 0; min-height: 132px; flex-direction: column; padding: 20px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
.dashboard-kpi__top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.dashboard-kpi__top p { margin: 0; color: var(--text-muted); font-size: 10px; font-weight: 600; letter-spacing: .6px; line-height: 1.35; text-transform: uppercase; }
.dashboard-kpi__icon { display: grid; flex: 0 0 32px; place-items: center; width: 32px; height: 32px; margin-top: -2px; border-radius: 8px; }
.dashboard-kpi__icon--navy, .dashboard-kpi__icon--slate { background: var(--info-bg); color: var(--info); }
.dashboard-kpi__icon--blue { background: var(--navy-50); color: var(--navy-600); }
.dashboard-kpi__icon--positive, .dashboard-kpi__icon--teal { background: var(--positive-bg); color: var(--positive); }
.dashboard-kpi__icon--warning { background: var(--warning-bg); color: var(--warning); }
.dashboard-kpi__value { margin-top: auto; color: var(--text-primary); font-size: 28px; font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; }
.dashboard-kpi__detail { margin-top: 5px; color: var(--text-muted); font-size: 10px; line-height: 1.35; }
.dashboard-main-grid { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, .85fr); gap: 16px; align-items: stretch; }
.dashboard-panel { min-width: 0; padding: 18px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
.dashboard-panel--notifications { grid-row: span 2; }
.dashboard-panel__heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; min-width: 0; margin-bottom: 14px; }
.dashboard-panel__heading-copy { min-width: 0; }
.dashboard-panel__title-row { display: flex; align-items: center; gap: 8px; color: var(--text-primary); }
.dashboard-panel__title-row svg { flex: 0 0 auto; color: var(--navy-600); }
.dashboard-panel__title-row h2 { color: var(--text-primary); font-size: 14px; font-weight: 600; }
.dashboard-panel__heading-copy > p { margin: 4px 0 0; color: var(--text-muted); font-size: 11px; }
.dashboard-range { display: inline-flex; align-items: center; gap: 6px; padding: 5px 8px; border: 1px solid var(--border); border-radius: 5px; color: var(--text-sub); font-size: 10px; white-space: nowrap; }
.dashboard-range svg { color: var(--text-muted); }
.dashboard-range select { max-width: 92px; border: 0; outline: 0; background: transparent; color: var(--text-secondary); font: inherit; cursor: pointer; }
.dashboard-legend { display: flex; flex-wrap: wrap; gap: 12px; margin: 2px 0 8px; }
.dashboard-legend > span { display: inline-flex; align-items: center; gap: 5px; color: var(--text-muted); font-size: 10px; }
.dashboard-legend__dot { display: inline-block; width: 7px; height: 7px; flex: 0 0 7px; border-radius: 50%; }
.dashboard-legend__dot--present { background: var(--positive); }
.dashboard-legend__dot--late { background: var(--warning); }
.dashboard-legend__dot--absent { background: var(--danger); }
.dashboard-line-chart, .dashboard-week-chart { display: block; width: 100%; height: auto; overflow: visible; }
.dashboard-chart__gridline { stroke: var(--border-light); stroke-width: 1; }
.dashboard-chart__axis-label, .dashboard-week-chart__date { fill: var(--text-muted); font-family: var(--font); font-size: 10px; }
.dashboard-chart__line { fill: none; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.dashboard-chart__line--present { stroke: var(--positive); }
.dashboard-chart__line--late { stroke: var(--warning); }
.dashboard-chart__line--absent { stroke: var(--danger); }
.dashboard-chart__point { stroke: var(--surface); stroke-width: 1.5; }
.dashboard-chart__point--present { fill: var(--positive); }
.dashboard-chart__point--late { fill: var(--warning); }
.dashboard-chart__point--absent { fill: var(--danger); }
.dashboard-table-wrap { max-height: 310px; overflow: auto; }
.dashboard-activity-table { width: 100%; border-collapse: collapse; font-size: 11px; }
.dashboard-activity-table th { padding: 8px 6px; border-bottom: 1px solid var(--border); color: var(--text-muted); font-size: 9px; font-weight: 600; letter-spacing: .5px; text-align: left; text-transform: uppercase; white-space: nowrap; }
.dashboard-activity-table td { padding: 8px 6px; border-bottom: 1px solid var(--border-light); color: var(--text-sub); vertical-align: middle; }
.dashboard-activity-table tbody tr:last-child td { border-bottom: 0; }
.dashboard-activity-table__name { display: block; overflow: hidden; color: var(--text-primary); font-size: 11px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.dashboard-activity-table__period { display: block; margin-top: 2px; color: var(--text-muted); font-size: 9px; }
.dashboard-activity-table__time { color: var(--text-secondary) !important; font-variant-numeric: tabular-nums; white-space: nowrap; }
.dashboard-status { display: inline-block; padding: 3px 6px; border-radius: 4px; font-size: 9px; font-weight: 600; text-transform: capitalize; white-space: nowrap; }
.dashboard-status--present { background: var(--positive-bg); color: var(--positive); }
.dashboard-status--late { background: var(--warning-bg); color: var(--warning); }
.dashboard-status--absent { background: var(--danger-bg); color: var(--danger); }
.dashboard-status--unknown { background: var(--neutral-bg); color: var(--neutral); }
.dashboard-rate-layout { display: grid; grid-template-columns: minmax(130px, .8fr) minmax(0, 1.2fr); align-items: center; gap: 18px; min-height: 190px; }
.dashboard-rate-summary { display: flex; flex-direction: column; align-items: center; text-align: center; }
.dashboard-donut { display: block; width: 138px; max-width: 100%; height: auto; }
.dashboard-donut__track, .dashboard-donut__progress { fill: none; stroke-width: 10; }
.dashboard-donut__track { stroke: var(--neutral-bg); }
.dashboard-donut__progress { stroke: var(--positive); stroke-linecap: round; }
.dashboard-donut__value { fill: var(--text-primary); font-family: var(--font); font-size: 19px; font-weight: 700; }
.dashboard-donut__caption { fill: var(--text-muted); font-family: var(--font); font-size: 6px; letter-spacing: .5px; }
.dashboard-rate-summary > p { margin: 4px 0 0; color: var(--text-primary); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; }
.dashboard-rate-summary > p span { color: var(--text-muted); font-weight: 400; }
.dashboard-rate-summary > small { color: var(--text-muted); font-size: 9px; }
.dashboard-rate-breakdown { display: grid; gap: 12px; }
.dashboard-rate-breakdown > div { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-bottom: 8px; border-bottom: 1px solid var(--border-light); color: var(--text-secondary); font-size: 11px; }
.dashboard-rate-breakdown > div:last-child { padding: 0; border: 0; }
.dashboard-rate-breakdown span { display: inline-flex; align-items: center; gap: 7px; }
.dashboard-rate-breakdown strong { color: var(--text-primary); font-size: 14px; font-variant-numeric: tabular-nums; }
.dashboard-rate-details { display: grid; gap: 14px; }
.dashboard-quick-stats { display: grid; gap: 0; }
.dashboard-quick-stats h3 { margin: 0 0 4px; color: var(--text-primary); font-size: 11px; font-weight: 600; }
.dashboard-quick-stats > div { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px 10px; padding: 12px 0; border-bottom: 1px solid var(--border-light); }
.dashboard-quick-stats > div:first-child { padding-top: 0; }
.dashboard-quick-stats > div:last-child { padding-bottom: 0; border-bottom: 0; }
.dashboard-quick-stats span { color: var(--text-muted); font-size: 10px; }
.dashboard-quick-stats strong { color: var(--text-primary); font-size: 13px; font-weight: 600; text-align: right; }
.dashboard-quick-stats small { grid-column: 1 / -1; color: var(--text-muted); font-size: 9px; }
.dashboard-week-chart__bar { rx: 2px; }
.dashboard-week-chart__bar--present { fill: var(--positive); }
.dashboard-week-chart__bar--late { fill: var(--warning); }
.dashboard-week-chart__bar--absent { fill: var(--danger); }
.dashboard-notifications { display: grid; gap: 0; padding: 0; margin: 0; list-style: none; }
.dashboard-notifications li { display: grid; grid-template-columns: 8px minmax(0, 1fr) auto; align-items: center; gap: 9px; padding: 11px 0; border-bottom: 1px solid var(--border-light); }
.dashboard-notifications li:last-child { border-bottom: 0; }
.dashboard-notifications__dot { width: 7px; height: 7px; border-radius: 50%; }
.dashboard-notifications__dot--danger { background: var(--danger); }
.dashboard-notifications__dot--warning { background: var(--warning); }
.dashboard-notifications__dot--info { background: var(--info); }
.dashboard-notifications__title { color: var(--text-secondary); font-size: 11px; line-height: 1.4; }
.dashboard-notifications time { color: var(--text-muted); font-size: 9px; white-space: nowrap; }
.dashboard-text-link { display: inline-flex; align-items: center; gap: 5px; padding: 2px 0; border: 0; background: transparent; color: var(--navy-600); font-family: inherit; font-size: 10px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.dashboard-text-link:hover { color: var(--text-primary); text-decoration: underline; }
.dashboard-quick-actions { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.dashboard-action { display: flex; align-items: center; gap: 11px; min-width: 0; padding: 14px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); color: var(--text-primary); text-align: left; cursor: pointer; transition: border-color .15s ease, background .15s ease; }
.dashboard-action:hover { border-color: var(--border-strong); background: var(--surface-alt); }
.dashboard-action:focus-visible, .dashboard-text-link:focus-visible { outline: 2px solid var(--navy-500); outline-offset: 2px; }
.dashboard-action__icon { display: grid; flex: 0 0 36px; place-items: center; width: 36px; height: 36px; border-radius: 8px; background: var(--info-bg); color: var(--info); }
.dashboard-action__copy { display: grid; min-width: 0; gap: 3px; }
.dashboard-action__copy strong { overflow: hidden; color: var(--text-primary); font-size: 11px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.dashboard-action__copy small { overflow: hidden; color: var(--text-muted); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }

@media (max-width: 1199px) {
  .dashboard-kpi-strip { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .dashboard-main-grid { grid-template-columns: minmax(0, 1fr); }
  .dashboard-panel--notifications { grid-row: auto; }
}

@media (max-width: 899px) {
  .dashboard-page { gap: 12px; }
  .dashboard-page__header { align-items: flex-start; padding: 16px; }
  .dashboard-page__header h1 { font-size: 22px; }
  .dashboard-page__date { font-size: 10px; }
  .dashboard-kpi-strip { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
  .dashboard-kpi { min-height: 110px; padding: 12px; }
  .dashboard-kpi__value { font-size: 22px; }
  .dashboard-main-grid { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .dashboard-panel { padding: 14px; }
  .dashboard-section-column { display: none; }
  .dashboard-rate-layout { min-height: 0; }
  .dashboard-quick-actions { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .dashboard-action { padding: 11px; }
}

@media (max-width: 480px) {
  .dashboard-page__header { flex-direction: column; gap: 8px; }
  .dashboard-page__date { align-self: flex-start; }
  .dashboard-kpi__top p { font-size: 9px; }
  .dashboard-kpi__icon { flex-basis: 28px; width: 28px; height: 28px; }
  .dashboard-kpi__icon svg { width: 17px; height: 17px; }
  .dashboard-kpi__value { font-size: 20px; }
  .dashboard-rate-layout { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
  .dashboard-donut { width: 118px; }
  .dashboard-notifications li { grid-template-columns: 8px minmax(0, 1fr); }
  .dashboard-notifications time { grid-column: 2; }
  .dashboard-action { gap: 8px; }
  .dashboard-action__icon { flex-basis: 30px; width: 30px; height: 30px; }
  .dashboard-action__copy strong { font-size: 10px; }
}

/* STUDENTS - Toolbar, dense table, compact actions, modal sections */
.toolbar {
  display: flex;
  gap: .65rem;
  margin-bottom: 1rem;
  flex-wrap: wrap;
}

.toolbar__search {
  position: relative;
  display: flex;
  align-items: center;
  gap: .4rem;
  min-height: 42px;
  flex: 1;
  min-width: 220px;
  max-width: 360px;
  padding: 0 .55rem;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--surface);
}

.toolbar__search svg { color: var(--text-muted); flex-shrink: 0; }
.toolbar__input { flex: 1; min-width: 0; padding: .4rem 0; border: 0; outline: 0; background: transparent; color: var(--text-main); font-size: .9rem; }
.toolbar__input::placeholder { color: var(--text-muted); }
.toolbar__search:focus-within { border-color: var(--navy-700); box-shadow: 0 0 0 3px rgba(30, 73, 118, .15); }
.toolbar__select { width: auto; min-width: 140px; min-height: 42px; font-size: .9rem; }

.students-table-card { min-width: 0; overflow: hidden; border-radius: 8px; background: var(--surface); box-shadow: 0 8px 22px rgba(10, 22, 40, .07); }
.students-table { width: 100%; min-width: 0; table-layout: fixed; }
.students-table th { padding: .8rem .65rem; font-size: .78rem; }
.students-table tbody td { padding: .75rem .6rem; font-size: .9rem; line-height: 1.4; }
.students-table .cell-name { font-size: .92rem; font-weight: 600; color: var(--text-primary); }
.students-table__id { font-size: .8rem !important; white-space: normal; overflow-wrap: anywhere; }
.students-table__phone { font-size: .8rem !important; white-space: nowrap; }
.students-table th:first-child,
.students-table td:first-child { width: 11%; }
.students-table th:nth-child(2),
.students-table td:nth-child(2) { width: 15%; }
.students-table th:nth-child(3),
.students-table td:nth-child(3) { width: 7%; }
.students-table th:nth-child(4),
.students-table td:nth-child(4) { width: 12%; }
.students-table th:nth-child(5),
.students-table td:nth-child(5) { width: 7%; }
.students-table th:nth-child(6),
.students-table td:nth-child(6) { width: 9%; }
.students-table th:nth-child(7),
.students-table td:nth-child(7) { width: 8%; }
.students-table th:last-child,
.students-table td:last-child { width: 31%; }
.students-table td.right,
.students-table th.right { text-align: right; }
.students-table__meta { display: none; }

.row-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: nowrap;
  gap: .2rem;
}

.row-actions .btn { min-width: 0; padding: .22rem .5rem; font-size: .7rem; gap: .25rem; white-space: nowrap; }
.students-table tbody .row-actions .btn {
  min-height: 32px;
  padding: .25rem .4rem;
  font-size: .78rem;
  line-height: 1.2;
  gap: .2rem;
}
.students-table tbody .row-actions .btn svg { width: 10px; height: 10px; }
html[data-theme='dark'] .students-table tbody .row-actions .table-action--edit,
html[data-theme='dark'] .students-table tbody .row-actions .table-action--preview,
html[data-theme='dark'] .students-table tbody .row-actions .table-action--export {
  border-color: #3a5778;
  background: #182739;
  color: #c5dcf5;
}
html[data-theme='dark'] .students-table tbody .row-actions .table-action--edit:hover,
html[data-theme='dark'] .students-table tbody .row-actions .table-action--preview:hover,
html[data-theme='dark'] .students-table tbody .row-actions .table-action--export:hover {
  background: #223a58;
  color: #ffffff;
}
.row-actions .btn svg { width: 11px; height: 11px; }
.table-footer { padding: .55rem .85rem; border-top: 1px solid var(--border); background: var(--bg-hover); color: var(--text-muted); font-size: .75rem; }

.modal-section { margin-bottom: 1.1rem; }
.modal-section:last-child { margin-bottom: 0; }
.modal-section__label { margin-bottom: .55rem; padding-bottom: .35rem; border-bottom: 1px solid var(--border-subtle); color: var(--text-muted); font-size: .68rem; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; }
.modal-section__hint { margin: -.25rem 0 .55rem; color: var(--text-muted); font-size: .74rem; }
.student-form-grid { display: grid; gap: .75rem; }
.student-form-grid--three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.student-form-grid--two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.student-phone-field { margin-top: .75rem; }
.student-photo-preview { display: block; width: 76px; height: 90px; margin-top: 8px; border: 1px solid var(--border); border-radius: var(--radius-sm); object-fit: cover; }
.modal-overlay.student-form-modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  overflow-y: auto;
  background: rgba(5, 12, 22, .68);
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}
.modal.student-form-modal {
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  width: min(620px, calc(100vw - 32px));
  max-width: 620px;
  max-height: min(90vh, 820px);
  max-height: min(90dvh, 820px);
  margin: auto;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-primary);
  box-shadow: 0 24px 72px rgba(0, 0, 0, .32);
}
.student-form-modal .modal-header,
.student-form-modal .modal-footer {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: .75rem;
  padding: .75rem 1rem;
  background: var(--surface);
}
.student-form-modal .modal-header { border-bottom: 1px solid var(--border); }
.student-form-modal .modal-title { color: var(--text-primary); font-size: .95rem; font-weight: 700; }
.student-form-modal .modal-body {
  flex: 1 1 auto;
  min-height: 0;
  max-height: none;
  padding: 1rem;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.student-form-modal .modal-footer { justify-content: flex-end; border-top: 1px solid var(--border); }

@media (max-width: 640px) {
  .modal-overlay.student-form-modal-overlay { align-items: flex-start; padding: 8px; }
  .modal.student-form-modal {
    width: calc(100vw - 16px);
    max-height: calc(100vh - 16px);
    max-height: calc(100dvh - 16px);
    margin: auto 0;
  }
  .student-form-modal .modal-body { padding: .8rem; }
}

html[data-theme='dark'] .toolbar__search { background: var(--bg-card); border-color: var(--border); }
html[data-theme='dark'] .table-footer { background: var(--bg-hover); border-color: var(--border); }

@media (max-width: 640px) {
  .toolbar__search { min-width: min(220px, 100%); max-width: none; }
  .toolbar__select { flex: 1; min-width: 140px; }
  .student-form-grid--three,
  .student-form-grid--two { grid-template-columns: minmax(0, 1fr); }
  .student-form-modal .modal-body { max-height: 65vh; }
}

/* SCANNER - Institutional gate terminal */
.scanner-page { display: grid; gap: 1rem; min-width: 0; }
.scanner-header-actions { align-items: center; }
.scanner-grid { display: grid; grid-template-columns: minmax(280px, 340px) minmax(0, 1fr); gap: 1rem; align-items: start; min-width: 0; }
.scanner-side { display: grid; gap: .75rem; min-width: 0; }

.scanner-result {
  display: flex;
  align-items: center;
  gap: 1rem;
  min-height: 132px;
  padding: 1rem;
  border-left: 4px solid var(--border-strong);
}
.scanner-result.is-present { border-left-color: var(--green-600); }
.scanner-result.is-late { border-left-color: var(--amber-600); }
.scanner-result.is-error { border-left-color: var(--red-600); }
.scanner-result__photo { display: grid; place-items: center; flex: 0 0 92px; width: 92px; height: 92px; overflow: hidden; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-hover); color: var(--text-muted); }
.scanner-result__photo img { width: 100%; height: 100%; object-fit: cover; }
.scanner-result__placeholder { display: grid; place-items: center; width: 100%; height: 100%; }
.scanner-result__details { flex: 1; min-width: 0; }
.scanner-result__status { display: flex; align-items: center; gap: .4rem; color: var(--text-sub); font-size: .76rem; }
.scanner-result__status time { margin-left: auto; color: var(--text-muted); font-family: ui-monospace, monospace; font-size: .72rem; }
.scanner-result__status.status-present { color: var(--green-700); }
.scanner-result__status.status-late { color: var(--amber-700); }
.scanner-result__status.status-error { color: var(--red-700); }
.scanner-result__details h2 { margin-top: .35rem; font-size: 1.1rem; overflow-wrap: anywhere; }
.scanner-result__id,
.scanner-result__section,
.scanner-result__message,
.scanner-result__sms { margin: .2rem 0 0; color: var(--text-sub); font-size: .76rem; overflow-wrap: anywhere; }
.scanner-result__id { color: var(--text-muted); font-family: ui-monospace, monospace; }
.scanner-result__sms strong { color: var(--text-main); }
.scanner-result__empty { display: flex; align-items: center; gap: .75rem; color: var(--text-muted); }
.scanner-result__empty > svg { flex: 0 0 auto; }
.scanner-result__empty div { display: grid; gap: .15rem; }
.scanner-result__empty strong { color: var(--text-sub); font-size: .85rem; }
.scanner-result__empty span { font-size: .76rem; }

.scanner-clock { overflow: hidden; }
.scanner-clock__face { padding: 1rem; background: var(--navy-900); color: #fff; text-align: center; }
.scanner-clock__time { font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace; font-size: 2rem; font-weight: 500; letter-spacing: .04em; line-height: 1; }
.scanner-clock__date { margin-top: .35rem; color: #8aa4bd; font-size: .7rem; letter-spacing: .06em; text-transform: uppercase; }
.scanner-clock__cutoff { display: inline-flex; align-items: center; gap: .35rem; margin-top: .65rem; padding: .3rem .65rem; border-radius: var(--radius-sm); font-size: .68rem; font-weight: 600; letter-spacing: .04em; }
.scanner-clock__cutoff.is-present { background: rgba(21, 128, 61, .2); color: #86efac; }
.scanner-clock__cutoff.is-late { background: rgba(220, 38, 38, .2); color: #fca5a5; }
.scanner-clock__foot { padding: .55rem .85rem; border-top: 1px solid var(--border); background: var(--bg-hover); color: var(--text-muted); font-size: .72rem; text-align: center; }
.scanner-clock__foot strong { color: var(--text-main); font-family: ui-monospace, monospace; font-weight: 600; }
.scanner-device__row { display: flex; justify-content: space-between; gap: .75rem; padding: .55rem .85rem; border-top: 1px solid var(--border); font-size: .75rem; }
.scanner-device__row > span { color: var(--text-muted); }
.scanner-device__row strong { color: var(--text-main); font-weight: 600; text-align: right; }
.device-dot { display: inline-block; width: 8px; height: 8px; margin-right: .4rem; border-radius: 50%; background: var(--text-muted); }
.device-dot.is-on { background: var(--positive); }
.device-dot.is-off { background: var(--danger); }
.scanner-device__note { display: flex; align-items: flex-start; gap: .45rem; margin: .5rem .75rem .75rem; padding: .6rem .7rem; border: 1px solid var(--info-border); border-radius: var(--radius-sm); background: var(--info-bg); color: var(--text-sub); font-size: .72rem; line-height: 1.5; }
.scanner-device__note svg { flex: 0 0 auto; margin-top: 2px; color: var(--navy-600); }
.scanner-input-card .field-hint { margin-top: .5rem; }
.scanner-input { min-height: 48px; font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace !important; font-size: .9rem !important; }
.scanner-period-list { padding: 0 .75rem; }
.scanner-period-row { display: flex; justify-content: space-between; gap: .75rem; padding: .45rem .15rem; border-bottom: 1px solid var(--border-light); color: var(--text-sub); font-size: .76rem; }
.scanner-period-row span:first-child { color: var(--text-primary); font-weight: 600; }
.scanner-rules { padding: .6rem .85rem .2rem; }
.scanner-rules p { margin: .25rem 0; color: var(--text-sub); font-size: .73rem; line-height: 1.45; }
.scanner-rules strong { color: var(--text-main); }
.scanner-session-header { margin: .25rem .85rem 0; padding-top: .65rem; border-top: 1px solid var(--border); }

.scanner-summary { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; padding: .75rem; }
.scanner-summary__cell { padding: .5rem .35rem; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg-card); text-align: center; }
.scanner-summary__cell--ok { border-left: 3px solid var(--green-600); }
.scanner-summary__cell--warn { border-left: 3px solid var(--amber-600); }
.scanner-summary__cell--err { border-left: 3px solid var(--red-600); }
.scanner-summary__value { color: var(--text-main); font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace; font-size: 1.35rem; font-weight: 600; line-height: 1.1; }
.scanner-summary__cell--ok .scanner-summary__value { color: var(--green-700); }
.scanner-summary__cell--warn .scanner-summary__value { color: var(--amber-700); }
.scanner-summary__cell--err .scanner-summary__value { color: var(--red-700); }
.scanner-summary__label { margin-top: .15rem; color: var(--text-muted); font-size: .66rem; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; }

.scanner-log { display: flex; flex-direction: column; min-width: 0; min-height: 420px; overflow: hidden; }
.scanner-log__actions { display: flex; align-items: center; gap: .55rem; }
.scanner-log__count { color: var(--text-muted); font-family: ui-monospace, monospace; font-size: .74rem; }
.scanner-log__body { flex: 1; min-height: 0; overflow-y: auto; }
.scanner-log__empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .5rem; padding: 3rem 1rem; text-align: center; }
.scanner-log__empty-icon { display: grid; place-items: center; width: 56px; height: 56px; margin-bottom: .25rem; border-radius: 50%; background: var(--bg-sunken); color: var(--text-muted); }
.scanner-log__empty-title { margin: 0; color: var(--text-sub); font-size: .9rem; font-weight: 600; }
.scanner-log__empty-sub { margin: 0; color: var(--text-muted); font-size: .78rem; }
.scanner-log__row { display: flex; align-items: flex-start; gap: .65rem; padding: .7rem .9rem; border-bottom: 1px solid var(--border-subtle); }
.scanner-log__row:last-child { border-bottom: 0; }
.scanner-log__row.is-present { border-left: 3px solid var(--green-600); }
.scanner-log__row.is-late { border-left: 3px solid var(--amber-600); }
.scanner-log__row.is-error { border-left: 3px solid var(--red-600); }
.scanner-log__row.is-warning { border-left: 3px solid var(--warning); }
.scanner-log__icon { flex: 0 0 auto; margin-top: 2px; color: var(--text-sub); }
.scanner-log__row.is-present .scanner-log__icon { color: var(--green-600); }
.scanner-log__row.is-late .scanner-log__icon { color: var(--amber-600); }
.scanner-log__row.is-error .scanner-log__icon { color: var(--red-600); }
.scanner-log__row.is-warning .scanner-log__icon,
.scanner-log__row.is-warning .scanner-log__message { color: var(--warning); }
.scanner-log__content { flex: 1; min-width: 0; }
.scanner-log__head { display: flex; align-items: baseline; justify-content: space-between; gap: .5rem; flex-wrap: wrap; }
.scanner-log__name { color: var(--text-main); font-size: .84rem; font-weight: 600; overflow-wrap: anywhere; }
.scanner-log__time { flex: 0 0 auto; color: var(--text-muted); font-family: ui-monospace, monospace; font-size: .72rem; }
.scanner-log__sub { margin-top: 1px; color: var(--text-sub); font-size: .74rem; }
.scanner-log__message { margin-top: .3rem; color: var(--text-sub); font-size: .74rem; overflow-wrap: anywhere; }
.scanner-log__row.is-present .scanner-log__message { color: var(--green-700); }
.scanner-log__row.is-late .scanner-log__message { color: var(--amber-700); }
.scanner-log__row.is-error .scanner-log__message { color: var(--red-700); }
html[data-theme='dark'] .scanner-clock__face { background: #010409; }

/* Compact student row actions for 1280px layouts. */
.data-table .row-actions .btn {
  padding: .2rem .42rem;
  font-size: .68rem;
  gap: .2rem;
}

.data-table .row-actions .btn svg {
  width: 10px;
  height: 10px;
}

.students-table th:last-child,
.students-table td:last-child {
  padding-left: .5rem;
  padding-right: .5rem;
}

.students-table td:last-child {
  white-space: normal;
}
.students-table .row-actions { flex-wrap: wrap; }

@media (max-width: 1100px) {
  .students-table { width: 100%; min-width: 0; table-layout: fixed; }
  .students-table th:nth-child(3),
  .students-table td:nth-child(3),
  .students-table th:nth-child(4),
  .students-table td:nth-child(4),
  .students-table th:nth-child(5),
  .students-table td:nth-child(5),
  .students-table th:nth-child(6),
  .students-table td:nth-child(6) { display: none; }
  .students-table th:first-child,
  .students-table td:first-child { width: 140px; }
  .students-table th:nth-child(7),
  .students-table td:nth-child(7) { width: 90px; }
  .students-table th:last-child,
  .students-table td:last-child { width: 220px; white-space: normal; }
  .students-table .row-actions { justify-content: flex-start; flex-wrap: wrap; }
  .students-table__meta {
    display: block;
    margin-top: 3px;
    color: var(--text-muted);
    font-size: .68rem;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
}

.students-table th:nth-child(6),
.students-table td:nth-child(6) {
  padding-left: .6rem;
  padding-right: .6rem;
}

.sms-logs-table {
  min-width: 1024px;
  table-layout: fixed;
}

.sms-logs-table th {
  white-space: nowrap;
  overflow-wrap: normal;
}
.sms-logs-table thead th:not(.sortable) { padding: 9px 8px; font-size: 10px; }
.sms-logs-table .table-sort-button { min-height: 38px; gap: .25rem; padding: 8px; font-size: 10px; }

.sms-logs-table th:nth-child(1) { width: 16%; }
.sms-logs-table th:nth-child(2) { width: 15%; }
.sms-logs-table th:nth-child(3) { width: 7%; }
.sms-logs-table th:nth-child(4) { width: 13%; }
.sms-logs-table th:nth-child(5) { width: 13%; white-space: normal; }
.sms-logs-table th:nth-child(6) { width: 7%; }
.sms-logs-table th:nth-child(7) { width: 7%; }
.sms-logs-table th:nth-child(8) { width: 13%; }
.sms-logs-table th:nth-child(9) { width: 9%; }

.sms-logs-table td:nth-child(1),
.sms-logs-table td:nth-child(2),
.sms-logs-table td:nth-child(3),
.sms-logs-table td:nth-child(4),
.sms-logs-table td:nth-child(7),
.sms-logs-table td:nth-child(8) {
  overflow-wrap: anywhere;
}

.sms-logs-table td:nth-child(5) .badge {
  white-space: normal;
  overflow-wrap: anywhere;
}
html[data-theme='dark'] .scanner-summary__cell { background: var(--bg-card); border-color: var(--border); }

@media (max-width: 900px) {
  .scanner-grid { grid-template-columns: minmax(0, 1fr); }
  .scanner-side { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
  .scanner-side > .card:last-child { grid-column: 1 / -1; }
}

@media (max-width: 640px) {
  .scanner-header-actions { width: 100%; justify-content: flex-start; }
  .scanner-side { grid-template-columns: minmax(0, 1fr); }
  .scanner-side > .card:last-child { grid-column: auto; }
  .scanner-result { align-items: flex-start; gap: .75rem; padding: .75rem; }
  .scanner-result__photo { flex-basis: 64px; width: 64px; height: 64px; }
  .scanner-result__details h2 { font-size: .95rem; }
  .scanner-clock__time { font-size: 1.75rem; }
  .scanner-log { min-height: 320px; }
}

/* SETTINGS - File 8 Part A */
.settings-layout { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 1rem; align-items: start; }
.settings-tabs { position: sticky; top: .75rem; display: flex; flex-direction: column; gap: 2px; padding: .35rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-card); }
.settings-tab { display: flex; align-items: center; gap: .55rem; padding: .5rem .65rem; border: 0; border-left: 3px solid transparent; border-radius: var(--radius-sm); background: transparent; color: var(--text-sub); font-family: inherit; font-size: .82rem; font-weight: 500; text-align: left; white-space: nowrap; cursor: pointer; transition: background .12s ease, color .12s ease, border-color .12s ease; }
.settings-tab svg { flex-shrink: 0; color: var(--text-muted); }
.settings-tab:hover { background: var(--bg-hover); color: var(--text-main); }
.settings-tab.is-active { border-left-color: var(--gold-500); background: var(--navy-50); color: var(--navy-800); font-weight: 600; }
.settings-tab.is-active svg { color: var(--gold-600); }
.settings-content { min-width: 0; }
.settings-panel { overflow: hidden; }
.settings-section { display: grid; gap: .85rem; padding: 1.15rem 1.25rem; }
.settings-section__title { display: flex; align-items: center; gap: .35rem; margin: 0; padding-bottom: .45rem; border-bottom: 1px solid var(--border-subtle); color: var(--text-main); font-size: .82rem; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; }
.settings-section__title--spaced { margin-top: .4rem; }
.settings-section__hint { margin: -.25rem 0 .25rem; color: var(--text-muted); font-size: .76rem; line-height: 1.5; }
.settings-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .75rem; }
.settings-time-input { width: auto; }
.settings-number-input { width: 120px; }
.theme-switch { display: inline-flex; gap: .35rem; width: fit-content; padding: .25rem; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg-sunken); }
.theme-switch__option { display: inline-flex; align-items: center; gap: .4rem; padding: .4rem .85rem; border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent; color: var(--text-sub); font-family: inherit; font-size: .82rem; font-weight: 500; cursor: pointer; transition: background .12s ease, color .12s ease, border-color .12s ease; }
.theme-switch__option:hover { color: var(--text-main); }
.theme-switch__option.is-active { border-color: var(--border); background: var(--bg-card); color: var(--text-main); font-weight: 600; box-shadow: 0 1px 2px rgba(31, 35, 40, .06); }
.settings-checkboxes { display: grid; gap: .55rem; }
.checkbox-row { display: flex; align-items: flex-start; gap: .55rem; color: var(--text-main); font-size: .82rem; line-height: 1.4; cursor: pointer; }
.checkbox-row input[type="checkbox"] { flex-shrink: 0; width: 16px; height: 16px; margin-top: 1px; accent-color: var(--navy-800); }
.settings-form { display: grid; gap: .65rem; }
.settings-footer { display: flex; justify-content: flex-end; padding: .85rem 1.15rem; border-top: 1px solid var(--border); background: var(--bg-hover); }
html[data-theme='dark'] .settings-tab.is-active { background: var(--navy-50); color: var(--navy-800); }
html[data-theme='dark'] .theme-switch { background: var(--bg-sunken); }
html[data-theme='dark'] .theme-switch__option.is-active { background: var(--bg-hover); box-shadow: none; }

@media (max-width: 780px) {
  .settings-layout { grid-template-columns: minmax(0, 1fr); }
  .settings-tabs { position: static; flex-direction: row; overflow-x: auto; }
  .settings-tab { border-left: 0; border-bottom: 3px solid transparent; }
  .settings-tab.is-active { border-left: 0; border-bottom-color: var(--gold-500); }
}

/* ═══════════════════════════════════════════════════════════════════════
   APP HEADER — Two-strip institutional header
   Overrides the previous single-strip header
   ═══════════════════════════════════════════════════════════════════════ */

.app-gov-strip {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: .5rem;
  padding: .3rem 1rem;
  background: #e9ecf0;
  border-bottom: 1px solid #d0d7de;
  color: #57606a;
  font-size: 11px;
  letter-spacing: .02em;
  flex-shrink: 0;
}
.app-gov-strip__sep { color: #8a959e; }

.app-topbar {
  display: flex;
  align-items: center;
  gap: 1rem;
  min-height: 56px;
  padding: 0 1rem;
  flex-shrink: 0;
  background: var(--header-bg);
  color: #fff;
  border-bottom: 1px solid rgba(255, 255, 255, .08);
}

.app-topbar__menu {
  display: none;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid rgba(255, 255, 255, .15);
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, .06);
  color: #fff;
  cursor: pointer;
}

.app-topbar__title {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
  min-width: 0;
  flex-shrink: 0;
}
.app-topbar__title strong {
  color: #fff;
  font-size: .85rem;
  font-weight: 600;
}
.app-topbar__title span {
  margin-top: 1px;
  color: #8aa4bd;
  font-size: .62rem;
  letter-spacing: .06em;
  text-transform: uppercase;
}

.app-topbar__right {
  display: flex;
  align-items: center;
  gap: 1.25rem;
  margin-left: auto;
  min-width: 0;
}

.app-topbar__clock {
  display: flex;
  align-items: baseline;
  gap: .55rem;
  white-space: nowrap;
  color: #c8ddf5;
}
.app-topbar__clock-time {
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: .82rem;
  font-weight: 500;
  color: #fff;
  letter-spacing: .02em;
  font-variant-numeric: tabular-nums;
}
.app-topbar__clock-date {
  font-size: .7rem;
  color: #8aa4bd;
  padding-left: .55rem;
  border-left: 1px solid rgba(255, 255, 255, .15);
}

.app-topbar .companion-entry {
  margin: 0;
}
.app-topbar .companion-orb {
  width: 30px;
  height: 30px;
}

.app-topbar__user {
  position: relative;
  flex-shrink: 0;
}
.app-topbar .account-trigger {
  display: flex;
  align-items: center;
  gap: .5rem;
  height: 36px;
  padding: 3px 10px 3px 4px;
  border: 1px solid rgba(224, 172, 64, .45);
  border-radius: 999px;
  background: rgba(255, 255, 255, .05);
  color: #fff;
  cursor: pointer;
  transition: background .15s ease, border-color .15s ease;
}
.app-topbar .account-trigger:hover {
  background: rgba(224, 172, 64, .16);
  border-color: var(--gold-400);
}
.app-topbar .account-trigger-avatar {
  position: relative;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--gold-500);
  color: var(--navy-950);
  font-size: .72rem;
  font-weight: 700;
}
.app-topbar .account-trigger-status {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 8px;
  height: 8px;
  border: 2px solid var(--navy-900);
  border-radius: 50%;
  background: var(--green-600);
}
.app-topbar .account-trigger-copy {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  line-height: 1.15;
  text-align: left;
}
.app-topbar .account-trigger-copy strong { font-size: .74rem; font-weight: 600; }
.app-topbar .account-trigger-copy small {
  margin-top: 1px;
  color: #8aa4bd;
  font-size: .58rem;
  letter-spacing: .06em;
  text-transform: uppercase;
}
.app-topbar .account-trigger-chevron { color: #8aa4bd; margin-left: 2px; }

.app-topbar__user .account-menu {
  position: absolute;
  top: calc(100% + .5rem);
  right: 0;
  z-index: 80;
  width: 15rem;
}

@media (max-width: 900px) {
  .app-gov-strip { font-size: 10px; padding: .25rem .75rem; }
  .app-topbar__menu { display: grid; }
  .app-topbar__title span { display: none; }
  .app-topbar__right { gap: .75rem; }
  .app-topbar__clock-date { display: none; }
  .app-topbar .account-trigger-copy { display: none; }
  .app-topbar .account-trigger { padding: 3px; border-radius: 50%; }
}

@media (max-width: 520px) {
  .settings-section { padding: .9rem; }
  .settings-form-grid { grid-template-columns: minmax(0, 1fr); }
}

/* REMAINING PAGES - Token cleanup, File 8 Part B */
.reports-tabs { display: flex; gap: .25rem; margin-bottom: 1rem; border-bottom: 1px solid var(--border); }
.reports-tab { display: inline-flex; align-items: center; gap: .4rem; padding: .55rem .9rem; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--text-muted); font-family: inherit; font-size: .82rem; font-weight: 500; cursor: pointer; transition: color .12s ease, border-color .12s ease; }
.reports-tab:hover { color: var(--text-main); }
.reports-tab.is-active { border-bottom-color: var(--navy-800); color: var(--text-primary); font-weight: 600; }
.report-stat-card { padding: .85rem 1rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-card); }
.table-actions { display: inline-flex; align-items: center; justify-content: flex-end; gap: .2rem; }
.table-actions .btn { padding: .22rem .5rem; font-size: .7rem; gap: .25rem; }
.table-actions .btn svg { width: 11px; height: 11px; }
.sections-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: .75rem; }
.section-card { padding: .85rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-card); }
.section-card__head { display: flex; align-items: flex-start; justify-content: space-between; gap: .5rem; margin-bottom: .55rem; }
.section-card__name { color: var(--text-main); font-size: .88rem; font-weight: 600; }
.section-card__sub { margin-top: 1px; color: var(--text-muted); font-size: .74rem; }
.section-card__row { display: flex; justify-content: space-between; gap: .5rem; padding: .25rem 0; font-size: .78rem; }
.section-card__row span:first-child { color: var(--text-muted); }
.section-card__row span:last-child { color: var(--text-main); font-weight: 500; }
.section-card__actions { display: grid; grid-template-columns: 1fr 1fr; gap: .4rem; margin-top: .65rem; padding-top: .65rem; border-top: 1px solid var(--border-subtle); }
.filter-row { display: flex; flex-wrap: wrap; gap: .4rem; margin-bottom: .85rem; }
.filter-chip { padding: .3rem .7rem; border: 1px solid var(--border); border-radius: 999px; background: var(--bg-card); color: var(--text-sub); font-family: inherit; font-size: .74rem; font-weight: 500; cursor: pointer; transition: background .12s ease, color .12s ease, border-color .12s ease; }
.filter-chip:hover { background: var(--bg-hover); }
.filter-chip.is-active { border-color: var(--navy-800); background: var(--navy-800); color: #fff; font-weight: 600; }
.action-chip { display: inline-block; padding: 2px 7px; border-radius: var(--radius-sm); font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace; font-size: .7rem; font-weight: 500; white-space: nowrap; }
.attendance-filters { display: flex; align-items: end; flex-wrap: wrap; gap: .5rem; margin-bottom: .85rem; padding: .75rem .9rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-card); }
.attendance-filters__field { display: flex; flex-direction: column; gap: .25rem; min-width: 0; }
.attendance-filters__label { color: var(--text-muted); font-size: .68rem; font-weight: 500; letter-spacing: .04em; text-transform: uppercase; }
.empty-state { display: flex; flex-direction: column; align-items: center; padding: 3rem 1rem; text-align: center; }
.empty-state__icon { width: 32px; height: 32px; margin: 0 auto 12px; color: var(--border-strong); }
.empty-state__title { margin-bottom: 4px; color: var(--text-secondary); font-size: 14px; font-weight: 500; }
.empty-state__subtitle { margin: 0; color: var(--text-light); font-size: 12px; }
.empty-state-cell { padding: 0 !important; }
.logs-table-wrapper { max-height: 70vh; overflow: auto; }
.card-header .btn + .btn { margin-left: .35rem; }
.section-actions .btn,
.student-actions .btn { min-width: 0; padding: .22rem .5rem; font-size: .7rem; }
.dashboard-stat { display: block !important; padding: .85rem 1rem !important; border: 1px solid var(--border) !important; border-radius: var(--radius) !important; background: var(--bg-card) !important; color: var(--text-main) !important; }
.dashboard-stat-title,
.dashboard-stat-value,
.dashboard-stat-desc { color: inherit !important; font-family: inherit !important; }
.dashboard-stat-value { margin: .2rem 0 !important; font-size: 1.5rem !important; font-weight: 600 !important; }
.dashboard-stat-title { color: var(--text-muted) !important; font-size: .7rem !important; font-weight: 500 !important; letter-spacing: .04em !important; text-transform: uppercase !important; }
.dashboard-stat-desc { color: var(--text-sub) !important; font-size: .72rem !important; }
.dashboard-stat-icon { display: none !important; }
.dashboard-rate-panel,
.login-theme-form,
.dashboard-panel { background: var(--bg-card) !important; box-shadow: none !important; }

@media (max-width: 520px) {
  .reports-tabs { overflow-x: auto; }
  .reports-tab { white-space: nowrap; }
  .sections-grid { grid-template-columns: minmax(0, 1fr); }
}

.dash-block {
  margin-bottom: 1rem;
}

.dash-block:last-child {
  margin-bottom: 0;
}

.dash-summary {
  padding: 0;
}

.dash-summary__table {
  width: 100%;
  border-collapse: collapse;
  font-size: .85rem;
}

.dash-summary__table th,
.dash-summary__table td {
  padding: .55rem 1rem;
  border-bottom: 1px solid var(--border-subtle);
  text-align: left;
}

.dash-summary__table th {
  background: var(--bg-hover);
  border-bottom-color: var(--border);
  color: var(--text-sub);
  font-size: .72rem;
  font-weight: 600;
  letter-spacing: .04em;
  text-transform: uppercase;
}

.dash-summary__table td {
  color: var(--text-main);
}

.dash-summary__table td.num,
.dash-summary__table th.num {
  min-width: 90px;
  text-align: right;
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}

.dash-summary__table th:not(:last-child),
.dash-summary__table td:not(:last-child),
.dash-table th:not(:last-child),
.dash-table td:not(:last-child) {
  border-right: 1px solid var(--border-subtle);
}

.dash-summary__total td {
  padding-top: .65rem;
  padding-bottom: .65rem;
  border-top: 2px solid var(--border-strong);
  background: var(--bg-hover);
  font-weight: 600;
}

.dash-rate {
  padding: 1rem;
}

.dash-rate__value {
  color: var(--text-main);
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: 1rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.dash-rate__track {
  position: relative;
  height: 12px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 2px;
  background: var(--bg-sunken);
}

.dash-rate__fill {
  height: 100%;
  background: var(--navy-700);
  transition: width .3s ease;
}

.dash-rate__scale {
  display: flex;
  justify-content: space-between;
  margin-top: .35rem;
  color: var(--text-muted);
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: .7rem;
}

.dash-table {
  width: 100%;
  font-size: .84rem;
}

.dash-table .time-col {
  width: 90px;
}

.dash-table th.num,
.dash-table td.num {
  text-align: right;
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dash-table th,
.dash-table td {
  padding: .45rem .9rem;
}

html[data-theme='dark'] .dash-rate__track {
  border-color: var(--border-strong);
  background: var(--bg-sunken);
}

html[data-theme='dark'] .dash-rate__fill {
  background: var(--navy-600);
}

.report-summary-layout {
  display: grid;
  gap: 1rem;
}

.report-block {
  margin-bottom: 1rem;
}

.report-summary__table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: .84rem;
}

.report-summary__table th,
.report-summary__table td {
  padding: .55rem 1rem;
  border-bottom: 1px solid var(--border-subtle);
  text-align: left;
}

.report-summary__table th {
  background: var(--bg-hover);
  border-bottom-color: var(--border);
  color: var(--text-sub);
  font-size: .72rem;
  font-weight: 600;
  text-transform: uppercase;
}

.report-summary__table th:not(:last-child),
.report-summary__table td:not(:last-child),
.report-section-table th:not(:last-child),
.report-section-table td:not(:last-child) {
  border-right: 1px solid var(--border-subtle);
}

.report-summary__table th:first-child { width: 50%; }
.report-summary__table th:nth-child(2),
.report-summary__table th:nth-child(3) { width: 25%; }

.report-summary__table .num,
.report-section-table .num {
  text-align: right;
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}

.report-summary__total td {
  border-top: 2px solid var(--border-strong);
  background: var(--bg-hover);
  font-weight: 600;
}

.report-rate {
  padding: 1rem;
}

.report-rate__value {
  color: var(--text-main);
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: 1rem;
  font-weight: 600;
}

.report-rate__track {
  height: 10px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 2px;
  background: var(--bg-sunken);
}

.report-rate__fill {
  height: 100%;
  background: var(--navy-700);
}

.report-rate__scale {
  display: flex;
  justify-content: space-between;
  margin-top: .35rem;
  color: var(--text-muted);
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: .7rem;
}

.report-section-table {
  width: 100%;
  min-width: 0;
  table-layout: fixed;
}

.report-section-table th {
  white-space: normal;
}

.report-section-table td {
  overflow-wrap: anywhere;
}

.report-section-table th:nth-child(1) { width: 22%; }
.report-section-table th:nth-child(2) { width: 20%; }
.report-section-table th:nth-child(3) { width: 11%; }
.report-section-table th:nth-child(4) { width: 11%; }
.report-section-table th:nth-child(5) { width: 9%; }
.report-section-table th:nth-child(6) { width: 11%; }
.report-section-table th:nth-child(7) { width: 16%; }

.report-export-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: .75rem;
}

.report-export-card {
  padding: 1rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-card);
  box-shadow: none;
}

.audit-table {
  width: 100%;
  min-width: 0;
  table-layout: fixed;
}

.audit-table th {
  white-space: normal;
  overflow-wrap: anywhere;
}

.audit-table td {
  vertical-align: top;
  overflow-wrap: anywhere;
}

.audit-table th:nth-child(1) { width: 13%; }
.audit-table th:nth-child(2) { width: 14%; }
.audit-table th:nth-child(3) { width: 17%; }
.audit-table th:nth-child(4) { width: 15%; }
.audit-table th:nth-child(5) { width: 25%; }
.audit-table th:nth-child(6) { width: 16%; }

.audit-id,
.audit-actor,
.audit-target {
  color: var(--text-sub);
  font-size: .72rem;
  overflow-wrap: anywhere;
}

.audit-id,
.audit-time {
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
}

.audit-target {
  display: grid;
  gap: .1rem;
}

.audit-target small {
  color: var(--text-muted);
  font-size: .66rem;
  overflow-wrap: anywhere;
}

.audit-action {
  display: inline-block;
  max-width: 100%;
  padding: .15rem .4rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-hover);
  color: var(--text-sub);
  font-size: .68rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.audit-details {
  color: var(--text-sub);
  font-size: .76rem;
  line-height: 1.45;
}

.audit-time {
  color: var(--text-muted);
  font-size: .68rem;
  overflow-wrap: anywhere;
}

/* HEADER — Strip the AI-typical pills */
.app-topbar__clock {
  display: flex;
  align-items: baseline;
  gap: .65rem;
  padding: 0;
  border: none;
  background: transparent;
  border-radius: 0;
  white-space: nowrap;
}

.app-topbar__clock-time {
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: .82rem;
  font-weight: 500;
  color: #ffffff;
  letter-spacing: .02em;
  font-variant-numeric: tabular-nums;
}

.app-topbar__clock-date {
  font-size: .72rem;
  color: #8aa4bd;
  padding-left: .65rem;
  border-left: 1px solid rgba(255, 255, 255, .18);
  margin: 0;
}

.period-cell { display: grid; justify-items: start; gap: .25rem; min-width: 76px; }
.period-cell__time { color: var(--text-primary); font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace; font-size: .75rem; white-space: nowrap; }
.period-cell__empty { color: var(--text-muted); }
.chart-bars { display: flex; align-items: flex-end; gap: .75rem; height: 132px; padding: .5rem .75rem 0; }
.chart-bar-wrap { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: flex-end; gap: .25rem; height: 100%; min-width: 0; }
.bar-value, .day-label { color: var(--text-muted); font-size: .68rem; font-variant-numeric: tabular-nums; }
.chart-bar { width: min(100%, 42px); min-height: 8px; border-radius: 3px 3px 0 0; background: var(--navy-700); }
.scanner-period-row span:last-child { color: var(--text-muted); font-size: .7rem; }
.scanner-period-row span:last-child.is-active { color: var(--positive); font-weight: 700; }
.scanner-result.state-reading,
.scanner-result.state-processing { border-left-color: var(--navy-500); }
.scanner-result.state-duplicate { border-left-color: var(--warning); }
.scanner-result.state-denied,
.scanner-result.state-not-found,
.scanner-result.state-disconnected { border-left-color: var(--danger); }
.scanner-gateway { display: flex; align-items: center; gap: .75rem; padding: .8rem 1rem; border-color: var(--warning-border); background: var(--warning-bg); }
.scanner-gateway.is-configured { border-color: var(--positive-border); background: var(--positive-bg); }
.scanner-gateway__icon { display: grid; place-items: center; color: var(--warning); }
.scanner-gateway.is-configured .scanner-gateway__icon { color: var(--positive); }
.scanner-gateway strong { color: var(--text-primary); font-size: .82rem; }
.scanner-gateway p { margin: .15rem 0 0; color: var(--text-secondary); font-size: .75rem; }
.about-page { --about-gold: #b99557; --about-green: #1a6b66; --about-blue: #42688f; --about-coral: #a95e50; }
.about-page .page-cover { margin: 0; }
.about-page__body { padding-bottom: 1rem; }
.about-intro { display: grid; grid-template-columns: 84px minmax(0, 1fr) minmax(215px, .7fr); align-items: center; gap: 1.5rem; padding: 2rem 0 2.25rem; border-bottom: 1px solid var(--border); }
.about-intro__identity { display: grid; place-items: center; width: 76px; height: 76px; border: 1px solid rgba(185, 149, 87, .48); border-radius: 6px; background: var(--navy-900); color: #e2c78f; }
.about-intro__identity span { display: grid; place-items: center; }
.about-intro__identity small { color: rgba(255,255,255,.72); font-size: 9px; font-weight: 700; letter-spacing: 2px; }
.about-kicker { margin: 0 0 .5rem; color: var(--about-gold); font-size: 10px; font-weight: 700; letter-spacing: 1.15px; line-height: 1.4; text-transform: uppercase; }
.about-intro__copy h2, .about-section__heading h2, .about-foundation__copy h2 { margin: 0; color: var(--text-primary); font-size: 21px; font-weight: 650; line-height: 1.3; }
.about-intro__copy > p:last-child { max-width: 620px; margin: .55rem 0 0; color: var(--text-secondary); font-size: 13px; line-height: 1.7; }
.about-summary { display: grid; gap: .6rem; margin: 0; padding-left: 1.25rem; border-left: 1px solid var(--border-strong); }
.about-summary > div { display: flex; align-items: baseline; justify-content: space-between; gap: .75rem; }
.about-summary dt { color: var(--text-muted); font-size: 11px; }
.about-summary dd { display: flex; align-items: center; gap: .3rem; margin: 0; color: var(--text-primary); font-size: 13px; font-weight: 700; white-space: nowrap; }
.about-summary dd span { color: var(--text-muted); font-size: 10px; font-weight: 500; }
.about-summary dd svg { color: var(--about-green); }
.about-section { margin-top: 2.25rem; }
.about-section__heading { display: flex; align-items: end; justify-content: space-between; gap: 1.5rem; margin-bottom: 1rem; }
.about-section__heading h2 { font-size: 18px; }
.about-section__heading > p { max-width: 310px; margin: 0 0 2px; color: var(--text-muted); font-size: 12px; line-height: 1.6; text-align: right; }
.about-periods { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.about-period { min-width: 0; min-height: 178px; padding: 1rem; border: 1px solid var(--border); border-top: 3px solid var(--about-gold); border-radius: 6px; background: var(--surface); }
.about-period--2 { border-top-color: var(--about-green); }
.about-period--3 { border-top-color: var(--about-blue); }
.about-period--4 { border-top-color: var(--about-coral); }
.about-period__top { display: flex; align-items: center; justify-content: space-between; color: var(--about-gold); }
.about-period--2 .about-period__top { color: var(--about-green); }
.about-period--3 .about-period__top { color: var(--about-blue); }
.about-period--4 .about-period__top { color: var(--about-coral); }
.about-period__top span { font-size: 10px; font-weight: 700; letter-spacing: .6px; }
.about-period h3 { margin: 1rem 0 .15rem; color: var(--text-primary); font-size: 19px; font-weight: 700; }
.about-period__label { margin: 0; color: var(--text-secondary); font-size: 11px; font-weight: 650; }
.about-period__detail { margin: .55rem 0 0; color: var(--text-muted); font-size: 11px; line-height: 1.55; }
.about-section--workflow { padding: 1.5rem 1.25rem 1.25rem; border-radius: 6px; background: var(--surface-alt); }
.about-workflow { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1.25rem; }
.about-workflow article { display: grid; grid-template-columns: 38px minmax(0, 1fr); align-content: start; gap: .8rem; padding: .8rem 0; border-top: 1px solid var(--border); }
.about-workflow__icon { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 6px; }
.about-workflow__icon--gold { background: #f3ecdf; color: #87672f; }
.about-workflow__icon--green { background: #e0f0ed; color: #1a6b66; }
.about-workflow__icon--blue { background: #e4eaf3; color: #42688f; }
.about-workflow h3 { margin: .1rem 0 .35rem; color: var(--text-primary); font-size: 13px; font-weight: 700; }
.about-workflow p { margin: 0; color: var(--text-muted); font-size: 11px; line-height: 1.6; }
.about-roles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.about-role { min-width: 0; padding: 1rem; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); }
.about-role > svg { color: var(--about-green); }
.about-role:nth-child(2) > svg { color: var(--about-blue); }
.about-role:nth-child(3) > svg { color: var(--about-gold); }
.about-role > p { margin: .8rem 0 .3rem; color: var(--text-muted); font-size: 9px; font-weight: 700; letter-spacing: .9px; }
.about-role h3 { margin: 0; color: var(--text-primary); font-size: 14px; font-weight: 700; }
.about-role > span { display: block; margin-top: .45rem; color: var(--text-muted); font-size: 11px; line-height: 1.6; }
.about-foundation { display: grid; grid-template-columns: 42px minmax(0, 1fr) auto; align-items: start; gap: 1rem; margin-top: 2.25rem; padding: 1.35rem; border: 1px solid var(--border); border-left: 3px solid var(--about-green); border-radius: 6px; background: var(--surface-alt); }
.about-foundation__mark { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 6px; background: #e0f0ed; color: var(--about-green); }
.about-foundation__copy h2 { font-size: 16px; }
.about-foundation__copy > p:not(.about-kicker) { max-width: 760px; margin: .45rem 0 0; color: var(--text-secondary); font-size: 11px; line-height: 1.7; }
.about-foundation__copy .about-foundation__privacy { color: var(--text-muted); }
.about-foundation__stack { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 5px; max-width: 190px; }
.about-foundation__stack span { padding: 5px 7px; border: 1px solid var(--border); border-radius: 4px; color: var(--text-muted); font-size: 8px; font-weight: 700; letter-spacing: .45px; white-space: nowrap; }
.scanner-manual-form { display: grid; grid-template-columns: minmax(180px, 1.4fr) minmax(180px, 1fr) auto; gap: .5rem .75rem; align-items: end; }
.scanner-manual-form .field-label { grid-row: 1; margin: 0; }
.scanner-manual-form select,
.scanner-manual-form input { grid-row: 2; min-width: 0; }
.scanner-manual-form button { grid-column: 3; grid-row: 2; white-space: nowrap; }
.scanner-manual-message { margin: .75rem 0 0; color: var(--text-muted); font-size: .78rem; }

@media (max-width: 800px) {
  .period-register thead { display: none; }
  .period-register,
  .period-register tbody,
  .period-register tr,
  .period-register td { display: block; width: 100%; }
  .period-register tr { padding: .5rem 0; border-bottom: 1px solid var(--border); }
  .period-register td { display: flex; justify-content: space-between; gap: .75rem; padding: .4rem .65rem; border: 0; text-align: right; }
  .period-register td::before { content: attr(data-label); color: var(--text-muted); font-size: .7rem; font-weight: 600; text-align: left; }
}

@media (max-width: 480px) {
  .about-intro { grid-template-columns: 58px minmax(0, 1fr); gap: 1rem; padding: 1.5rem 0; }
  .about-intro__identity { width: 56px; height: 56px; }
  .about-intro__identity svg { width: 28px; height: 28px; }
  .about-intro__copy h2 { font-size: 17px; }
  .about-intro__copy > p:last-child { font-size: 12px; }
  .about-summary { grid-column: 1 / -1; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; padding: .85rem 0 0; border-top: 1px solid var(--border); border-left: 0; }
  .about-summary > div { display: grid; gap: .2rem; }
  .about-summary dd { font-size: 12px; }
  .about-section { margin-top: 1.75rem; }
  .about-section__heading { align-items: flex-start; flex-direction: column; gap: .35rem; }
  .about-section__heading > p { text-align: left; }
  .about-periods { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .about-period { min-height: 165px; padding: .8rem; }
  .about-workflow { grid-template-columns: 1fr; gap: .25rem; }
  .about-section--workflow { padding: 1rem; }
  .about-roles { grid-template-columns: 1fr; }
  .about-foundation { grid-template-columns: 38px minmax(0, 1fr); gap: .75rem; margin-top: 1.75rem; padding: 1rem; }
  .about-foundation__stack { grid-column: 1 / -1; justify-content: flex-start; max-width: none; }
  .scanner-manual-form { grid-template-columns: 1fr; }
  .scanner-manual-form .field-label,
  .scanner-manual-form select,
  .scanner-manual-form input,
  .scanner-manual-form button { grid-column: 1; grid-row: auto; }
  .chart-bars { gap: .35rem; height: 112px; padding-inline: .25rem; }
  .bar-value, .day-label { font-size: .62rem; }
}

.app-topbar .companion-entry {
  margin: 0;
}

.app-topbar .companion-orb {
  width: 26px;
  height: 26px;
  border: none;
  background: transparent;
  border-radius: 0;
  color: #8aa4bd;
  padding: 0;
  transition: color .15s ease;
}

.app-topbar .companion-orb:hover {
  background: transparent;
  border: none;
  color: #ffffff;
}

.app-topbar .companion-orb__pulse {
  display: none;
}

.app-topbar .companion-orb__core {
  color: inherit;
}

.app-topbar .account-trigger {
  display: flex;
  align-items: center;
  gap: .5rem;
  height: 36px;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: #ffffff;
  cursor: pointer;
  transition: opacity .15s ease;
}

.app-topbar .account-trigger:hover {
  background: transparent;
  border: none;
  opacity: .8;
}

.app-topbar .account-trigger-avatar {
  position: relative;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--gold-500);
  color: var(--navy-950);
  font-size: .72rem;
  font-weight: 700;
}

.app-topbar .account-trigger-status {
  display: none;
}

.app-topbar .account-trigger-copy strong {
  font-size: .78rem;
  font-weight: 600;
  color: #ffffff;
}

.app-topbar .account-trigger-copy small {
  margin-top: 1px;
  color: #8aa4bd;
  font-size: .6rem;
  letter-spacing: 0;
  text-transform: none;
}

.app-topbar .account-trigger-chevron {
  color: #8aa4bd;
  margin-left: 2px;
}

.app-topbar__right {
  gap: 1.5rem;
}

@media (max-width: 900px) {
  .app-topbar .account-trigger-copy { display: none; }
  .app-topbar .account-trigger { padding: 0; }
}

.report-block {
  margin-bottom: 1rem;
}

.report-summary__table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: .84rem;
}

.report-summary__table th,
.report-summary__table td {
  padding: .55rem 1rem;
  border-bottom: 1px solid var(--border-subtle);
  text-align: left;
}

.report-summary__table th {
  background: var(--bg-hover);
  border-bottom-color: var(--border);
  color: var(--text-sub);
  font-size: .72rem;
  font-weight: 600;
  text-transform: uppercase;
}

.report-summary__table th:not(:last-child),
.report-summary__table td:not(:last-child),
.report-section-table th:not(:last-child),
.report-section-table td:not(:last-child) {
  border-right: 1px solid var(--border-subtle);
}

.report-summary__table th:first-child { width: 50%; }
.report-summary__table th:nth-child(2),
.report-summary__table th:nth-child(3) { width: 25%; }

.report-summary__table .num,
.report-section-table .num {
  text-align: right;
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}

.report-summary__total td {
  border-top: 2px solid var(--border-strong);
  background: var(--bg-hover);
  font-weight: 600;
}

.report-rate {
  padding: 1rem;
}

.report-rate__value {
  color: var(--text-main);
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: 1rem;
  font-weight: 600;
}

.report-rate__track {
  height: 10px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 2px;
  background: var(--bg-sunken);
}

.report-rate__fill {
  height: 100%;
  background: var(--navy-700);
}

.report-rate__scale {
  display: flex;
  justify-content: space-between;
  margin-top: .35rem;
  color: var(--text-muted);
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: .7rem;
}

.report-section-table {
  width: 100%;
  min-width: 0;
  table-layout: fixed;
}

.report-section-table th {
  white-space: normal;
}

.report-section-table td {
  overflow-wrap: anywhere;
}

.report-section-table th:nth-child(1) { width: 22%; }
.report-section-table th:nth-child(2) { width: 20%; }
.report-section-table th:nth-child(3) { width: 11%; }
.report-section-table th:nth-child(4) { width: 11%; }
.report-section-table th:nth-child(5) { width: 9%; }
.report-section-table th:nth-child(6) { width: 11%; }
.report-section-table th:nth-child(7) { width: 16%; }

.report-export-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: .75rem;
}

.report-export-card {
  padding: 1rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-card);
  box-shadow: none;
}

.audit-table {
  width: 100%;
  min-width: 0;
  table-layout: fixed;
}

.audit-table th {
  white-space: normal;
  overflow-wrap: anywhere;
}

.audit-table td {
  vertical-align: top;
  overflow-wrap: anywhere;
}

.audit-table th:nth-child(1) { width: 13%; }
.audit-table th:nth-child(2) { width: 14%; }
.audit-table th:nth-child(3) { width: 17%; }
.audit-table th:nth-child(4) { width: 15%; }
.audit-table th:nth-child(5) { width: 25%; }
.audit-table th:nth-child(6) { width: 16%; }

.audit-action {
  display: inline-block;
  max-width: 100%;
  padding: .15rem .4rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-hover);
  color: var(--text-sub);
  font-size: .7rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.audit-details {
  color: var(--text-sub);
  font-size: .76rem;
  line-height: 1.45;
}

.audit-time {
  color: var(--text-muted);
  font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace;
  font-size: .68rem;
  overflow-wrap: anywhere;
}

/* Registrar visual alignment */
html,
html[data-theme='dark'] {
  font-family: var(--font);
  color: var(--text-secondary);
  background: var(--bg);
}
html { color-scheme: light; }
html[data-theme='dark'] { color-scheme: dark; }

body,
.app-shell,
.app-main,
.app-content,
.layout-page {
  background: var(--bg);
  color: var(--text-secondary);
}

.app-gov-strip { display: none; }
.app-sidebar { background: var(--navy-900); color: #c8d6e8; border-right-color: var(--navy-800); }
.app-sidebar__brand { border-bottom-color: rgba(255, 255, 255, .1); }
.app-sidebar__brand-copy strong { color: #fff; font-size: var(--fs-lg); letter-spacing: 0; }
.app-sidebar__brand-copy span { color: #aab9ca; font-size: var(--fs-xs); letter-spacing: 0; text-transform: none; }
.app-sidebar__group-label { padding: .55rem 1rem .3rem; color: #aab9ca; font-size: var(--fs-xs); letter-spacing: .5px; }
.app-sidebar__link { gap: .65rem; color: #d3dce7; font-size: var(--fs-base); border-left-color: transparent; }
.app-sidebar__link svg { width: 14px; height: 14px; color: var(--text-light); }
.app-sidebar__link:hover { background: var(--navy-800); color: #fff; }
.app-sidebar__link:hover svg { color: #fff; }
.app-sidebar__link.active { background: rgba(255, 255, 255, .035); color: #fff; border-left-color: var(--gold-400); }
.app-sidebar__link.active svg { color: #fff; }
.app-sidebar__footer { border-top-color: rgba(41, 36, 36, 0.171); color: #aab9ca; }

.app-topbar,
html[data-theme='dark'] .app-topbar { background: var(--navy-900); color: #fff; border-bottom-color: rgba(255, 255, 255, .12); }
.app-topbar__title strong { color: #fff; font-size: var(--fs-md); font-weight: 600; }
.app-topbar__title span { display: none; }
.app-topbar__clock { color: #d3dce7; }
.app-topbar__clock-time { color: #fff; }
.app-topbar__clock-date { color: #c1ccda; border-left-color: rgba(255, 255, 255, .2); }
.app-topbar__menu { border-radius: var(--r-md); background: transparent; color: #fff; }
.app-topbar .account-trigger { height: 36px; padding: 3px 8px; border: 1px solid rgba(255, 255, 255, .2); border-radius: var(--r-md); background: transparent; color: #fff; }
.app-topbar .account-trigger:hover { background: var(--navy-800); border-color: rgba(255, 255, 255, .35); }
.app-topbar .account-trigger-avatar { background: var(--navy-700); color: #fff; }
.app-topbar .account-trigger-copy small,
.app-topbar .account-trigger-chevron { color: #c1ccda; }

.page-title,
.card-title,
.data-table td,
.dash-summary__table td { color: var(--text-primary); }
.page-sub,
.field-label { color: var(--text-muted); }
.field-label { font-size: var(--fs-xs); letter-spacing: .5px; text-transform: uppercase; }
.card { border-color: var(--border); background: var(--surface); border-radius: var(--r-md); }
.card-header { background: var(--surface-alt); border-bottom-color: var(--border); }
.data-table { background: var(--surface); }
.data-table th { color: var(--text-muted); background: var(--surface-alt); border-bottom-color: var(--border); font-size: var(--fs-xs); letter-spacing: .5px; }
.data-table td { border-bottom-color: var(--border-light); color: var(--text-secondary); font-size: var(--fs-base); }
.data-table tbody tr:hover td { background: var(--surface-alt); }

.btn, .btn-solid { border-radius: var(--r-md); font-family: var(--font); }
.btn-primary, .btn-dark, .btn-solid.btn-primary, .btn-solid.btn-dark { background: var(--navy-900); color: #fff; border-color: var(--navy-900); }
.btn-primary:hover, .btn-dark:hover, .btn-solid.btn-primary:hover, .btn-solid.btn-dark:hover { background: var(--navy-800); border-color: var(--navy-800); }
.btn-secondary, .btn-ghost, .btn-success, .btn-solid.btn-secondary, .btn-solid.btn-ghost, .btn-solid.btn-success { background: var(--surface); color: var(--text-secondary); border-color: var(--border); }
.btn-outline, .btn-gold, .btn-solid.btn-outline, .btn-solid.btn-gold { background: transparent; color: var(--text-secondary); border-color: var(--border); }
.btn-destructive, .btn-danger, .btn-solid.btn-destructive, .btn-solid.btn-danger { background: var(--danger); color: #fff; border-color: var(--danger); }
.btn-loading { opacity: .6; pointer-events: none; }
.btn:disabled, .btn-solid:disabled { opacity: .5; pointer-events: none; }
.app-topbar .account-trigger,
.app-topbar__menu,
.theme-switch__option { border-radius: var(--r-md); }

.badge { border-radius: var(--r-sm); font-size: var(--fs-xs); letter-spacing: 0; }
.badge-present, .badge-on-time, .badge-sent, .badge-active, .badge-approved, .badge-completed { background: var(--positive-bg); color: var(--positive); border: 1px solid var(--positive-border); }
.badge-late, .badge-pending { background: var(--warning-bg); color: var(--warning); border: 1px solid var(--warning-border); }
.badge-absent, .badge-skipped, .badge-inactive { background: var(--neutral-bg); color: var(--neutral); border: 1px solid var(--border); }
.badge-excused, .badge-info { background: var(--info-bg); color: var(--info); border: 1px solid var(--info-border); }
.badge-failed, .badge-error { background: var(--danger-bg); color: var(--danger); border: 1px solid var(--danger-border); }
html[data-theme='dark'] .badge-strand[data-strand="STEM"],
html[data-theme='dark'] .pill-strand[data-strand="STEM"] { background: #1f3148; color: #c8d6e8; border-color: #2a4060; }
html[data-theme='dark'] .badge-strand[data-strand="ABM"],
html[data-theme='dark'] .pill-strand[data-strand="ABM"] { background: #14332f; color: #a8d4cc; border-color: #1a4a44; }
html[data-theme='dark'] .badge-strand[data-strand="HUMSS"],
html[data-theme='dark'] .pill-strand[data-strand="HUMSS"] { background: #3a2f1e; color: #e6d4b8; border-color: #4a3a24; }
html[data-theme='dark'] .badge-strand[data-strand="GAS"],
html[data-theme='dark'] .pill-strand[data-strand="GAS"] { background: #2a1f3a; color: #d4c8e6; border-color: #3a2a4a; }
html[data-theme='dark'] .badge-strand[data-strand="TVL"],
html[data-theme='dark'] .pill-strand[data-strand="TVL"],
html[data-theme='dark'] .badge-strand[data-strand="Sports"],
html[data-theme='dark'] .pill-strand[data-strand="Sports"] { background: #3a1f1d; color: #e6c4c0; border-color: #4a2a27; }
html[data-theme='dark'] .badge-strand:not([data-strand]),
html[data-theme='dark'] .badge-strand[data-strand=""],
html[data-theme='dark'] .pill-strand:not([data-strand]),
html[data-theme='dark'] .pill-strand[data-strand=""] { background: var(--neutral-bg); color: var(--text-muted); border-color: var(--border); }
.alert-error { background: var(--danger-bg); border-color: var(--danger-border); color: var(--danger); }
.alert-warn { background: var(--warning-bg); border-color: var(--warning-border); color: var(--warning); }
.alert-success { background: var(--positive-bg); border-color: var(--positive-border); color: var(--positive); }
.field-input { border-color: var(--border); background: var(--surface); color: var(--text-secondary); border-radius: var(--r-sm); }
.field-input:focus { border-color: var(--navy-500); box-shadow: 0 0 0 3px rgba(47, 80, 128, .12); }

.scanner-clock { border: 1px solid var(--border); background: var(--surface); }
.scanner-clock__face,
html[data-theme='dark'] .scanner-clock__face { padding: 1rem; background: var(--surface); color: var(--text-primary); text-align: center; }
.scanner-clock__time { color: var(--text-primary); }
.scanner-clock__date { color: var(--text-muted); letter-spacing: .5px; }
.scanner-clock__cutoff { border: 1px solid var(--positive-border); border-radius: var(--r-sm); background: var(--positive-bg); color: var(--positive); }
.scanner-clock__cutoff.is-present { border-color: var(--positive-border); background: var(--positive-bg); color: var(--positive); }
.scanner-clock__cutoff.is-late { border-color: var(--warning-border); background: var(--warning-bg); color: var(--warning); }
.scanner-clock__foot { background: var(--surface-alt); border-top-color: var(--border); color: var(--text-muted); }
.scanner-clock__foot strong { color: var(--text-primary); }
.scanner-period-row { display: grid; grid-template-columns: 52px minmax(120px, 1fr) auto; align-items: center; border-bottom-color: var(--border-light); color: var(--text-secondary); }
.scanner-period-row span:first-child { color: var(--text-primary); }
.scanner-period-row .badge { min-width: 72px; justify-content: center; }
.scanner-period-row span:last-child.badge-active,
.scanner-period-row span:last-child.badge-completed { color: var(--positive); }
.scanner-period-row span:last-child.badge-pending { color: var(--warning); }
.scanner-log__empty-icon { background: var(--neutral-bg); color: var(--text-muted); border-radius: var(--r-md); }
.scanner-result.state-duplicate { border-left-color: var(--warning); }
.scanner-result.state-denied, .scanner-result.state-not-found, .scanner-result.state-disconnected { border-left-color: var(--danger); }
.scanner-gateway { border-color: var(--warning-border); background: var(--warning-bg); }
.scanner-gateway.is-configured { border-color: var(--positive-border); background: var(--positive-bg); }
.scanner-summary__cell--ok { border-left-color: var(--positive); }
.scanner-summary__cell--warn { border-left-color: var(--warning); }
.scanner-summary__cell--err { border-left-color: var(--danger); }
.scanner-summary__cell--ok .scanner-summary__value { color: var(--positive); }
.scanner-summary__cell--warn .scanner-summary__value { color: var(--warning); }
.scanner-summary__cell--err .scanner-summary__value { color: var(--danger); }
.scanner-log__row.is-present { border-left-color: var(--positive); }
.scanner-log__row.is-late { border-left-color: var(--warning); }
.scanner-log__row.is-error { border-left-color: var(--danger); }
.scanner-log__row.is-present .scanner-log__icon,
.scanner-log__row.is-present .scanner-log__message { color: var(--positive); }
.scanner-log__row.is-late .scanner-log__icon,
.scanner-log__row.is-late .scanner-log__message { color: var(--warning); }
.scanner-log__row.is-error .scanner-log__icon,
.scanner-log__row.is-error .scanner-log__message { color: var(--danger); }

.dash-summary__table { background: var(--surface); }
.dash-summary__table th { background: var(--surface-alt); border-bottom-color: var(--border); color: var(--text-muted); font-size: var(--fs-xs); }
.dash-summary__table td { color: var(--text-secondary); border-bottom-color: var(--border-light); font-size: var(--fs-base); }
.dash-summary__total td { background: var(--surface-alt); border-top-color: var(--border-strong); }
.dash-metric-label { display: inline-flex; align-items: center; gap: .5rem; color: var(--text-muted); font-size: var(--fs-sm); }
.dash-metric-label svg { width: 14px; height: 14px; color: var(--text-light); }
.dash-summary__table td.num { color: var(--text-primary); font-size: var(--fs-lg); font-weight: 600; }
.dash-rate__track, .report-rate__track { background: var(--neutral-bg); border-color: var(--border); }
.dash-rate__fill, .report-rate__fill { background: var(--navy-700); }
.period-cell__time { color: var(--text-primary); }
.period-cell__empty { color: var(--neutral); }
.chart-bar { background: var(--navy-700); }
.about-panel, .report-export-card { background: var(--surface); border-color: var(--border); }

@media (max-width: 900px) {
  .app-topbar .account-trigger { border-radius: var(--r-md); }
}

/* === Runtime SMS Control === */
.settings-live-banner {
  display: flex;
  align-items: center;
  gap: .75rem;
  margin-bottom: 1rem;
  padding: .85rem 1rem;
  border: 1px solid var(--danger-border);
  border-radius: var(--r-md);
  background: var(--danger-bg);
  color: var(--danger);
  font-size: var(--fs-sm);
  font-weight: 600;
}
.settings-live-banner__link {
  margin-left: auto;
  color: var(--danger);
  font-weight: 600;
  text-decoration: underline;
}
.settings-runtime__mode {
  display: grid;
  gap: .35rem;
  margin: 0;
  padding: 0;
  border: 0;
}
.settings-runtime__mode:disabled { opacity: .65; }

@media (max-width: 600px) {
  .settings-live-banner { align-items: flex-start; flex-wrap: wrap; }
  .settings-live-banner__link { margin-left: 1.7rem; }
}

@media (max-width: 767px) {
  .dashboard-kpi-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

/* === App header === */
.app-topbar.app-header {
  position: sticky;
  top: 0;
  z-index: 40;
  height: 68px;
  min-height: 68px;
  padding: 0 32px;
  gap: 24px;
  background: var(--surface);
  color: var(--text-primary);
  border-bottom: 0;
  box-shadow: 0 2px 12px rgba(10, 22, 40, .07);
}
.app-topbar.app-header .app-topbar__menu {
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  border: 1px solid var(--border-strong);
  background: var(--surface-alt);
  color: var(--text-primary);
}
.app-topbar.app-header .app-topbar__menu:hover { background: var(--bg-hover); }
.app-topbar.app-header .app-topbar__menu:focus-visible { outline: 2px solid var(--navy-500); outline-offset: 2px; }
html[data-theme='dark'] .app-topbar.app-header { background: var(--surface); color: var(--text-primary); }
.app-header__left { display: flex; align-items: center; min-width: 0; gap: 10px; }
.app-header__seal { width: 34px; height: 34px; flex: 0 0 34px; border-radius: 50%; object-fit: cover; background: #fff; }
.app-header__divider { display: none; }
.app-header__school { display: flex; min-width: 0; flex-direction: column; line-height: 1.15; }
.app-header__name { overflow: hidden; color: var(--text-primary); font-size: 16px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.app-header__motto { margin-top: 3px; color: var(--gold-700); font-size: 12px; font-style: italic; }
.app-topbar__right.app-header__right { gap: 12px; }
.app-header__datetime { display: flex; align-items: center; gap: 24px; color: rgba(255, 255, 255, .75); flex-shrink: 0; }
.app-header__time-item { display: inline-flex; align-items: center; gap: 8px; color: rgba(255, 255, 255, .75); font-size: 12px; white-space: nowrap; }
.app-header__time-item svg { color: #aab9ca; }
.app-header__right-divider { margin: 0; }
.app-topbar .app-header__user-trigger { height: 44px; padding: 4px 11px 4px 5px; border: 1px solid transparent; border-radius: 999px; background: transparent; color: var(--text-primary); }
.app-topbar .app-header__user-trigger:hover { border-color: transparent; background: var(--surface-alt); }
.app-topbar .app-header__avatar { width: 36px; height: 36px; flex: 0 0 36px; overflow: hidden; border: 1px solid rgba(185, 149, 87, .4); background: linear-gradient(145deg, #f1e4c4, #c9a76b); color: #182b44; font-size: 12px; font-weight: 700; }
.account-trigger-avatar__image { width: 100%; height: 100%; object-fit: cover; }
.app-topbar .app-header__user-name { color: var(--text-primary); font-size: 13px; font-weight: 700; }
.app-topbar .account-trigger-copy .app-header__user-name { color: var(--text-primary); font-weight: 700; }
.app-topbar .account-trigger-copy .app-header__user-role { color: var(--text-muted); font-size: 11px; letter-spacing: 0; text-transform: none; }
.app-topbar .app-header__user-trigger > svg { width: 14px; height: 14px; color: var(--text-muted); }
.app-header__dropdown { min-width: 180px; padding: 4px; border-radius: 6px; background: var(--surface); box-shadow: var(--shadow-menu); }
.app-header__dropdown-item { min-height: 36px; border-radius: 4px; }
.app-topbar__user .app-header__dropdown { width: min(320px, calc(100vw - 24px)); min-width: 0; padding: 0; border-radius: 8px; }
.app-account-menu__header { display: grid; gap: 10px; padding: 14px 14px 12px; border-bottom-color: var(--border); background: var(--surface-alt); }
.account-menu__profile { display: flex; align-items: center; gap: 10px; min-width: 0; }
.account-menu__avatar { display: grid; width: 44px; height: 44px; flex: 0 0 44px; place-items: center; overflow: hidden; border: 1px solid rgba(185, 149, 87, .55); border-radius: 50%; background: linear-gradient(145deg, #f1e4c4, #c9a76b); color: #182b44; font-size: 15px; font-weight: 700; }
.account-menu__avatar img { width: 100%; height: 100%; object-fit: cover; }
.account-menu__identity { min-width: 0; }
.account-menu__greeting { display: block; margin-bottom: 3px; color: var(--text-muted); font-size: 11px; font-weight: 600; }
.app-account-menu__header .account-menu__name { margin: 0; color: var(--text-primary); font-size: 15px; line-height: 1.25; overflow-wrap: anywhere; }
.app-account-menu__details { display: grid; justify-items: start; gap: 8px; padding-left: 54px; }
.app-account-menu__header .account-menu__email { margin: 0; color: var(--text-muted); font-size: 12px; }
.app-account-menu__role { justify-self: start; gap: 6px; padding: 4px 9px; border: 0; border-radius: 999px; background: #e8f0fa; color: #28527e; font-size: 11px; }
.app-account-menu__role svg { flex: 0 0 auto; }
.account-menu__links { display: grid; gap: 4px; padding: 8px; }
.app-account-menu__action { display: flex; width: 100%; min-height: 54px; align-items: center; gap: 10px; padding: 7px 8px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--text-primary); font: inherit; text-align: left; cursor: pointer; }
.app-account-menu__action:hover { background: var(--surface-alt); }
.app-account-menu__action:focus-visible { outline: 2px solid #6f95bf; outline-offset: 1px; }
.app-account-menu__action-icon { display: grid; width: 34px; height: 34px; flex: 0 0 34px; place-items: center; border-radius: 50%; background: var(--bg-sunken); color: var(--text-secondary); }
.app-account-menu__action-copy { display: grid; min-width: 0; flex: 1; gap: 2px; }
.app-account-menu__action-copy strong { color: inherit; font-size: 13px; font-weight: 600; }
.app-account-menu__action-copy small { color: var(--text-muted); font-size: 11px; line-height: 1.3; }
.app-account-menu__action-chevron { flex: 0 0 auto; color: var(--text-muted); }
.app-account-menu__action--signout { min-height: 46px; border-top: 1px solid var(--border); border-radius: 0 0 7px 7px; margin-top: 3px; }
.app-account-menu__action--signout .app-account-menu__action-icon { background: var(--danger-bg); color: var(--danger); }
.app-account-menu__action--signout .app-account-menu__action-copy strong { color: var(--danger); }

html[data-theme='dark'] .app-account-menu__role { background: #203954; color: #c8def7; }

@media (max-width: 899px) {
  .app-topbar.app-header { height: 60px; min-height: 60px; padding: 0 16px; gap: 12px; }
  .app-header__left { flex: 1 1 0; padding-left: 0; }
  .app-header__name { font-size: 13px; }
  .app-header__seal { width: 28px; height: 28px; flex-basis: 28px; }
  .app-header__motto, .app-header__datetime, .app-header__right-divider { display: none; }
  .app-topbar__right.app-header__right { gap: 8px; }
  .app-topbar .app-header__user-trigger { height: 36px; padding: 2px; border: 0; background: transparent; }
  .app-topbar .app-header__user-info { display: flex; max-width: clamp(76px, 24vw, 140px); min-width: 0; }
  .app-topbar .app-header__user-name { max-width: 100%; overflow-wrap: anywhere; white-space: normal; }
}

/* QR scanner reference layout */
.scanner-page {
  display: grid;
  width: 100%;
  gap: 16px;
  color: var(--text-primary);
}
.scanner-page__header,
.scanner-page__identity,
.scanner-page__actions,
.scanner-active-card__topline,
.scanner-active-card__time,
.scanner-active-card__tags,
.scanner-active-card__summary,
.scanner-card__header,
.scanner-controls-card__actions,
.scanner-device-chip,
.scanner-status-pill,
.scanner-status-rows > div,
.scanner-information-card__grid,
.scanner-information-card__grid strong {
  display: flex;
  align-items: center;
}
.scanner-page__header { justify-content: space-between; gap: 16px; padding: 2px 4px 4px; }
.scanner-page__identity { min-width: 0; gap: 14px; }
.scanner-page__icon { display: grid; width: 48px; height: 48px; flex: 0 0 48px; place-items: center; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); color: var(--text-secondary); }
.scanner-page__identity h1 { color: var(--text-primary); font-size: 1.3rem; line-height: 1.2; }
.scanner-page__identity p { margin: 3px 0 0; color: var(--text-muted); font-size: .82rem; }
.scanner-page__actions { flex-wrap: wrap; justify-content: flex-end; gap: 10px; }
.scanner-pending-sync { display: inline-flex; min-height: 30px; align-items: center; padding: 0 10px; border: 1px solid var(--warning-border); border-radius: 999px; background: var(--warning-bg); color: var(--warning); font-size: .7rem; font-weight: 700; white-space: nowrap; }
.scanner-connection,
.scanner-status-pill { display: inline-flex; min-height: 32px; align-items: center; gap: 8px; padding: 0 12px; border: 1px solid var(--positive-border); border-radius: 999px; background: var(--positive-bg); color: var(--positive); font-size: .72rem; font-weight: 700; white-space: nowrap; }
.scanner-connection.is-disconnected,
.scanner-status-pill.is-disconnected { border-color: var(--danger-border); background: var(--danger-bg); color: var(--danger); }
.scanner-connection.is-waiting,
.scanner-status-pill.is-waiting { border-color: var(--border); background: var(--surface-alt); color: var(--text-secondary); }
.scanner-connection.is-detected,
.scanner-status-pill.is-detected { border-color: var(--positive-border); background: var(--positive-bg); color: var(--positive); }
.scanner-connection__dot { display: inline-block; width: 8px; height: 8px; flex: 0 0 8px; border-radius: 50%; background: currentColor; }
.device-dot.is-waiting { background: var(--text-muted); }
.scanner-layout { display: grid; grid-template-columns: minmax(0, 1.86fr) minmax(0, 1fr); grid-auto-rows: max-content; align-items: stretch; gap: 16px; min-width: 0; }
.scanner-primary,
.scanner-sidebar { display: grid; grid-auto-rows: max-content; min-width: 0; min-height: 0; height: auto; align-content: start; gap: 14px; }
.scanner-card,
.scanner-active-card,
.scanner-manual-card { height: auto; min-width: 0; min-height: 0; overflow: visible; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); box-shadow: 0 2px 12px rgba(10, 22, 40, .06); }
.scanner-active-card { display: grid; gap: 16px; padding: 18px; border-left: 1px solid var(--border); }
.scanner-active-card.state-duplicate { border-left-color: var(--warning); }
.scanner-active-card.state-late { border-left-color: var(--warning); }
.scanner-active-card.state-denied,
.scanner-active-card.state-not-found,
.scanner-active-card.state-disconnected { border-left-color: var(--danger); }
.scanner-active-card__topline { justify-content: space-between; gap: 12px; }
.scanner-result-pill { display: inline-flex; min-height: 30px; align-items: center; gap: 7px; padding: 0 12px; border-radius: 999px; font-size: .72rem; font-weight: 700; }
.scanner-result-pill.is-success { background: var(--positive-bg); color: var(--positive); }
.scanner-result-pill.is-ready { background: var(--info-bg); color: var(--info); }
.scanner-result-pill.is-pending { background: var(--surface-alt); color: var(--text-secondary); }
.scanner-result-pill.is-error { background: var(--danger-bg); color: var(--danger); }
.scanner-active-card__time { gap: 6px; color: var(--text-muted); font-size: .72rem; white-space: nowrap; }
.scanner-active-card__student { display: grid; grid-template-columns: minmax(120px, 162px) minmax(0, 1fr); align-items: start; gap: 20px; }
.scanner-active-card__photo { display: grid; width: 100%; aspect-ratio: 4 / 4.7; place-items: center; overflow: hidden; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-alt); color: var(--text-muted); }
.scanner-active-card__photo img { width: 100%; height: 100%; object-fit: cover; }
.scanner-active-card__details { min-width: 0; }
.scanner-active-card__details h2 { margin: 0; color: var(--text-primary); font-size: 1.45rem; line-height: 1.2; overflow-wrap: anywhere; }
.scanner-active-card__code { margin: 7px 0 0; color: var(--text-muted); font-size: .76rem; overflow-wrap: anywhere; }
.scanner-active-card__code strong { color: var(--text-primary); font-family: ui-monospace, 'SF Mono', Menlo, monospace; font-weight: 600; }
.scanner-active-card__tags { flex-wrap: wrap; gap: 7px; margin-top: 12px; }
.scanner-active-card__tags span { display: inline-flex; min-height: 26px; align-items: center; padding: 0 11px; border: 1px solid var(--info-border); border-radius: 999px; background: var(--info-bg); color: var(--info); font-size: .7rem; font-weight: 700; }
.scanner-active-card__summary { gap: 20px; margin-top: 15px; padding-top: 14px; border-top: 1px solid var(--border-light); }
.scanner-active-card__summary > div { display: grid; min-width: 0; flex: 1 1 0; gap: 7px; }
.scanner-detail-label,
.scanner-information-card__grid > div > span { color: var(--text-muted); font-size: .7rem; }
.scanner-active-card__summary strong { display: inline-flex; align-items: center; gap: 6px; color: var(--text-primary); font-size: .9rem; }
.scanner-attendance-pill { display: inline-flex; width: fit-content; min-height: 34px; align-items: center; padding: 0 20px; border-radius: 999px; background: var(--positive); color: #fff; font-size: .8rem; font-weight: 800; }
.scanner-attendance-pill.is-late { background: var(--warning); }
.scanner-attendance-pill.is-pending { background: var(--text-muted); }
.scanner-attendance-pill.is-error { background: var(--danger); }
.scanner-active-card__empty { display: flex; min-height: 168px; align-items: center; justify-content: center; gap: 14px; color: var(--text-muted); text-align: left; }
.scanner-active-card__empty-icon { display: grid; width: 48px; height: 48px; flex: 0 0 48px; place-items: center; border-radius: 12px; background: var(--info-bg); color: var(--info); }
.scanner-active-card__empty div:last-child { display: grid; gap: 4px; }
.scanner-active-card__empty strong { color: var(--text-primary); font-size: .9rem; }
.scanner-active-card__empty span { font-size: .76rem; }
.scanner-attendance-message { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid var(--positive-border); border-radius: 8px; background: var(--positive-bg); color: var(--positive); }
.scanner-attendance-message > svg { flex: 0 0 auto; margin-top: 1px; }
.scanner-attendance-message div { display: grid; gap: 2px; }
.scanner-attendance-message strong { font-size: .76rem; }
.scanner-attendance-message span { color: var(--text-secondary); font-size: .68rem; }
.scanner-attendance-message.is-late { border-color: var(--warning-border); background: var(--warning-bg); color: var(--warning); }
.scanner-attendance-message.is-pending { border-color: var(--border); background: var(--surface-alt); color: var(--text-secondary); }
.scanner-attendance-message.is-error { border-color: var(--danger-border); background: var(--danger-bg); color: var(--danger); }
.scanner-active-card__contacts { display: grid; grid-template-columns: minmax(145px, .7fr) minmax(0, 1.3fr) auto; gap: 10px; }
.scanner-contact-box { display: flex; min-width: 0; min-height: 54px; align-items: center; gap: 10px; padding: 9px 11px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-alt); color: var(--text-secondary); }
.scanner-contact-box > svg { flex: 0 0 auto; }
.scanner-contact-box > div { display: grid; min-width: 0; gap: 3px; }
.scanner-contact-box span { color: var(--text-muted); font-size: .66rem; }
.scanner-contact-box strong { color: var(--text-primary); font-size: .72rem; overflow-wrap: anywhere; }
.scanner-workbench { display: grid; grid-template-columns: minmax(0, .85fr) minmax(0, 1.15fr); gap: 14px; min-width: 0; }
.scanner-card { padding: 14px; }
.scanner-card__header { justify-content: space-between; gap: 10px; margin-bottom: 12px; }
.scanner-card__header h2 { display: flex; min-width: 0; align-items: center; gap: 8px; margin: 0; color: var(--text-primary); font-size: .85rem; font-weight: 700; }
.scanner-card__header h2 svg { flex: 0 0 auto; color: var(--text-secondary); }
.scanner-controls-card__actions { align-items: stretch; gap: 9px; }
.scanner-controls-card__actions > .btn { flex: 0 0 auto; min-height: 48px; justify-content: center; padding: 0 14px; font-size: .73rem; }
.scanner-device-chip { flex: 1 1 auto; min-width: 0; gap: 8px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-alt); }
.scanner-device-chip > div { display: grid; min-width: 0; flex: 1 1 auto; gap: 2px; }
.scanner-device-chip strong { color: var(--text-primary); font-size: .68rem; overflow-wrap: anywhere; }
.scanner-device-chip span:not(.device-dot) { color: var(--text-muted); font-size: .64rem; }
.scanner-device-chip > svg { flex: 0 0 auto; color: var(--text-secondary); }
.scanner-period-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 12px; }
.scanner-period-label { display: block; color: var(--text-muted); font-size: .68rem; font-weight: 600; }
.scanner-period-auto { display: inline-flex; align-items: center; gap: 5px; color: var(--text-secondary); font-size: .66rem; cursor: pointer; }
.scanner-period-auto input { width: 14px; height: 14px; margin: 0; accent-color: var(--navy-700); }
.scanner-period-select { margin-top: 5px; }
.scanner-period-select:disabled { opacity: .7; cursor: not-allowed; }
.scanner-period-status { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; margin-top: 9px; }
.scanner-period-status__item { display: grid; gap: 2px; padding: 6px 4px; border: 1px solid var(--border); border-radius: 6px; color: var(--text-muted); font-size: .58rem; text-align: center; }
.scanner-period-status__item strong { color: var(--text-primary); font-size: .65rem; }
.scanner-period-status__item.is-active { border-color: var(--positive-border); background: var(--positive-bg); color: var(--positive); }
.scanner-period-status__item.is-completed { background: var(--surface-alt); }
.scanner-control-message { margin: 9px 0 0; color: var(--positive); font-size: .68rem; }
.scanner-manual-toggle { margin-top: 9px; padding: 0; border: 0; background: none; color: var(--text-primary); font-size: .68rem; font-weight: 600; text-decoration: underline; cursor: pointer; }
.scanner-manual-fallback { display: grid; gap: 5px; margin-top: 8px; }
.scanner-manual-fallback__row { display: flex; gap: 7px; }
.scanner-manual-fallback__row .field-input { min-width: 0; }
.scanner-session-counts { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 11px; color: var(--text-muted); font-size: .63rem; }
.scanner-session-counts strong { color: var(--text-secondary); font-weight: 600; }
.scanner-recent-table-wrap { width: 100%; overflow-x: auto; }
.scanner-recent-table { width: 100%; border-collapse: collapse; text-align: left; }
.scanner-recent-table th { padding: 8px 7px; border-bottom: 1px solid var(--border); background: var(--surface-alt); color: var(--text-muted); font-size: .61rem; font-weight: 600; white-space: nowrap; }
.scanner-recent-table td { padding: 8px 7px; border-bottom: 1px solid var(--border-light); color: var(--text-secondary); font-size: .64rem; }
.scanner-recent-table tr:last-child td { border-bottom: 0; }
.scanner-recent-table td:nth-child(2) { color: var(--text-primary); font-weight: 600; }
.scanner-recent-table td:nth-child(3) { font-family: ui-monospace, 'SF Mono', Menlo, monospace; white-space: nowrap; }
.scanner-recent-table__empty { padding: 28px 8px !important; color: var(--text-muted) !important; text-align: center; }
.scanner-table-status { display: inline-flex; min-height: 22px; align-items: center; padding: 0 9px; border-radius: 999px; background: var(--positive-bg); color: var(--positive); font-size: .6rem; font-weight: 700; white-space: nowrap; }
.scanner-table-status.is-late { background: var(--warning-bg); color: var(--warning); }
.scanner-table-status.is-error { background: var(--danger-bg); color: var(--danger); }
.scanner-table-status.is-warning { background: var(--warning-bg); color: var(--warning); }
.scanner-clear-button { margin-top: 8px; }
.scanner-status-pill { min-height: 27px; padding: 0 9px; font-size: .63rem; }
.scanner-status-rows { display: grid; }
.scanner-status-rows > div { display: grid; grid-template-columns: 19px minmax(85px, .7fr) minmax(0, 1fr); gap: 8px; padding: 10px 1px; border-top: 1px solid var(--border-light); }
.scanner-status-rows > div > svg { color: var(--text-secondary); }
.scanner-status-rows > div > span { color: var(--text-muted); font-size: .66rem; }
.scanner-status-rows > div > strong { color: var(--text-primary); font-size: .65rem; font-weight: 600; text-align: right; overflow-wrap: anywhere; }
.scanner-gateway-note { margin: 9px 0 0; padding: 8px 9px; border: 1px solid var(--warning-border); border-radius: 7px; background: var(--warning-bg); color: var(--warning); font-size: .65rem; line-height: 1.45; }
.scanner-gateway-note.is-configured { border-color: var(--positive-border); background: var(--positive-bg); color: var(--positive); }
.scanner-howto-card { border-color: var(--info-border); }
.scanner-howto-card .scanner-card__header h2,
.scanner-howto-card .scanner-card__header h2 svg { color: var(--info); }
.scanner-howto-list { display: grid; gap: 9px; margin: 0; padding: 0; list-style: none; }
.scanner-howto-list li { display: grid; grid-template-columns: 22px minmax(0, 1fr); align-items: start; gap: 8px; }
.scanner-howto-list li > span { display: grid; width: 20px; height: 20px; place-items: center; border-radius: 50%; background: var(--info-bg); color: var(--info); font-size: .64rem; font-weight: 700; }
.scanner-howto-list p { margin: 1px 0 0; color: var(--text-muted); font-size: .67rem; line-height: 1.45; }
.scanner-information-card__grid { align-items: stretch; }
.scanner-information-card__grid > div { display: grid; min-width: 0; flex: 1 1 0; gap: 5px; padding: 2px 10px; }
.scanner-information-card__grid > div + div { border-left: 1px solid var(--border); }
.scanner-information-card__grid strong { gap: 6px; color: var(--text-primary); font-size: .68rem; overflow-wrap: anywhere; }
.scanner-information-card__grid strong.is-ready { color: var(--positive); }
.scanner-information-card__grid strong.is-offline { color: var(--danger); }
.scanner-information-card__grid small { color: var(--text-muted); font-size: .62rem; }
.scanner-manual-card { padding: 14px; }
.scanner-manual-card .scanner-card__header { margin-bottom: 10px; }
#excused-student,
#excused-student option { background-color: #fff; color: var(--text-primary); }
.scanner-capture-input { position: fixed; top: 0; left: -1000px; width: 1px; height: 1px; opacity: 0; pointer-events: none; }

@media (max-width: 1050px) {
  .scanner-layout { grid-template-columns: minmax(0, 1.55fr) minmax(260px, 1fr); }
  .scanner-active-card__contacts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .scanner-active-card__contacts > .btn { grid-column: 1 / -1; justify-self: start; }
  .scanner-workbench { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 800px) {
  .scanner-layout { grid-template-columns: minmax(0, 1fr); }
  .scanner-sidebar { grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: start; }
  .scanner-sidebar > .scanner-card { min-width: 0; }
  .scanner-status-rows > div { grid-template-columns: 18px minmax(0, 1fr); }
  .scanner-status-rows > div > strong { grid-column: 2; text-align: left; }
}
@media (max-width: 600px) {
  .scanner-page__header { align-items: flex-start; flex-direction: column; }
  .scanner-page__actions { width: 100%; justify-content: space-between; }
  .scanner-layout { gap: 12px; }
  .scanner-workbench,
  .scanner-sidebar { grid-template-columns: minmax(0, 1fr); }
  .scanner-active-card { gap: 12px; padding: 12px; }
  .scanner-active-card__student { grid-template-columns: minmax(74px, 104px) minmax(0, 1fr); gap: 12px; }
  .scanner-active-card__details h2 { font-size: 1.05rem; }
  .scanner-active-card__summary { gap: 10px; }
  .scanner-active-card__summary > div { gap: 5px; }
  .scanner-attendance-pill { min-height: 29px; padding: 0 12px; font-size: .7rem; }
  .scanner-active-card__contacts { grid-template-columns: minmax(0, 1fr); }
  .scanner-active-card__contacts > .btn { grid-column: auto; }
  .scanner-controls-card__actions { align-items: stretch; flex-direction: column; }
  .scanner-controls-card__actions > .btn { width: 100%; }
  .scanner-status-rows > div { grid-template-columns: 19px minmax(80px, .8fr) minmax(0, 1fr); }
  .scanner-status-rows > div > strong { grid-column: auto; text-align: right; }
  .scanner-recent-table { min-width: 480px; }
}

@media (max-width: 900px) {
  .data-table {
    width: 100%;
    max-width: 100%;
    min-width: 0;
    table-layout: fixed;
  }
  .data-table thead th,
  .data-table tbody td {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .data-table thead th { white-space: normal; }
  .sms-logs-table { min-width: 0; }
}

@media (max-width: 640px) {
  .data-table thead th,
  .data-table tbody td {
    padding: .35rem .4rem;
    font-size: .7rem;
  }
  .data-table .table-sort-button {
    min-height: 34px;
    gap: .2rem;
    padding: .3rem;
    font-size: .65rem;
  }
  .students-table th:first-child,
  .students-table td:first-child { width: 23%; }
  .students-table th:nth-child(2),
  .students-table td:nth-child(2) { width: 35%; }
  .students-table th:nth-child(7),
  .students-table td:nth-child(7) { width: 14%; }
  .students-table th:last-child,
  .students-table td:last-child { width: 28%; }
  .students-table .row-actions { gap: .15rem; }
  .scanner-recent-table {
    width: 100%;
    min-width: 0;
    table-layout: fixed;
  }
  .scanner-recent-table th,
  .scanner-recent-table td {
    min-width: 0;
    padding: 6px 4px;
    overflow-wrap: anywhere;
    white-space: normal;
  }
  .scanner-table-status { white-space: normal; }
  .dashboard-activity-table { table-layout: fixed; }
  .dashboard-activity-table th,
  .dashboard-activity-table td {
    min-width: 0;
    padding: 6px 4px;
    overflow-wrap: anywhere;
    white-space: normal;
  }
  .dashboard-activity-table__name {
    height: auto;
    overflow: visible;
    text-overflow: clip;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .dashboard-activity-table__time { white-space: normal; }
}

.app-content {
  container-name: app-content;
  container-type: inline-size;
  background-color: var(--bg-page);
  background-image:
    linear-gradient(135deg, rgba(240, 242, 246, .78), rgba(240, 242, 246, .9)),
    url('./imports/lnhs-banner.png');
  background-position: center, right 28%;
  background-size: cover;
  background-repeat: no-repeat;
}

html[data-theme='dark'] .app-content {
  background-image:
    linear-gradient(135deg, rgba(13, 23, 38, .78), rgba(13, 23, 38, .9)),
    url('./imports/lnhs-banner.png');
}

.student-delete-confirmation {
  display: grid;
  gap: .75rem;
}

.student-delete-confirmation p {
  margin: 0;
  color: var(--text-secondary);
  font-size: .84rem;
  line-height: 1.55;
}

.student-delete-confirmation p:first-child { color: var(--text-primary); }
.student-delete-confirmation p:nth-child(2) {
  padding: .7rem .75rem;
  border: 1px solid var(--warning-border);
  border-radius: var(--r-sm);
  background: var(--warning-bg);
}

@media (max-width: 1366px) {
  .sms-logs-table {
    width: 100%;
    min-width: 0;
    table-layout: fixed;
  }
  .sms-logs-table th:nth-child(1),
  .sms-logs-table td:nth-child(1):not([colspan]),
  .sms-logs-table th:nth-child(3),
  .sms-logs-table td:nth-child(3):not([colspan]),
  .sms-logs-table th:nth-child(7),
  .sms-logs-table td:nth-child(7):not([colspan]) { display: none; }
  .sms-logs-table th { white-space: normal; overflow-wrap: anywhere; }
  .sms-logs-table td { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
  .sms-logs-table th:nth-child(2),
  .sms-logs-table td:nth-child(2) { width: 20%; }
  .sms-logs-table th:nth-child(4),
  .sms-logs-table td:nth-child(4) { width: 17%; }
  .sms-logs-table th:nth-child(5),
  .sms-logs-table td:nth-child(5) { width: 26%; }
  .sms-logs-table th:nth-child(6),
  .sms-logs-table td:nth-child(6) { width: 11%; }
  .sms-logs-table th:nth-child(8),
  .sms-logs-table td:nth-child(8) { width: 16%; }
  .sms-logs-table th:nth-child(9),
  .sms-logs-table td:nth-child(9) { width: 10%; }
}

@media (max-width: 600px) {
  .sms-logs-table th:nth-child(4),
  .sms-logs-table td:nth-child(4):not([colspan]) { display: none; }
  .sms-logs-table th:nth-child(2),
  .sms-logs-table td:nth-child(2) { width: 20%; }
  .sms-logs-table th:nth-child(5),
  .sms-logs-table td:nth-child(5) { width: 34%; }
  .sms-logs-table th:nth-child(6),
  .sms-logs-table td:nth-child(6) { width: 16%; }
  .sms-logs-table th:nth-child(8),
  .sms-logs-table td:nth-child(8) { width: 20%; }
  .sms-logs-table th:nth-child(9),
  .sms-logs-table td:nth-child(9) { width: 10%; }
  .sms-logs-table thead th,
  .sms-logs-table tbody td { padding: .3rem .25rem; font-size: .68rem; }
  .sms-logs-table .row-actions .btn { min-height: 24px; padding: .1rem .15rem; font-size: .62rem; gap: .1rem; }
}

@media (max-width: 800px) {
  .period-register { width: calc(100% - 2px); }
  .period-register .period-cell { min-width: 64px; }
}

@media (max-width: 1100px) {
  .teachers-table,
  .parents-table { width: 100%; min-width: 0; table-layout: fixed; }
  .teachers-table th,
  .teachers-table td,
  .parents-table th,
  .parents-table td {
    min-width: 0;
    padding: .4rem .3rem;
    font-size: .74rem;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .teachers-table th:nth-child(1),
  .teachers-table td:nth-child(1) { width: 20%; }
  .teachers-table th:nth-child(2),
  .teachers-table td:nth-child(2) { width: 24%; }
  .teachers-table th:nth-child(3),
  .teachers-table td:nth-child(3) { width: 10%; }
  .teachers-table th:nth-child(4),
  .teachers-table td:nth-child(4) { width: 18%; }
  .teachers-table th:nth-child(5),
  .teachers-table td:nth-child(5) { width: 12%; }
  .teachers-table th:nth-child(6),
  .teachers-table td:nth-child(6) { width: 16%; }
  .teachers-table .row-actions,
  .parents-table .row-actions { justify-content: flex-start; flex-wrap: wrap; gap: .2rem; }

  .parents-table th:nth-child(1),
  .parents-table td:nth-child(1) { width: 24%; }
  .parents-table th:nth-child(2),
  .parents-table td:nth-child(2) { width: 22%; }
  .parents-table th:nth-child(3),
  .parents-table td:nth-child(3) { width: 22%; }
  .parents-table th:nth-child(4),
  .parents-table td:nth-child(4) { width: 13%; }
  .parents-table th:nth-child(5),
  .parents-table td:nth-child(5) { width: 19%; }
}

@media (max-width: 900px) {
  .teachers-table th:nth-child(3),
  .teachers-table td:nth-child(3),
  .teachers-table th:nth-child(4),
  .teachers-table td:nth-child(4) { display: none; }
  .teachers-table th:nth-child(1),
  .teachers-table td:nth-child(1) { width: 26%; }
  .teachers-table th:nth-child(2),
  .teachers-table td:nth-child(2) { width: 28%; }
  .teachers-table th:nth-child(5),
  .teachers-table td:nth-child(5) { width: 24%; }
  .teachers-table th:nth-child(6),
  .teachers-table td:nth-child(6) { width: 22%; }
  .teachers-table .pill-status {
    max-width: 100%;
    min-width: 0;
    padding: .15rem .25rem;
    font-size: .62rem;
    line-height: 1.2;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .teachers-table tbody .row-actions .btn { min-height: 24px; padding: .1rem .18rem; font-size: .62rem; gap: .1rem; }

  .parents-table th:nth-child(4),
  .parents-table td:nth-child(4) { display: none; }
  .parents-table th:nth-child(1),
  .parents-table td:nth-child(1) { width: 35%; }
  .parents-table th:nth-child(2),
  .parents-table td:nth-child(2) { width: 25%; }
  .parents-table th:nth-child(3),
  .parents-table td:nth-child(3) { width: 22%; }
  .parents-table th:nth-child(5),
  .parents-table td:nth-child(5) { width: 18%; }
}

.page-cover__eyebrow { letter-spacing: .08em; }
.page-cover__actions .btn { min-height: 38px; }

.card {
  border-radius: 8px;
  background: var(--surface);
  box-shadow: 0 6px 20px rgba(10, 22, 40, .06);
}

html[data-theme='dark'] .card {
  background: rgba(19, 31, 48, .96);
  box-shadow: 0 8px 24px rgba(0, 0, 0, .2);
}

.students-table-card {
  border: 1px solid var(--border);
  background: var(--surface);
}

.students-table th {
  font-size: var(--fs-xs);
  line-height: 1.3;
  white-space: normal;
}

.students-table tbody tr:nth-child(even) td { background: rgba(222, 231, 240, .24); }
html[data-theme='dark'] .students-table tbody tr:nth-child(even) td { background: rgba(255, 255, 255, .025); }
.students-table tbody tr:hover td { background: var(--surface-alt); }

.app-content--students { padding: 12px; }
.app-content--students > .animate-fade-in { width: 100%; min-width: 0; }
.app-content--students .students-table-card {
  margin: 0 -10px;
  border-color: rgba(208, 218, 228, .8);
  background: rgba(255, 255, 255, .8);
  box-shadow: 0 8px 26px rgba(17, 24, 39, .07);
  backdrop-filter: blur(7px);
}
.app-content--students .students-table { background: transparent; }
.app-content--students .students-table tbody td { background: rgba(255, 255, 255, .78); }
.app-content--students .students-table tbody tr:nth-child(even) td { background: rgba(241, 245, 249, .66); }
.app-content--students .students-table tbody tr:hover td { background: rgba(224, 235, 247, .84); }
html[data-theme='dark'] .app-content--students .students-table-card { border-color: rgba(97, 119, 146, .5); background: rgba(19, 31, 48, .82); }
html[data-theme='dark'] .app-content--students .students-table tbody td { background: rgba(19, 31, 48, .76); }
html[data-theme='dark'] .app-content--students .students-table tbody tr:nth-child(even) td { background: rgba(35, 54, 77, .72); }
html[data-theme='dark'] .app-content--students .students-table tbody tr:hover td { background: rgba(46, 69, 97, .86); }

.card:not(.students-table-card):has(.data-table) {
  overflow: hidden;
  border-color: rgba(208, 218, 228, .8);
  background: rgba(255, 255, 255, .8);
  box-shadow: 0 8px 26px rgba(17, 24, 39, .07);
  backdrop-filter: blur(7px);
}
.card:not(.students-table-card):has(.data-table) .data-table { background: transparent; }
.card:not(.students-table-card):has(.data-table) .data-table tbody td { background: rgba(255, 255, 255, .78); }
.card:not(.students-table-card):has(.data-table) .data-table tbody tr:nth-child(even) td { background: rgba(241, 245, 249, .66); }
.card:not(.students-table-card):has(.data-table) .data-table tbody tr:hover td { background: rgba(224, 235, 247, .84); }
html[data-theme='dark'] .card:not(.students-table-card):has(.data-table) {
  border-color: rgba(97, 119, 146, .5);
  background: rgba(19, 31, 48, .82);
}
html[data-theme='dark'] .card:not(.students-table-card):has(.data-table) .data-table tbody td { background: rgba(19, 31, 48, .76); }
html[data-theme='dark'] .card:not(.students-table-card):has(.data-table) .data-table tbody tr:nth-child(even) td { background: rgba(35, 54, 77, .72); }
html[data-theme='dark'] .card:not(.students-table-card):has(.data-table) .data-table tbody tr:hover td { background: rgba(46, 69, 97, .86); }

.app-toast-stack {
  position: fixed;
  top: 82px;
  right: 20px;
  z-index: 300;
  display: grid;
  width: min(390px, calc(100vw - 32px));
  gap: 9px;
  pointer-events: none;
}

.app-toast {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) 28px;
  align-items: start;
  gap: 10px;
  padding: 13px 12px;
  border: 1px solid var(--border);
  border-left: 4px solid var(--warning);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-primary);
  box-shadow: 0 12px 30px rgba(10, 22, 40, .18);
  animation: app-toast-enter .22s ease-out both;
  pointer-events: auto;
}

.app-toast--error { border-left-color: var(--danger); }
.app-toast--warning { border-left-color: var(--warning); }
.app-toast__icon { display: grid; width: 24px; height: 24px; place-items: center; border-radius: 50%; background: var(--warning-bg); color: var(--warning); }
.app-toast--error .app-toast__icon { background: var(--danger-bg); color: var(--danger); }
.app-toast__body { min-width: 0; }
.app-toast__body > strong { display: block; color: var(--text-primary); font-size: 13px; font-weight: 700; line-height: 1.35; }
.app-toast__body > p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; }
.app-toast__details { margin-top: 6px; color: var(--text-muted); font-size: 11px; }
.app-toast__details summary { width: fit-content; cursor: pointer; font-weight: 600; }
.app-toast__details p { margin: 4px 0 0; overflow-wrap: anywhere; }
.app-toast__close { display: grid; width: 28px; height: 28px; place-items: center; border: 0; border-radius: 5px; background: transparent; color: var(--text-muted); cursor: pointer; }
.app-toast__close:hover { background: var(--surface-alt); color: var(--text-primary); }
.app-toast__close:focus-visible { outline: 2px solid #6f95bf; outline-offset: 1px; }
@keyframes app-toast-enter { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: translateY(0); } }
@media (max-width: 600px) { .app-toast-stack { top: 68px; right: 12px; width: calc(100vw - 24px); } }
@keyframes app-toast-fade { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .app-toast { animation: app-toast-fade .12s ease-out both; } }

@container app-content (max-width: 1160px) {
  .page-cover__content { gap: 1.25rem; }

  .students-table th:nth-child(3),
  .students-table td:nth-child(3),
  .students-table th:nth-child(4),
  .students-table td:nth-child(4),
  .students-table th:nth-child(5),
  .students-table td:nth-child(5),
  .students-table th:nth-child(6),
  .students-table td:nth-child(6) { display: none; }
  .students-table th:first-child,
  .students-table td:first-child { width: 20%; }
  .students-table th:nth-child(2),
  .students-table td:nth-child(2) { width: 38%; }
  .students-table th:nth-child(7),
  .students-table td:nth-child(7) { width: 14%; }
  .students-table th:last-child,
  .students-table td:last-child { width: 28%; }
  .students-table__meta { display: block; margin-top: .25rem; color: var(--text-muted); font-size: .85rem; line-height: 1.4; overflow-wrap: anywhere; }
  .students-table .row-actions { justify-content: center; flex-wrap: nowrap; gap: .3rem; }
  .students-table tbody .row-actions .btn {
    display: inline-grid;
    width: 32px;
    min-width: 32px;
    height: 34px;
    min-height: 34px;
    place-items: center;
    padding: .3rem;
    font-size: 0;
    gap: 0;
  }
  .students-table tbody .row-actions .btn svg { width: 15px; height: 15px; }

  .teachers-table th:nth-child(3),
  .teachers-table td:nth-child(3),
  .teachers-table th:nth-child(4),
  .teachers-table td:nth-child(4),
  .parents-table th:nth-child(4),
  .parents-table td:nth-child(4) { display: none; }
  .teachers-table th:nth-child(1),
  .teachers-table td:nth-child(1) { width: 30%; }
  .teachers-table th:nth-child(2),
  .teachers-table td:nth-child(2) { width: 38%; }
  .teachers-table th:nth-child(5),
  .teachers-table td:nth-child(5) { width: 14%; }
  .teachers-table th:nth-child(6),
  .teachers-table td:nth-child(6) { width: 18%; }
  .parents-table th:nth-child(1),
  .parents-table td:nth-child(1) { width: 34%; }
  .parents-table th:nth-child(2),
  .parents-table td:nth-child(2) { width: 28%; }
  .parents-table th:nth-child(3),
  .parents-table td:nth-child(3) { width: 23%; }
  .parents-table th:nth-child(5),
  .parents-table td:nth-child(5) { width: 15%; }
  .teachers-table .row-actions,
  .parents-table .row-actions { justify-content: center; gap: .25rem; }
  .teachers-table tbody .row-actions .btn,
  .parents-table tbody .row-actions .btn {
    display: inline-grid;
    width: 32px;
    min-width: 32px;
    height: 34px;
    min-height: 34px;
    place-items: center;
    padding: .3rem;
    font-size: 0;
    gap: 0;
  }
  .teachers-table tbody .row-actions .btn svg,
  .parents-table tbody .row-actions .btn svg { width: 15px; height: 15px; }
}

@container app-content (max-width: 760px) {
  .page-cover__content { min-height: 0; align-items: flex-start; flex-direction: column; padding: 1.25rem; }
  .page-cover__title { font-size: 1.7rem; }
  .page-cover__actions { width: 100%; justify-content: flex-start; }
}

@container app-content (max-width: 600px) {
  .students-table thead th { padding: .65rem .4rem; font-size: .82rem; }
  .app-content .students-table tbody td { padding: .65rem .4rem; font-size: .9rem; }
  .students-table .cell-name { font-size: .95rem; font-weight: 600; }
  .students-table__meta { font-size: .86rem; line-height: 1.4; }
  .students-table th:first-child,
  .students-table td:first-child,
  .students-table th:nth-child(7),
  .students-table td:nth-child(7) { display: none; }
  .students-table th:nth-child(2),
  .students-table td:nth-child(2) { width: 48%; }
  .students-table th:last-child,
  .students-table td:last-child { width: 52%; }
  .students-table .row-actions { gap: .2rem; }
  .students-table tbody .row-actions .btn { width: 24px; min-width: 24px; height: 28px; min-height: 28px; padding: .2rem; }
  .students-table tbody .row-actions .btn svg { width: 13px; height: 13px; }
  .students-table .cell-name { font-weight: 600; }

  .teachers-table th:nth-child(1),
  .teachers-table td:nth-child(1) { width: 31%; }
  .teachers-table th:nth-child(2),
  .teachers-table td:nth-child(2) { width: 35%; }
  .teachers-table th:nth-child(5),
  .teachers-table td:nth-child(5) { width: 16%; }
  .teachers-table th:nth-child(6),
  .teachers-table td:nth-child(6) { width: 18%; }
  .parents-table th:nth-child(1),
  .parents-table td:nth-child(1) { width: 36%; }
  .parents-table th:nth-child(2),
  .parents-table td:nth-child(2) { width: 28%; }
  .parents-table th:nth-child(3),
  .parents-table td:nth-child(3) { width: 18%; }
  .parents-table th:nth-child(5),
  .parents-table td:nth-child(5) { width: 18%; }

  .toolbar__search { min-width: min(100%, 220px); max-width: none; }
  .toolbar__select { flex: 1 1 140px; }
}

.app-content--settings {
  background-color: #f3f5f8;
}

html[data-theme='dark'] .app-content--settings { background-color: var(--bg-page); }

.settings-page {
  display: grid;
  width: 100%;
  min-width: 0;
  gap: 1rem;
  padding: .5rem;
}

.settings-page .page-cover__bg,
.settings-page .page-cover__overlay,
.settings-page .page-cover__accent { display: block; }
.settings-page .page-cover__actions { flex-shrink: 0; }

.settings-cover__datetime { display: grid; gap: 7px; color: rgba(255, 255, 255, .86); font-size: 12px; }
.settings-cover__datetime span { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
.settings-cover__datetime svg { color: #e2c47f; }

.settings-layout {
  display: grid;
  grid-template-columns: 190px minmax(0, 1fr);
  gap: .75rem;
  align-items: start;
  max-width: 1120px;
  padding: .65rem;
  border: 1px solid #e4e8ee;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 8px 24px rgba(17, 24, 39, .06);
}

html[data-theme='dark'] .settings-layout { border-color: var(--border); background: var(--surface); }

.settings-tabs {
  position: sticky;
  top: .75rem;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: .3rem;
  border: 0;
  border-radius: 6px;
  background: transparent;
}

.settings-tab {
  min-height: 42px;
  padding: .65rem .75rem;
  border-left: 3px solid transparent;
  border-radius: 6px;
  color: #536176;
  font-size: .9rem;
  font-weight: 500;
}

.settings-tab svg { width: 17px; height: 17px; color: #718198; }
.settings-tab:hover { background: #f3f6fa; color: #172b46; }
.settings-tab.is-active { border-left-color: #315d92; background: #eaf1f9; color: #173a63; font-weight: 600; }
.settings-tab.is-active svg { color: #315d92; }
html[data-theme='dark'] .settings-tab { color: var(--text-secondary); }
html[data-theme='dark'] .settings-tab:hover { background: var(--surface-alt); color: var(--text-primary); }
html[data-theme='dark'] .settings-tab.is-active { border-left-color: #88add8; background: #1b304a; color: #e8f0ff; }
html[data-theme='dark'] .settings-tab.is-active svg { color: #a7c7ed; }

.settings-content { min-width: 0; padding: .75rem 1rem; border-left: 1px solid #e8ebf0; }
html[data-theme='dark'] .settings-content { border-left-color: var(--border); }
.settings-panel { overflow: visible; border: 0; border-radius: 0; background: transparent; box-shadow: none; }
.settings-section { max-width: 680px; gap: 1rem; padding: .5rem 0; }
.settings-section__title { padding-bottom: .65rem; color: var(--text-primary); font-size: 15px; font-weight: 700; letter-spacing: .01em; text-transform: none; }
.settings-section__hint { color: var(--text-muted); font-size: 13px; line-height: 1.55; }
.settings-page .field-label { margin-bottom: .4rem; color: var(--text-muted); font-size: 12px; font-weight: 500; letter-spacing: .03em; }
.settings-page .field-input { min-height: 42px; padding: .6rem .75rem; border-color: #d9e0e8; border-radius: 6px; background: #fff; font-size: 14px; }
.settings-page .field-input:focus { border-color: #5a83b1; box-shadow: 0 0 0 3px rgba(49, 93, 146, .12); }
html[data-theme='dark'] .settings-page .field-input { border-color: var(--border); background: var(--surface); color: var(--text-primary); }
html[data-theme='dark'] .settings-page .field-input::placeholder { color: var(--text-muted); }
.settings-form-grid { gap: 1rem; }
.settings-page .theme-switch { border-color: #e1e6ed; background: #f6f8fa; }
.settings-page .theme-switch__option { min-height: 38px; padding: .5rem .85rem; }
.settings-page .theme-switch__option.is-active { border-color: #cbd9e8; background: #fff; color: #214a75; box-shadow: 0 1px 3px rgba(17, 24, 39, .08); }
html[data-theme='dark'] .settings-page .theme-switch { border-color: var(--border); background: var(--bg-sunken); }
html[data-theme='dark'] .settings-page .theme-switch__option { color: var(--text-secondary); }
html[data-theme='dark'] .settings-page .theme-switch__option.is-active { border-color: var(--border-strong); background: var(--surface); color: var(--text-primary); box-shadow: none; }

@container app-content (max-width: 760px) {
  .settings-page { padding: .25rem; }
  .settings-layout { grid-template-columns: minmax(0, 1fr); gap: .25rem; padding: .45rem; }
  .settings-tabs { position: static; flex-direction: row; overflow-x: auto; gap: 3px; border-bottom: 1px solid var(--border); }
  .settings-tab { flex: 0 0 auto; min-height: 40px; border: 0; border-bottom: 3px solid transparent; border-radius: 5px 5px 0 0; padding: .55rem .7rem; }
  .settings-tab.is-active { border: 0; border-bottom: 3px solid #315d92; }
  html[data-theme='dark'] .settings-tab.is-active { border-bottom-color: #88add8; }
  .settings-content { padding: .75rem .65rem; border-left: 0; }
  .settings-section { max-width: none; padding: .25rem 0; }
  .settings-cover__datetime { display: flex; flex-wrap: wrap; gap: 8px 16px; }
}

@container app-content (max-width: 480px) {
  .settings-cover__datetime { gap: 8px 14px; font-size: 11px; }
  .settings-form-grid { grid-template-columns: minmax(0, 1fr); }
}

.account-settings-modal {
  width: min(720px, calc(100vw - 32px));
  max-height: min(720px, calc(100dvh - 40px));
  border-radius: 10px;
}

.account-settings-modal .modal-header { min-height: 60px; padding: 1rem 1.25rem; }
.account-settings-modal .modal-title { font-size: 17px; }
.account-settings-modal .modal-body { display: flex; min-height: 0; overflow: hidden; padding: 0; }
.account-settings-modal__body { display: grid; width: 100%; min-height: 0; grid-template-columns: 158px minmax(0, 1fr); }
.account-settings-tabs { display: flex; flex-direction: column; gap: 4px; padding: 14px 10px; border-right: 1px solid var(--border); background: var(--surface-alt); }
.account-settings-tab { display: flex; min-height: 42px; align-items: center; gap: 9px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; color: var(--text-secondary); font: inherit; font-size: 13px; font-weight: 500; text-align: left; cursor: pointer; }
.account-settings-tab svg { flex: 0 0 auto; color: var(--text-muted); }
.account-settings-tab:hover { background: rgba(49, 93, 146, .07); }
.account-settings-tab.is-active { background: #e8f0fa; color: #214a75; font-weight: 600; }
.account-settings-tab.is-active svg { color: #315d92; }
.account-settings-tab:focus-visible { outline: 2px solid #6f95bf; outline-offset: 1px; }
.account-settings-panel { display: grid; min-width: 0; align-content: start; gap: 14px; overflow-y: auto; padding: 20px; }
.account-settings-section { display: grid; gap: 14px; max-width: 560px; }
.account-settings-profile { display: flex; align-items: center; gap: 12px; padding: 13px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-alt); }
.account-settings-profile__avatar { display: grid; width: 48px; height: 48px; flex: 0 0 48px; place-items: center; overflow: hidden; border: 1px solid rgba(185, 149, 87, .55); border-radius: 50%; background: linear-gradient(145deg, #f1e4c4, #c9a76b); color: #182b44; font-size: 16px; font-weight: 700; }
.account-settings-profile__avatar img { width: 100%; height: 100%; object-fit: cover; }
.account-settings-profile strong { display: block; color: var(--text-primary); font-size: 14px; }
.account-settings-profile p { margin: 3px 0 0; color: var(--text-muted); font-size: 12px; }
.account-settings-photo-control { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 13px; border: 1px dashed var(--border-strong); border-radius: 8px; background: var(--surface); }
.account-settings-photo-control__copy { display: grid; gap: 3px; }
.account-settings-photo-control__copy strong { color: var(--text-primary); font-size: 13px; font-weight: 600; }
.account-settings-photo-control__copy small { color: var(--text-muted); font-size: 11px; }
.account-settings-photo-picker { position: relative; display: inline-flex; min-height: 36px; align-items: center; justify-content: center; gap: 6px; flex: 0 0 auto; padding: 0 11px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--text-secondary); font-size: 12px; font-weight: 600; cursor: pointer; }
.account-settings-photo-picker:hover { border-color: #9eb4cd; background: var(--surface-alt); }
.account-settings-photo-picker:focus-within { outline: 2px solid #6f95bf; outline-offset: 2px; }
.account-settings-photo-picker input { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); clip-path: inset(50%); white-space: nowrap; }
.account-settings-readonly { display: flex; align-items: center; gap: 9px; }
.account-settings-readonly > svg { flex: 0 0 auto; color: var(--text-muted); }
.account-settings-readonly .field-input { flex: 1; background: var(--surface-alt); color: var(--text-muted); }
.account-settings-note { display: flex; align-items: flex-start; gap: 8px; padding: 11px 12px; border: 1px solid var(--border); border-radius: 7px; background: var(--surface-alt); color: var(--text-muted); font-size: 12px; line-height: 1.45; }
.account-settings-note svg { flex: 0 0 auto; margin-top: 1px; color: #52779f; }
.account-settings-section__heading { display: flex; align-items: flex-start; gap: 10px; padding-bottom: 12px; border-bottom: 1px solid var(--border); }
.account-settings-section__heading > svg { flex: 0 0 auto; margin-top: 2px; color: #52779f; }
.account-settings-section__heading h3 { margin: 0; color: var(--text-primary); font-size: 14px; font-weight: 700; }
.account-settings-section__heading p { margin: 4px 0 0; color: var(--text-muted); font-size: 12px; line-height: 1.45; }
.account-settings-modal .modal-footer { min-height: 62px; padding: 10px 16px; }
.account-settings-modal__footer { display: flex; width: 100%; align-items: center; justify-content: flex-end; gap: 8px; }
html[data-theme='dark'] .account-settings-tab.is-active { background: #203954; color: #d7e8fb; }
html[data-theme='dark'] .account-settings-tab.is-active svg { color: #a7c7ed; }
html[data-theme='dark'] .account-settings-profile,
html[data-theme='dark'] .account-settings-note { background: var(--surface-alt); }

@media (max-width: 600px) {
  .account-settings-modal { width: calc(100vw - 20px); max-height: calc(100dvh - 20px); }
  .account-settings-modal .modal-header { min-height: 54px; padding: .8rem 1rem; }
  .account-settings-modal__body { grid-template-columns: minmax(0, 1fr); }
  .account-settings-tabs { flex-direction: row; gap: 3px; overflow-x: auto; padding: 8px; border-right: 0; border-bottom: 1px solid var(--border); }
  .account-settings-tab { min-width: 0; min-height: 38px; flex: 0 0 auto; gap: 6px; padding: 0 9px; font-size: 12px; }
  .account-settings-tab svg { width: 14px; height: 14px; }
  .account-settings-panel { padding: 14px; }
  .account-settings-modal .modal-footer { min-height: 58px; padding: 8px 12px; }
}

@media (max-width: 767px) {
  .mobile-card-table .mobile-card-row > td { width: 100%; }
  .mobile-card-table .mobile-card-row > td[data-label='Actions'] .row-actions {
    display: grid;
    width: 100%;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: .45rem;
  }
  .mobile-card-table .mobile-card-row > td[data-label='Actions'] .row-actions > .btn {
    display: flex;
    width: 100%;
    min-width: 0;
    min-height: 40px;
    align-items: center;
    justify-content: center;
    padding: .45rem .6rem;
    font-size: .8rem;
    gap: .35rem;
    white-space: normal;
  }
  .teachers-table .mobile-card-row .row-actions > .btn:nth-child(3):last-child { grid-column: 1 / -1; }
  .sms-logs-table .mobile-card-row .row-actions > .btn { grid-column: 1 / -1; }
}
````

## src/main.jsx

**Program name:** main
**Description:** Bootstraps the React application and mounts the root component.
**Called by:** `index.html (Vite HTML entry)`
**Tables used:** None directly referenced.

```` jsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
````

## src/pages/About.jsx

**Program name:** About
**Description:** Implements the about page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import {
  Building2,
  Check,
  Clock3,
  Database,
  GraduationCap,
  HeartHandshake,
  QrCode,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import PageCover from '../components/PageCover';

const periods = [
  { code: 'AM-1', label: 'Morning arrival', detail: 'On time through 7:30 AM; later scans are marked late.' },
  { code: 'AM-2', label: 'Midday check-in', detail: 'A separate attendance record for the second morning period.' },
  { code: 'PM-1', label: 'Afternoon arrival', detail: 'The first afternoon checkpoint of the school day.' },
  { code: 'PM-2', label: 'End-of-day check-in', detail: 'The final attendance checkpoint.' },
];

const roles = [
  {
    icon: ShieldCheck,
    label: 'ADMINISTRATORS',
    title: 'A complete school view',
    detail: 'Manage student and staff records, monitor attendance, and review system activity.',
  },
  {
    icon: GraduationCap,
    label: 'TEACHERS',
    title: 'The classes that matter',
    detail: 'See students and attendance for assigned sections through a focused teacher portal.',
  },
  {
    icon: HeartHandshake,
    label: 'STUDENTS & FAMILIES',
    title: 'Simple scans, timely updates',
    detail: 'Students scan their QR ID; parents and guardians can receive attendance SMS updates.',
  },
];

export default function About() {
  return (
    <div className="about-page animate-fade-in">
      <PageCover
        eyebrow="LOOC NATIONAL HIGH SCHOOL · SYSTEM OVERVIEW"
        title="AttendSync"
        subtitle="A clearer picture of every school day, from the first QR scan to the last checkpoint."
      />

      <div className="about-page__body">
        <section className="about-intro" aria-labelledby="about-intro-title">
          <div className="about-intro__identity" aria-hidden="true">
            <span><QrCode size={36} strokeWidth={1.5} /></span>
            <small>LNHS</small>
          </div>
          <div className="about-intro__copy">
            <p className="about-kicker">Built around the school day</p>
            <h2 id="about-intro-title">One scan. One trusted attendance record.</h2>
            <p>
              AttendSync connects QR check-ins, school records, and family notifications in one
              school attendance system for Looc National High School, Senior High School, in Looc, Romblon.
            </p>
          </div>
          <dl className="about-summary" aria-label="Attendance at a glance">
            <div><dt>Checkpoints</dt><dd>04 <span>each day</span></dd></div>
            <div><dt>Scan rule</dt><dd><Check size={16} /> <span>Once per period</span></dd></div>
            <div><dt>AM-1 cutoff</dt><dd>7:30 <span>AM</span></dd></div>
          </dl>
        </section>

        <section className="about-section" aria-labelledby="about-day-title">
          <div className="about-section__heading">
            <div>
              <p className="about-kicker">01 / A day at a glance</p>
              <h2 id="about-day-title">Four moments. One school day.</h2>
            </div>
            <p>Each student can be recorded once in each attendance period.</p>
          </div>
          <div className="about-periods">
            {periods.map(({ code, label, detail }, index) => (
              <article className={`about-period about-period--${index + 1}`} key={code}>
                <div className="about-period__top"><span>0{index + 1}</span><Clock3 size={17} aria-hidden="true" /></div>
                <h3>{code}</h3>
                <p className="about-period__label">{label}</p>
                <p className="about-period__detail">{detail}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="about-section about-section--workflow" aria-labelledby="about-workflow-title">
          <div className="about-section__heading">
            <div>
              <p className="about-kicker">02 / How it works</p>
              <h2 id="about-workflow-title">Attendance, connected.</h2>
            </div>
            <p>Made for fast check-ins and a dependable record behind every scan.</p>
          </div>
          <div className="about-workflow">
            <article>
              <span className="about-workflow__icon about-workflow__icon--gold"><QrCode size={20} aria-hidden="true" /></span>
              <div><h3>Scan at the gate</h3><p>A student presents their QR ID to a USB reader using keyboard-wedge input.</p></div>
            </article>
            <article>
              <span className="about-workflow__icon about-workflow__icon--green"><Database size={20} aria-hidden="true" /></span>
              <div><h3>Record by period</h3><p>Attendance is stored by student and checkpoint so each part of the day stays distinct.</p></div>
            </article>
            <article>
              <span className="about-workflow__icon about-workflow__icon--blue"><UsersRound size={20} aria-hidden="true" /></span>
              <div><h3>Keep families informed</h3><p>SMS notifications can share attendance updates with a student’s parent or guardian.</p></div>
            </article>
          </div>
        </section>

        <section className="about-section" aria-labelledby="about-roles-title">
          <div className="about-section__heading">
            <div>
              <p className="about-kicker">03 / The right view for each role</p>
              <h2 id="about-roles-title">One school. Clear responsibilities.</h2>
            </div>
          </div>
          <div className="about-roles">
            {roles.map(({ icon: Icon, label, title, detail }) => (
              <article className="about-role" key={label}>
                <Icon size={20} aria-hidden="true" />
                <p>{label}</p>
                <h3>{title}</h3>
                <span>{detail}</span>
              </article>
            ))}
          </div>
        </section>

        <section className="about-foundation" aria-labelledby="about-foundation-title">
          <div className="about-foundation__mark"><Building2 size={21} aria-hidden="true" /></div>
          <div className="about-foundation__copy">
            <p className="about-kicker">04 / Trust and foundation</p>
            <h2 id="about-foundation-title">School information, handled with care.</h2>
            <p>
              Sign-in uses Firebase Authentication, records are stored in Firestore, and server-managed
              functions run through the Express API. Access follows school roles: administrators manage
              the system, while teachers are limited to their assigned sections.
            </p>
            <p className="about-foundation__privacy">
              Student and family information is handled under the Data Privacy Act of 2012
              (Republic Act No. 10173). For requests about access, correction, or deletion, contact the school registrar.
            </p>
          </div>
          <div className="about-foundation__stack" aria-label="System technology">
            <span>FIREBASE AUTH</span><span>FIRESTORE</span><span>EXPRESS API</span>
          </div>
        </section>
      </div>
    </div>
  );
}
````

## src/pages/Attendance.jsx

**Program name:** Attendance
**Description:** Implements the attendance page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect, useState, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, Download } from 'lucide-react';
import Button from '../components/Button';
import Pagination from '../components/Pagination';
import PageCover from '../components/PageCover';
import SortableHeader, { sortRows } from '../components/SortableHeader';
import { useData } from '../context/DataContext';
import { downloadCsv } from '../utils/csvExport';

const STATUS_OPTS = ['All Status','Present','Late','Absent','Excused'];
const PERIODS = ['AM-1', 'AM-2', 'PM-1', 'PM-2'];
const PAGE_SIZE = 10;

function getAttendanceDateKey(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  let date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value?.toDate === 'function') {
    date = value.toDate();
  } else if (typeof value === 'string') {
    date = new Date(value);
  } else if (typeof value === 'object') {
    const seconds = Number(value._seconds ?? value.seconds);
    const rawNanoseconds = Number(value._nanoseconds ?? value.nanoseconds ?? 0);
    if (Number.isFinite(seconds)) {
      date = new Date(seconds * 1000 + (Number.isFinite(rawNanoseconds) ? rawNanoseconds : 0) / 1e6);
    }
  }

  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

function formatAttendanceTime(value) {
  if (typeof value === 'string') return value;
  if (!value) return '—';

  let date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value?.toDate === 'function') {
    date = value.toDate();
  } else if (typeof value === 'object') {
    const seconds = Number(value._seconds ?? value.seconds);
    const rawNanoseconds = Number(value._nanoseconds ?? value.nanoseconds ?? 0);
    if (Number.isFinite(seconds)) {
      date = new Date(seconds * 1000 + (Number.isFinite(rawNanoseconds) ? rawNanoseconds : 0) / 1e6);
    }
  }

  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date);
}

function getPeriodScan(record, period) {
  if (record.scans) return record.scans[period] || null;
  if (record.scans?.[period]) return record.scans[period];
  if (period === 'AM-1' && record.status) {
    return { time: record.time || null, status: record.status, smsStatus: record.smsStatus };
  }
  return null;
}

function getArrivalStatus(record) {
  if ('arrivalStatus' in record) return record.arrivalStatus;
  if (record.scans) return record.scans['AM-1']?.status || '';
  return record.status;
}

export default function Attendance() {
  const [searchParams] = useSearchParams();
  const [search, setSearch]     = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo]     = useState('');
  const [section, setSection]   = useState(() => searchParams.get('section') || 'All Sections');
  const [status, setStatus]     = useState('All Status');
  const [period, setPeriod] = useState('All Periods');
  const [sortColumn, setSortColumn] = useState('date');
  const [sortDirection, setSortDirection] = useState('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const { students, attendance, sections, offlineAttendance } = useData();
  const savedRecords = attendance.map((record) => {
    const student = students.find((item) => item.id === record.studentId);
    return { ...record, date: getAttendanceDateKey(record.date), studentId: student?.studentCode || student?.code || record.studentId, name: student?.name || record.studentId, section: student?.section || record.sectionId || 'Unassigned', sms: record.smsStatus || 'skipped' };
  });
  const queuedRecords = offlineAttendance.map((event) => {
    const student = students.find((item) => item.id === event.studentId);
    return {
      id: `offline-${event.eventId}`,
      date: event.date,
      studentId: student?.studentCode || student?.code || event.studentId,
      name: student?.name || event.studentId,
      section: student?.sectionName || student?.section || student?.sectionId || 'Unassigned',
      scans: { [event.period]: { time: event.time, status: 'pending-sync' } },
      sms: 'pending',
      pendingSync: true,
    };
  });
  const records = [...savedRecords, ...queuedRecords];
  const sectionOptions = ['All Sections', ...sections.map((item) => item.name)];
  const filtered = useMemo(() => records.filter((r) => {
    const q = search.toLowerCase();
    const periodScan = period === 'All Periods' ? null : getPeriodScan(r, period);
    const effectiveStatus = period === 'All Periods'
      ? getArrivalStatus(r)
      : periodScan?.status;
    return (!q || r.name.toLowerCase().includes(q) || r.studentId.includes(q))
      && (section === 'All Sections' || r.section === section)
      && (status === 'All Status' || effectiveStatus === status.toLowerCase())
      && (period === 'All Periods' || !!periodScan)
        && (!dateFrom || r.date >= dateFrom) && (!dateTo || r.date <= dateTo);
  }), [records, search, section, status, period, dateFrom, dateTo]);
  useEffect(() => setCurrentPage(1), [search, section, status, period, dateFrom, dateTo]);
  const sortedRecords = sortRows(filtered, sortColumn, sortDirection, (record, column) => {
    if (column === 'date') return record.date || '';
    if (column === 'student') return record.name || '';
    return record.section || '';
  });
  const pageRecords = sortedRecords.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const changeSort = (column) => {
    if (sortColumn === column) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortColumn(column);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };
  const exportFilteredCsv = () => {
    const headers = ['Date', 'Student ID', 'Student Name', 'Section', ...PERIODS.flatMap((item) => [`${item} Time`, `${item} Status`]), 'SMS Status'];
    const rows = sortedRecords.map((record) => [
      record.date,
      record.studentId,
      record.name,
      record.section,
      ...PERIODS.flatMap((item) => {
        const scan = getPeriodScan(record, item);
        return [formatAttendanceTime(scan?.time), scan?.status || ''];
      }),
      record.sms,
    ]);
    downloadCsv([headers, ...rows], `attendance-${dateFrom || 'all'}-to-${dateTo || 'all'}.csv`);
  };

  return (
    <div className="animate-fade-in">
      <PageCover
        eyebrow="Administrator Panel"
        title="Attendance Records"
        subtitle="Daily attendance register · four scan periods · server time is authoritative."
        actions={<Button variant="ghost" size="sm" onClick={exportFilteredCsv}><Download size={13} /> Export CSV</Button>}
      />

      {/* Filters */}
      <div className="card p-4 mb-4 flex flex-wrap gap-3">
        <div className="relative flex-1" style={{ minWidth:'220px' }}>
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color:'var(--text-muted)', pointerEvents:'none' }} />
          <input className="field-input pl-9" placeholder="Search by name or student ID…" value={search} onChange={(e)=>setSearch(e.target.value)} />
        </div>
        <div className="flex items-center gap-2">
          <label className="field-label mb-0" style={{ whiteSpace:'nowrap' }}>From</label>
          <input type="date" className="field-input" value={dateFrom} onChange={(e)=>setDateFrom(e.target.value)} style={{ width:'auto' }} />
        </div>
        <div className="flex items-center gap-2">
          <label className="field-label mb-0" style={{ whiteSpace:'nowrap' }}>To</label>
          <input type="date" className="field-input" value={dateTo} onChange={(e)=>setDateTo(e.target.value)} style={{ width:'auto' }} />
        </div>
        <div className="relative">
          <select className="field-input" value={section} onChange={(e)=>setSection(e.target.value)}>
            {sectionOptions.map(s=><option key={s}>{s}</option>)}
          </select>
        </div>
        <div className="relative">
          <select className="field-input" value={period} onChange={(e)=>setPeriod(e.target.value)}>
            {['All Periods', ...PERIODS].map((item)=><option key={item}>{item}</option>)}
          </select>
        </div>
        <div className="relative">
          <select className="field-input" value={status} onChange={(e)=>setStatus(e.target.value)}>
            {STATUS_OPTS.map(s=><option key={s}>{s}</option>)}
          </select>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table w-full period-register">
            <thead>
              <tr>
                <SortableHeader label="Date" column="date" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Student" column="student" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Section" column="section" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                {PERIODS.map((item)=><th key={item}>{item}</th>)}<th>SMS</th>
              </tr>
            </thead>
            <tbody>
              {pageRecords.map((r) => (
                <tr key={r.id}>
                  <td data-label="Date"><span className="mono">{r.date}</span></td>
                  <td data-label="Student">
                    <div style={{ fontWeight:600, fontSize:'.875rem' }}>{r.name}</div>
                    <div style={{ fontFamily:'JetBrains Mono', fontSize:'.7rem', color:'var(--text-muted)' }}>{r.studentId}</div>
                  </td>
                  <td data-label="Section" style={{ fontSize:'.85rem', color:'var(--text-sub)' }}>{r.section}</td>
                  {PERIODS.map((item) => {
                    const scan = getPeriodScan(r, item);
                    return <td data-label={item} key={item}>{scan ? <div className="period-cell"><span className="period-cell__time">{formatAttendanceTime(scan.time)}</span><span className={`badge badge-${scan.status}`}>{scan.status === 'present' ? (item === 'AM-1' ? 'ON-TIME' : 'PRESENT') : String(scan.status).toUpperCase()}</span></div> : <span className="period-cell__empty">—</span>}</td>;
                  })}
                  <td data-label="SMS"><span className={`badge badge-${r.sms}`}>{r.sms.toUpperCase()}</span></td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan="8" className="empty-row">No records match your filters.</td></tr>}
            </tbody>
          </table>
        </div>
        <Pagination totalItems={sortedRecords.length} currentPage={currentPage} pageSize={PAGE_SIZE} onPageChange={setCurrentPage} itemLabel="attendance records" />
      </div>
    </div>
  );
}
````

## src/pages/AuditLogs.jsx

**Program name:** AuditLogs
**Description:** Implements the audit logs page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect, useMemo, useState } from 'react';
import { Search, ShieldCheck } from 'lucide-react';
import Alert from '../components/Alert';
import { EmptyTableRow } from '../components/EmptyState';
import Pagination from '../components/Pagination';
import PageCover from '../components/PageCover';
import SortableHeader, { sortRows } from '../components/SortableHeader';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { displayValue } from '../utils/display';

const ACTION_LABELS = {
  'attendance.recorded': 'Attendance recorded',
  'attendance.rescanned': 'Attendance rescanned',
  'qr.generated': 'QR credential issued',
  'qr.revoked': 'QR credential revoked',
  'sms.retry': 'SMS retried',
  'attendance.absences_finalized': 'Daily absences finalized',
  'settings.attendance_cutoff_updated': 'Attendance cutoff updated',
};

function readDetails(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : { message: String(parsed) };
  } catch {
    return { message: value };
  }
}

function formatTarget(log) {
  const targetType = String(log.targetType || '').trim();
  const targetId = String(log.targetId || '').trim();
  const details = readDetails(log.details);

  switch (targetType) {
    case 'qr_code':
      return 'QR credential';
    case 'attendance': {
      const studentId = String(details.studentId || '').trim();
      const suffix = studentId.slice(-6);
      return suffix ? `Attendance record · …${suffix}` : 'Attendance record';
    }
    case 'settings':
      return `${targetId || 'System'} settings`;
    case 'student':
      return 'Student';
    case 'teacher':
      return 'Teacher';
    case 'section':
      return 'Section';
    case 'parentcontacts':
    case 'parent_contact':
      return 'Parent contact';
    default:
      return targetType || '—';
  }
}

function readableDetails(log, students, sections) {
  const details = readDetails(log.details);
  const student = students.find((item) => item.id === details.studentId);
  const studentName = student?.name || student?.studentCode || student?.code || details.studentCode || details.studentId;
  const section = sections.find((item) => item.id === details.sectionId || item.name === details.sectionId);
  const sectionName = section?.name || details.sectionId;
  const status = details.status ? String(details.status).toUpperCase() : '';

  if (log.action === 'attendance.recorded' || log.action === 'attendance.rescanned') {
    const subject = studentName ? `${studentName}${status ? ` marked ${status}` : ''}` : (status ? `Status: ${status}` : 'Attendance updated');
    return [subject, sectionName ? `Section ${sectionName}` : '', details.smsStatus ? `SMS ${details.smsStatus}` : ''].filter(Boolean).join(' · ');
  }
  if (log.action === 'qr.generated') {
    return [`QR issued${studentName ? ` for ${studentName}` : ''}`, sectionName ? `Section ${sectionName}` : ''].filter(Boolean).join(' · ');
  }
  if (log.action === 'qr.revoked') return `QR credential ${log.targetId || ''} revoked`.trim();
  if (log.action === 'sms.retry') return `SMS retry completed with status ${details.status || 'unknown'}`;
  if (log.action === 'settings.attendance_cutoff_updated') return `Attendance cutoff changed to ${details.cutoff || 'a new value'}`;
  if (log.action === 'attendance.absences_finalized') {
    const created = Number(details.created || 0);
    const skipped = Number(details.skipped || 0);
    return `${created} absence record${created === 1 ? '' : 's'} created; ${skipped} existing record${skipped === 1 ? '' : 's'} skipped`;
  }

  const entries = Object.entries(details)
    .filter(([, value]) => value !== null && value !== undefined && typeof value !== 'object')
    .slice(0, 4)
    .map(([key, value]) => `${key.replace(/([A-Z])/g, ' $1').replaceAll('_', ' ')}: ${value}`);
  return entries.join(' · ') || 'No additional details';
}

function actorLabel(log, user, teachers) {
  if (!log.actorUid || log.actorUid === 'system') return 'System';
  if (user?.uid === log.actorUid) return user.displayName || user.email || 'Current user';
  const teacher = teachers.find((item) => item.uid === log.actorUid);
  if (teacher?.name) return teacher.name;
  return `User …${String(log.actorUid).slice(-6)}`;
}

function formatTimestamp(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Manila',
  });
}

export default function AuditLogs() {
  const [search, setSearch] = useState('');
  const [sortColumn, setSortColumn] = useState('createdAt');
  const [sortDirection, setSortDirection] = useState('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const { auditLogs: logs, students, sections, teachers } = useData();
  const { user } = useAuth();
  const pageSize = 10;

  const rows = useMemo(() => logs.map((log) => ({
    ...log,
    actor: actorLabel(log, user, teachers),
    summary: readableDetails(log, students, sections),
    targetLabel: formatTarget(log),
    actionLabel: ACTION_LABELS[log.action] || String(log.action || 'Other action').replaceAll('.', ' '),
  })), [logs, user, teachers, students, sections]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((log) => [
      log.action,
      log.actionLabel,
      log.actor,
      log.actorUid,
      log.targetLabel,
      log.targetType,
      log.targetId,
      log.summary,
    ].some((value) => String(value || '').toLowerCase().includes(query)));
  }, [rows, search]);
  useEffect(() => setCurrentPage(1), [search]);
  const sortedRows = sortRows(filtered, sortColumn, sortDirection, (log, column) => {
    if (column === 'createdAt') return new Date(log.createdAt || 0).getTime();
    if (column === 'target') return log.targetLabel || '';
    if (column === 'action') return log.actionLabel || log.action || '';
    return log[column] || '';
  });
  const pageRows = sortedRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const changeSort = (column) => {
    if (sortColumn === column) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortColumn(column);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  return (
    <div className="animate-fade-in">
      <PageCover eyebrow="Administrator Panel" title="Audit Logs" subtitle="Append-only log of sensitive administrative actions." />

      <Alert type="info" className="mb-4">
        <ShieldCheck size={14} style={{ flexShrink: 0 }} />
        Audit records are written by trusted backend code, are append-only, and cannot be modified or deleted through the UI.
      </Alert>

      <div className="relative mb-4" style={{ maxWidth: '380px' }}>
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)', pointerEvents: 'none' }} />
        <input
          className="field-input pl-9"
          placeholder="Search action, actor, or record…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto mobile-card-table-wrap">
          <table className="data-table audit-table mobile-card-table">
            <thead>
              <tr>
                <th>Log ID</th>
                <SortableHeader label="Actor" column="actor" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Action" column="action" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Target" column="target" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <th>Details</th>
                <SortableHeader label="Timestamp" column="createdAt" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
              </tr>
            </thead>
            <tbody>
              {pageRows.map((log) => (
                <tr key={log.id} className="mobile-card-row">
                  <td className="audit-id" data-label="Log ID" data-mobile-hidden="true">{displayValue(log.id)}</td>
                  <td className="audit-actor" data-label="Actor" title={log.actorUid || ''}>{displayValue(log.actor)}</td>
                  <td data-label="Action"><span className="audit-action">{log.actionLabel}</span></td>
                  <td className="audit-target" data-label="Target" title={log.targetId || ''}>{displayValue(log.targetLabel)}</td>
                  <td className="audit-details" data-label="Details">{displayValue(log.summary)}</td>
                  <td className="audit-time" data-label="Timestamp">{formatTimestamp(log.createdAt)}</td>
                </tr>
              ))}
              {!filtered.length && (
                <EmptyTableRow
                  colSpan={6}
                  icon={ShieldCheck}
                  title={logs.length ? 'No audit entries match your search.' : 'No audit entries yet.'}
                  subtitle={logs.length ? 'Try another action, actor, or record.' : 'Sensitive administrative actions will be logged here.'}
                />
              )}
            </tbody>
          </table>
        </div>
        <Pagination totalItems={sortedRows.length} currentPage={currentPage} pageSize={pageSize} onPageChange={setCurrentPage} itemLabel="audit logs" />
      </div>
    </div>
  );
}
````

## src/pages/Dashboard.jsx

**Program name:** Dashboard
**Description:** Implements the dashboard page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Calendar,
  CheckCircle,
  Clock,
  Info,
  MessageSquare,
  Percent,
  QrCode,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import EmptyState from '../components/EmptyState';
import PageCover from '../components/PageCover';

const PERIODS = ['AM-1', 'AM-2', 'PM-1', 'PM-2'];
const VALID_STATUSES = ['present', 'late', 'absent'];

function getPeriodScan(record, period) {
  if (record.scans?.[period]) return record.scans[period];
  if (period === 'AM-1' && record.status) {
    return { time: record.time || null, status: record.status, smsStatus: record.smsStatus };
  }
  return null;
}

function getArrivalStatus(record) {
  return record.arrivalStatus || record.scans?.['AM-1']?.status || record.status || '';
}

function getDateKey(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(date);
}

function getTimeMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = match[3]?.toUpperCase();
  if (minute > 59 || hour > 23 || (meridiem && hour > 12)) return null;
  if (meridiem === 'AM' && hour === 12) hour = 0;
  if (meridiem === 'PM' && hour < 12) hour += 12;
  return hour * 60 + minute;
}

function formatClock(minutes) {
  if (minutes === null || minutes === undefined) return '—';
  const hour24 = Math.floor(minutes / 60);
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${String(minutes % 60).padStart(2, '0')} ${hour24 < 12 ? 'AM' : 'PM'}`;
}

function formatTimestamp(value) {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-PH', {
    hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Manila',
  }).format(date);
}

function getStatusClass(status) {
  return VALID_STATUSES.includes(status) ? status : 'unknown';
}

function PanelHeading({ icon: Icon, title, subtitle, action }) {
  return (
    <div className="dashboard-panel__heading">
      <div className="dashboard-panel__heading-copy">
        <div className="dashboard-panel__title-row">
          {Icon && <Icon size={17} aria-hidden="true" />}
          <h2>{title}</h2>
        </div>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

function AttendanceLineChart({ data }) {
  const plotLeft = 48;
  const plotRight = 680;
  const plotTop = 16;
  const plotBottom = 194;
  const maximum = Math.max(1, ...data.flatMap((point) => [point.present, point.late, point.absent]));
  const scaleMaximum = Math.max(5, Math.ceil(maximum / 5) * 5);
  const xPosition = (index) => plotLeft + (index * (plotRight - plotLeft)) / Math.max(1, data.length - 1);
  const yPosition = (value) => plotBottom - (value / scaleMaximum) * (plotBottom - plotTop);
  const pointsFor = (key) => data.map((point, index) => `${xPosition(index)},${yPosition(point[key])}`).join(' ');
  const ticks = [scaleMaximum, Math.round(scaleMaximum / 2), 0];

  return (
    <svg className="dashboard-line-chart" viewBox="0 0 700 250" role="img" aria-label="Attendance scans by hour and status">
      {ticks.map((tick) => {
        const y = yPosition(tick);
        return <g key={tick}><line className="dashboard-chart__gridline" x1={plotLeft} y1={y} x2={plotRight} y2={y} /><text className="dashboard-chart__axis-label" x={plotLeft - 10} y={y + 4} textAnchor="end">{tick}</text></g>;
      })}
      <polyline className="dashboard-chart__line dashboard-chart__line--present" points={pointsFor('present')} />
      <polyline className="dashboard-chart__line dashboard-chart__line--late" points={pointsFor('late')} />
      <polyline className="dashboard-chart__line dashboard-chart__line--absent" points={pointsFor('absent')} />
      {data.map((point, index) => (
        <g key={point.hour}>
          <circle className="dashboard-chart__point dashboard-chart__point--present" cx={xPosition(index)} cy={yPosition(point.present)} r="3.5" />
          <circle className="dashboard-chart__point dashboard-chart__point--late" cx={xPosition(index)} cy={yPosition(point.late)} r="3.5" />
          <circle className="dashboard-chart__point dashboard-chart__point--absent" cx={xPosition(index)} cy={yPosition(point.absent)} r="3.5" />
          <text className="dashboard-chart__axis-label" x={xPosition(index)} y="222" textAnchor="middle">{point.label}</text>
        </g>
      ))}
    </svg>
  );
}

function AttendanceDonut({ rate, total }) {
  const radius = 48;
  const circumference = 2 * Math.PI * radius;
  const progress = rate === null ? 0 : circumference * Math.min(rate, 100) / 100;
  return (
    <svg className="dashboard-donut" viewBox="0 0 120 120" role="img" aria-label={rate === null ? 'No attendance rate available' : `Attendance rate ${rate.toFixed(1)} percent`}>
      <circle className="dashboard-donut__track" cx="60" cy="60" r={radius} />
      {total > 0 && <circle className="dashboard-donut__progress" cx="60" cy="60" r={radius} transform="rotate(-90 60 60)" strokeDasharray={`${progress} ${circumference}`} />}
      <text className="dashboard-donut__value" x="60" y="57" textAnchor="middle">{rate === null ? '—' : `${rate.toFixed(1)}%`}</text>
      <text className="dashboard-donut__caption" x="60" y="75" textAnchor="middle">ATTENDANCE</text>
    </svg>
  );
}

function WeeklyBarChart({ days }) {
  const plotTop = 14;
  const plotBottom = 160;
  const plotHeight = plotBottom - plotTop;
  const maximum = Math.max(1, ...days.map((day) => day.total));
  const scaleMaximum = Math.max(5, Math.ceil(maximum / 5) * 5);
  const barWidth = 38;
  const startX = 52;
  const spacing = 88;
  const ticks = [scaleMaximum, Math.round(scaleMaximum / 2), 0];

  return (
    <svg className="dashboard-week-chart" viewBox="0 0 700 220" role="img" aria-label="Seven-day attendance totals by status">
      {ticks.map((tick) => {
        const y = plotBottom - (tick / scaleMaximum) * plotHeight;
        return <g key={tick}><line className="dashboard-chart__gridline" x1="38" y1={y} x2="690" y2={y} /><text className="dashboard-chart__axis-label" x="30" y={y + 4} textAnchor="end">{tick}</text></g>;
      })}
      {days.map((day, index) => {
        const x = startX + index * spacing;
        const presentHeight = (day.present / scaleMaximum) * plotHeight;
        const lateHeight = (day.late / scaleMaximum) * plotHeight;
        const absentHeight = (day.absent / scaleMaximum) * plotHeight;
        return (
          <g key={day.date}>
            <rect className="dashboard-week-chart__bar dashboard-week-chart__bar--present" x={x} y={plotBottom - presentHeight} width={barWidth} height={presentHeight} />
            <rect className="dashboard-week-chart__bar dashboard-week-chart__bar--late" x={x} y={plotBottom - presentHeight - lateHeight} width={barWidth} height={lateHeight} />
            <rect className="dashboard-week-chart__bar dashboard-week-chart__bar--absent" x={x} y={plotBottom - presentHeight - lateHeight - absentHeight} width={barWidth} height={absentHeight} />
            <text className="dashboard-chart__axis-label" x={x + barWidth / 2} y="184" textAnchor="middle">{day.day}</text>
            <text className="dashboard-week-chart__date" x={x + barWidth / 2} y="202" textAnchor="middle">{day.shortDate}</text>
          </g>
        );
      })}
    </svg>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const [range, setRange] = useState('week');
  const { students = [], attendance = [], sections = [], smsLogs = [], auditLogs = [], today, loading } = useData();

  const dashboardData = useMemo(() => {
    const studentById = new Map(students.map((student) => [student.id, student]));
    const sectionById = new Map(sections.map((section) => [section.id, section]));
    const todayAttendance = attendance.filter((record) => getDateKey(record.date) === today);
    const arrivals = todayAttendance
      .map((record) => getArrivalStatus(record))
      .filter((status) => VALID_STATUSES.includes(status));
    const present = arrivals.filter((status) => status === 'present').length;
    const late = arrivals.filter((status) => status === 'late').length;
    const absent = arrivals.filter((status) => status === 'absent').length;
    const arrivalTotal = present + late + absent;
    const attendanceRate = arrivalTotal ? ((present + late) / arrivalTotal) * 100 : null;

    const scansFromRecords = (records) => records.flatMap((record) => PERIODS.flatMap((period) => {
      const scan = getPeriodScan(record, period);
      if (!scan) return [];
      const status = scan.status || (period === 'AM-1' ? getArrivalStatus(record) : '');
      const time = scan.time || (period === 'AM-1' ? record.time : '') || '';
      const student = studentById.get(record.studentId);
      const sectionId = student?.sectionId || record.sectionId || '';
      return [{
        id: `${record.id}-${period}`,
        studentId: record.studentId,
        studentName: student?.name || record.studentId || '—',
        sectionName: student?.section || sectionById.get(sectionId)?.name || sectionId || '—',
        period,
        status,
        time,
        timeMinutes: getTimeMinutes(time),
      }];
    }));
    const todayScans = scansFromRecords(todayAttendance);
    const rangeStart = new Date(`${today}T12:00:00+08:00`);
    if (range === 'week') rangeStart.setUTCDate(rangeStart.getUTCDate() - ((rangeStart.getUTCDay() + 6) % 7));
    if (range === 'month') rangeStart.setUTCDate(1);
    const rangeStartKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(rangeStart);
    const rangeAttendance = attendance.filter((record) => {
      const recordDate = getDateKey(record.date);
      return recordDate >= rangeStartKey && recordDate <= today;
    });
    const rangeScans = range === 'today' ? todayScans : scansFromRecords(rangeAttendance);

    const hourlyScans = Array.from({ length: 13 }, (_, index) => ({
      hour: index + 6,
      label: index + 6 === 12 ? '12 PM' : `${(index + 6) % 12 || 12} ${index + 6 < 12 ? 'AM' : 'PM'}`,
      present: 0,
      late: 0,
      absent: 0,
    }));
    rangeScans.forEach((scan) => {
      if (scan.timeMinutes === null || !VALID_STATUSES.includes(scan.status)) return;
      const hour = Math.floor(scan.timeMinutes / 60);
      if (hour >= 6 && hour <= 18) hourlyScans[hour - 6][scan.status] += 1;
    });

    const timedArrivals = todayScans.filter((scan) => scan.period === 'AM-1' && ['present', 'late'].includes(scan.status) && scan.timeMinutes !== null);
    const averageArrival = timedArrivals.length
      ? Math.round(timedArrivals.reduce((total, scan) => total + scan.timeMinutes, 0) / timedArrivals.length)
      : null;
    const todayHourlyCounts = new Map();
    todayScans.forEach((scan) => {
      if (scan.timeMinutes === null) return;
      const hour = Math.floor(scan.timeMinutes / 60);
      if (hour >= 6 && hour <= 18) todayHourlyCounts.set(hour, (todayHourlyCounts.get(hour) || 0) + 1);
    });
    const peakHour = [...todayHourlyCounts.entries()].reduce((peak, [hour, count]) => (
      count > peak.count ? { hour, count } : peak
    ), { hour: null, count: 0 });

    const todaySms = smsLogs.filter((record) => getDateKey(record.createdAt || record.sentAt || record.date) === today);
    const todayAtNoon = new Date(`${today}T12:00:00+08:00`);
    const weeklyTrend = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(todayAtNoon);
      date.setUTCDate(date.getUTCDate() - (6 - index));
      const dateKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(date);
      const records = attendance.filter((record) => getDateKey(record.date) === dateKey);
      const counts = records.reduce((result, record) => {
        const status = getArrivalStatus(record);
        if (VALID_STATUSES.includes(status)) result[status] += 1;
        return result;
      }, { present: 0, late: 0, absent: 0 });
      return {
        date: dateKey,
        day: new Intl.DateTimeFormat('en-PH', { weekday: 'short', timeZone: 'Asia/Manila' }).format(date),
        shortDate: new Intl.DateTimeFormat('en-PH', { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' }).format(date),
        ...counts,
        total: counts.present + counts.late + counts.absent,
      };
    });

    const recentActivity = [...todayScans]
      .sort((first, second) => (second.timeMinutes ?? -1) - (first.timeMinutes ?? -1))
      .slice(0, 10);
    const latestAudit = [...auditLogs].sort((first, second) => Date.parse(second.createdAt || '') - Date.parse(first.createdAt || ''))[0];
    const notifications = [
      ...todaySms
        .filter((record) => ['failed', 'pending'].includes(String(record.status || '').toLowerCase()))
        .map((record) => {
          const studentName = studentById.get(record.studentId)?.name || record.studentId || 'Student';
          const status = String(record.status).toLowerCase();
          return {
            id: `sms-${record.id}`,
            tone: status === 'failed' ? 'danger' : 'warning',
            title: `SMS ${status} for ${studentName}`,
            time: formatTimestamp(record.createdAt || record.sentAt),
            sortValue: Date.parse(record.createdAt || record.sentAt || '') || 0,
          };
        }),
      ...todayAttendance
        .filter((record) => {
          const student = studentById.get(record.studentId);
          return !(student?.sectionId || student?.section || record.sectionId);
        })
        .map((record) => ({
          id: `section-${record.id}`,
          tone: 'warning',
          title: `Attendance record missing section for ${studentById.get(record.studentId)?.name || record.studentId || 'student'}`,
          time: record.time || 'Today',
          sortValue: getTimeMinutes(record.time) || 0,
        })),
      ...(latestAudit ? [{
        id: `audit-${latestAudit.id}`,
        tone: 'info',
        title: `Audit activity: ${latestAudit.action || 'Administrative event'}`,
        time: formatTimestamp(latestAudit.createdAt),
        sortValue: Date.parse(latestAudit.createdAt || '') || 0,
      }] : []),
    ].sort((first, second) => second.sortValue - first.sortValue).slice(0, 5);

    return {
      todayScans, present, late, absent, arrivalTotal, attendanceRate,
      hourlyScans, averageArrival, peakHour, weeklyTrend, recentActivity, notifications,
    };
  }, [attendance, auditLogs, range, sections, smsLogs, students, today]);

  const hourlyTotal = dashboardData.hourlyScans.reduce((total, point) => total + point.present + point.late + point.absent, 0);
  const weeklyTotal = dashboardData.weeklyTrend.reduce((total, day) => total + day.total, 0);
  const peakWindow = dashboardData.peakHour.hour === null
    ? '—'
    : `${formatClock(dashboardData.peakHour.hour * 60)} – ${formatClock((dashboardData.peakHour.hour + 1) * 60)}`;
  const lateRatio = dashboardData.arrivalTotal ? `${((dashboardData.late / dashboardData.arrivalTotal) * 100).toFixed(1)}%` : '—';
  const attendanceRateLabel = dashboardData.attendanceRate === null ? '—' : `${dashboardData.attendanceRate.toFixed(1)}%`;
  const quickActions = [
    { title: 'Scan QR Code', subtitle: 'Open Scanner', icon: QrCode, path: '/scanner' },
    { title: 'View Reports', subtitle: 'Attendance & Analytics', icon: BarChart3, path: '/reports' },
    { title: 'Manage Students', subtitle: 'Add / Edit / View', icon: Users, path: '/students' },
    { title: 'SMS Logs', subtitle: 'View message history', icon: MessageSquare, path: '/sms-logs' },
  ];

  return (
    <div className="dashboard-page animate-fade-in">
      <PageCover
        eyebrow="Administrator Panel"
        title="Dashboard"
        subtitle="Monitor attendance, manage records, and keep LNHS connected."
      />

      <div className="dashboard-main-grid">
        <section className="dashboard-panel">
          <PanelHeading
            icon={Activity}
            title="Attendance Overview"
            subtitle="Recorded attendance scans by hour and status"
            action={(
              <label className="dashboard-range">
                <Calendar size={13} aria-hidden="true" />
                <select aria-label="Attendance chart range" value={range} onChange={(event) => setRange(event.target.value)}>
                  <option value="today">Today</option>
                  <option value="week">This Week</option>
                  <option value="month">This Month</option>
                </select>
              </label>
            )}
          />
          <div className="dashboard-legend" aria-label="Chart legend">
            <span><i className="dashboard-legend__dot dashboard-legend__dot--present" />Present</span>
            <span><i className="dashboard-legend__dot dashboard-legend__dot--late" />Late</span>
            <span><i className="dashboard-legend__dot dashboard-legend__dot--absent" />Absent</span>
          </div>
          {loading && !hourlyTotal ? <EmptyState icon={Activity} title="Loading attendance data" /> : hourlyTotal ? <AttendanceLineChart data={dashboardData.hourlyScans} /> : <EmptyState icon={Activity} title="No attendance data for this range" />}
        </section>

        <section className="dashboard-panel dashboard-panel--activity">
          <PanelHeading icon={Users} title="Recent Attendance Activity" action={<button className="dashboard-text-link" type="button" onClick={() => navigate('/attendance')}>View All <span aria-hidden="true">→</span></button>} />
          {dashboardData.recentActivity.length ? (
            <div className="dashboard-table-wrap">
              <table className="dashboard-activity-table">
                <thead><tr><th>Student</th><th>Time</th><th className="dashboard-section-column">Section</th><th>Status</th></tr></thead>
                <tbody>{dashboardData.recentActivity.map((record) => (
                  <tr key={record.id}>
                    <td><span className="dashboard-activity-table__name">{record.studentName}</span><span className="dashboard-activity-table__period">{record.period}</span></td>
                    <td className="dashboard-activity-table__time">{record.time || '—'}</td>
                    <td className="dashboard-section-column">{record.sectionName}</td>
                    <td><span className={`dashboard-status dashboard-status--${getStatusClass(record.status)}`}>{record.status || 'Unknown'}</span></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <EmptyState icon={Info} title={loading ? 'Loading attendance records' : 'No attendance scans today'} />}
        </section>

        <section className="dashboard-panel dashboard-panel--rate">
          <PanelHeading icon={Percent} title="Attendance Rate" subtitle="Based on recorded AM-1 arrival statuses" />
          <div className="dashboard-rate-layout">
            <div className="dashboard-rate-summary">
              <AttendanceDonut rate={dashboardData.attendanceRate} total={dashboardData.arrivalTotal} />
              <p>{dashboardData.present + dashboardData.late} <span>/ {dashboardData.arrivalTotal}</span></p>
              <small>present or late / recorded arrivals</small>
            </div>
            <div className="dashboard-rate-details">
              <div className="dashboard-rate-breakdown">
                <div><span><i className="dashboard-legend__dot dashboard-legend__dot--present" />Present</span><strong>{dashboardData.present}</strong></div>
                <div><span><i className="dashboard-legend__dot dashboard-legend__dot--late" />Late</span><strong>{dashboardData.late}</strong></div>
                <div><span><i className="dashboard-legend__dot dashboard-legend__dot--absent" />Absent</span><strong>{dashboardData.absent}</strong></div>
              </div>
              <div className="dashboard-quick-stats">
                <h3>Quick Stats</h3>
                <div><span>Peak scan window</span><strong>{peakWindow}</strong><small>Highest timed scan count</small></div>
                <div><span>Average AM-1 arrival</span><strong>{formatClock(dashboardData.averageArrival)}</strong><small>Present or late scans with a time</small></div>
                <div><span>Late ratio</span><strong>{lateRatio}</strong><small>Late / recorded AM-1 arrivals</small></div>
              </div>
            </div>
          </div>
        </section>

        <section className="dashboard-panel dashboard-panel--notifications">
          <PanelHeading icon={ShieldCheck} title="System Notifications" subtitle="Derived from today's loaded records" action={<button className="dashboard-text-link" type="button" onClick={() => navigate('/sms-logs')}>SMS Logs <span aria-hidden="true">→</span></button>} />
          {dashboardData.notifications.length ? (
            <ul className="dashboard-notifications">{dashboardData.notifications.map((notification) => (
              <li key={notification.id}>
                <span className={`dashboard-notifications__dot dashboard-notifications__dot--${notification.tone}`} />
                <span className="dashboard-notifications__title">{notification.title}</span>
                <time>{notification.time}</time>
              </li>
            ))}</ul>
          ) : <EmptyState icon={CheckCircle} title={loading ? 'Loading system records' : 'No logged alerts'} subtitle="No failed or pending SMS or missing-section attendance records were found today." />}
        </section>

        <section className="dashboard-panel">
          <PanelHeading icon={BarChart3} title="Attendance Trend" subtitle="AM-1 arrival status · last 7 days" />
          <div className="dashboard-legend" aria-label="Chart legend">
            <span><i className="dashboard-legend__dot dashboard-legend__dot--present" />Present</span>
            <span><i className="dashboard-legend__dot dashboard-legend__dot--late" />Late</span>
            <span><i className="dashboard-legend__dot dashboard-legend__dot--absent" />Absent</span>
          </div>
          {loading && !weeklyTotal ? <EmptyState icon={BarChart3} title="Loading weekly attendance" /> : weeklyTotal ? <WeeklyBarChart days={dashboardData.weeklyTrend} /> : <EmptyState icon={BarChart3} title="No attendance data for the last 7 days" />}
        </section>
      </div>

      <section className="dashboard-quick-actions" aria-label="Quick actions">
        {quickActions.map(({ title, subtitle, icon: Icon, path }) => (
          <button className="dashboard-action" type="button" key={path} onClick={() => navigate(path)}>
            <span className="dashboard-action__icon"><Icon size={20} aria-hidden="true" /></span>
            <span className="dashboard-action__copy"><strong>{title}</strong><small>{subtitle}</small></span>
          </button>
        ))}
      </section>
    </div>
  );
}
````

## src/pages/Home.jsx

**Program name:** Home
**Description:** Implements the home page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useNavigate } from 'react-router-dom';
import { Clock3, Info, Keyboard, LogIn, MessageSquare, QrCode, ShieldCheck, Users } from 'lucide-react';
import Button from '../components/Button';
import lnhsLogo from '../imports/LNHS LOGO.png';
import lnhsBanner from '../imports/lnhs-banner.png';
import teamSealBadge from '../imports/Team Seal Badge.png';

const features = [
  { icon: QrCode, title: 'Four Scans Each School Day', description: 'AM-1, AM-2, PM-1, and PM-2.' },
  { icon: Clock3, title: 'Time-Based Classification', description: 'Automatically marks Present, Late, or Absent based on scan time.' },
  { icon: MessageSquare, title: 'Automatic SMS Notifications', description: 'Sends notifications to parents for Present, Late, and Absent status.' },
  { icon: Keyboard, title: 'USB QR Scanner Support', description: 'Works with USB QR scanners using keyboard-wedge (HID) input.' },
  { icon: Users, title: 'Section-Scoped Teacher Access', description: 'Teachers can only view students from their assigned section.' },
  { icon: ShieldCheck, title: 'Secure and Reliable', description: 'Built with secure authentication and data protection for students, teachers, and parents.' },
];

export default function Home() {
  const navigate = useNavigate();

  return (
    <main className="home-page">
      <header className="home-header">
        <div className="home-header__identity">
          <img className="home-header__badge" src={teamSealBadge} alt="LNHS team seal badge" />
          <span className="home-header__divider" aria-hidden="true" />
          <span className="home-header__school">
            <strong>Looc National High School</strong>
            <em>The School of Achievers</em>
          </span>
        </div>
        <div className="home-header__system">
          <span>Attendance Monitoring System</span>
          <span className="home-header__accent" aria-hidden="true" />
        </div>
      </header>

      <section className="home-hero" aria-labelledby="home-title">
        <img className="home-hero__photo" src={lnhsBanner} alt="Looc National High School campus" />
        <div className="home-hero__overlay" aria-hidden="true" />
        <div className="home-hero__content">
          <img className="home-hero__seal" src={lnhsLogo} alt="Looc National High School seal" />
          <p className="home-hero__eyebrow">Looc National High School</p>
          <h1 id="home-title">Attendance Monitoring System</h1>
          <p className="home-hero__description">
            A QR-based attendance monitoring system with automatic parent SMS notifications. Students scan their QR ID at four daily checkpoints while the system records attendance status and notifies parents or guardians.
          </p>
          <div className="home-actions">
            <Button className="home-actions__primary" variant="primary" onClick={() => navigate('/login')}>
              <LogIn size={16} aria-hidden="true" /> Sign In
            </Button>
            <Button className="home-actions__secondary" variant="outline" onClick={() => navigate('/about')}>
              <Info size={16} aria-hidden="true" /> About the System
            </Button>
          </div>
        </div>
      </section>

      <section className="home-features" aria-labelledby="home-features-title">
        <div className="home-features__heading">
          <span aria-hidden="true" />
          <h2 id="home-features-title">System Features</h2>
          <span aria-hidden="true" />
        </div>
        <div className="home-features__grid">
          {features.map(({ icon: Icon, title, description }) => (
            <article className="home-feature" key={title}>
              <Icon className="home-feature__icon" size={24} aria-hidden="true" />
              <div className="home-feature__copy">
                <h3>{title}</h3>
                <p>{description}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <footer className="home-footer">
        <div className="home-footer__identity">
          <span className="home-footer__accent" aria-hidden="true" />
          <span>Looc National High School</span>
          <span className="home-footer__divider" aria-hidden="true" />
          <span>Attendance Monitoring System</span>
        </div>
        <span className="home-footer__version">v2.0 · © {new Date().getFullYear()} LNHS</span>
      </footer>
    </main>
  );
}
````

## src/pages/Login.jsx

**Program name:** Login
**Description:** Implements the login page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  BarChart3,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  Mail,
  MessageSquare,
  QrCode,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import Button from '../components/Button';
import Alert from '../components/Alert';
import FormField from '../components/FormField';
import Loader from '../components/Loader';
import lnhsLogo from '../imports/LNHS LOGO.png';
import lnhsBanner from '../imports/lnhs-banner.png';

function validateEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

function validatePassword(value) {
  return value.length >= 6;
}

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [btnState, setBtnState] = useState('idle');
  const [error, setError] = useState('');
  const [touched, setTouched] = useState({ email: false, password: false });
  const [submitted, setSubmitted] = useState(false);
  const submitTimers = useRef([]);

  useEffect(() => () => {
    submitTimers.current.forEach((timer) => window.clearTimeout(timer));
  }, []);

  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from?.pathname || '/dashboard';

  const emailInvalid = (touched.email || submitted) && !validateEmail(email);
  const passwordInvalid = (touched.password || submitted) && !validatePassword(password);
  const emailError = emailInvalid ? 'Enter a valid school email address.' : '';
  const passwordError = passwordInvalid ? 'Password must be at least 6 characters.' : '';

  const completeSignIn = async () => {
    setLoading(true);
    const result = await login(email.trim().toLowerCase(), password);
    setLoading(false);
    setBtnState('idle');

    if (!result.ok) {
      setError(result.message);
      setPassword('');
      return;
    }

    navigate(from, { replace: true });
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    setSubmitted(true);
    setError('');

    if (loading || btnState !== 'idle' || !validateEmail(email) || !validatePassword(password)) return;

    setBtnState('circle');
    const qrTimer = window.setTimeout(() => setBtnState('qr'), 800);
    const signInTimer = window.setTimeout(() => {
      submitTimers.current = [];
      completeSignIn();
    }, 2000);
    submitTimers.current = [qrTimer, signInTimer];
  };

  const isSubmitting = loading || btnState !== 'idle';

  return (
    <div className="login-shell">
      {loading && <Loader />}
      <img className="login-shell__banner" src={lnhsBanner} alt="" aria-hidden="true" />
      <div className="login-shell__overlay" aria-hidden="true" />
      <main className="login-content">
        <section className="login-left" aria-label="Looc National High School">
          <div className="login-left__seal-row">
            <img className="login-left__seal" src={lnhsLogo} alt="Looc National High School seal" />
            <span className="login-left__accent" aria-hidden="true" />
            <div className="login-left__wordmark">
              <h1>
                <span>LOOC NATIONAL</span>
                <span>HIGH SCHOOL</span>
              </h1>
              <p className="login-left__motto">The School of Achievers</p>
            </div>
          </div>

          <div className="login-left__divider" aria-hidden="true" />

          <div className="login-left__description">
            <span className="login-left__system-icon" aria-hidden="true">
              <QrCode size={24} />
            </span>
            <div>
              <h2>Attendance Monitoring System</h2>
              <p>
                A modern and secure system for real-time attendance tracking with SMS
                notifications using QR Code technology.
              </p>
            </div>
          </div>

          <div className="login-left__features" aria-label="System features">
            <div className="login-left__feature">
              <span><QrCode size={22} /></span>
              <p>QR Code<br />Scanning</p>
            </div>
            <div className="login-left__feature">
              <span><MessageSquare size={22} /></span>
              <p>Auto SMS<br />Notifications</p>
            </div>
            <div className="login-left__feature">
              <span><ShieldCheck size={22} /></span>
              <p>Secure &amp;<br />Reliable</p>
            </div>
            <div className="login-left__feature">
              <span><BarChart3 size={22} /></span>
              <p>Real-time<br />Reports</p>
            </div>
          </div>

          <footer className="login-left__footer">
            <p>Looc National High School</p>
            <span>The School of Achievers</span>
          </footer>
        </section>

        <div className="login-right">
          <div className="login-system-badge">
            <div className="login-system-badge__name">LNHS ATTENDSYNC</div>
            <div className="login-system-badge__desc">with SMS Notification Using QR Code</div>
          </div>
          <section className="login-card login-card--reference" aria-label="LNHS AttendSync sign in">
            {error && (
              <Alert type="error" onClose={() => setError('')} className="mb-4">
                {error}
              </Alert>
            )}

            <form onSubmit={handleSubmit} noValidate className="login-form login-card__form">
              <FormField label="SCHOOL EMAIL ADDRESS" required id="email" error={emailError}>
                <div className="login-field">
                  <Mail className="login-field__icon" size={16} aria-hidden="true" />
                  <input
                    id="email"
                    type="email"
                    className={`field-input ${emailError ? 'error' : ''}`}
                    placeholder="you@lnhs.edu.ph"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    onBlur={() => setTouched((current) => ({ ...current, email: true }))}
                    autoComplete="username"
                    autoFocus
                    aria-invalid={!!emailError}
                    disabled={isSubmitting}
                  />
                </div>
              </FormField>

              <FormField label="PASSWORD" required id="password" error={passwordError}>
                <div className="login-form__pw login-field">
                  <Lock className="login-field__icon" size={16} aria-hidden="true" />
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    className={`field-input ${passwordError ? 'error' : ''}`}
                    placeholder="Enter your password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    onBlur={() => setTouched((current) => ({ ...current, password: true }))}
                    autoComplete="current-password"
                    aria-invalid={!!passwordError}
                    disabled={isSubmitting}
                  />
                  <button
                    type="button"
                    className="login-form__reveal"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </FormField>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                solid
                loading={loading}
                disabled={isSubmitting}
                aria-label={btnState === 'idle' ? 'Sign In' : 'Signing in'}
                className={`login-form__submit${btnState === 'idle' ? '' : ` btn-morphing btn-${btnState === 'circle' ? 'hollow-circle' : 'qr-code'}`}`}
              >
                {btnState === 'idle' ? (
                  <><LogIn size={16} aria-hidden="true" />Sign In</>
                ) : btnState === 'qr' ? (
                  <QrCode className="login-form__qr-icon" size={22} aria-hidden="true" />
                ) : null}
              </Button>

              <p className="login-form__help">
                For account concerns, contact the school administrator.
              </p>
            </form>

            <div className="login-card__authorized">
              <span>Authorized Users Only</span>
            </div>
            <p className="login-card__footer">
              Looc National High School | Attendance Monitoring System
            </p>
          </section>
        </div>
      </main>

      <div className="login-footer">v2.0 · © {new Date().getFullYear()} LNHS</div>
    </div>
  );
}
````

## src/pages/Parents.jsx

**Program name:** Parents
**Description:** Implements the parents page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2, Users } from 'lucide-react';
import Button from '../components/Button';
import Alert from '../components/Alert';
import { EmptyTableRow } from '../components/EmptyState';
import FormField from '../components/FormField';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';
import PageCover from '../components/PageCover';
import SortableHeader, { sortRows } from '../components/SortableHeader';
import { useData } from '../context/DataContext';
import { displayValue } from '../utils/display';
import { normalizePhilippinePhone } from '../utils/phone';

function ParentModal({ onClose, onSave, existing, students }) {
  const [form, setForm] = useState(existing ? { ...existing, parentPhone: normalizePhilippinePhone(existing.parentPhone) } : { studentId: '', parentName: '', parentPhone: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  async function submit() {
    const parentPhone = normalizePhilippinePhone(form.parentPhone);
    if (!form.studentId || !form.parentName.trim() || !/^\+63\d{10}$/.test(parentPhone)) {
      setError('Select a student, enter a parent name, and use +63XXXXXXXXXX format.');
      return;
    }
    setSaving(true);
    await onSave({ ...form, parentPhone });
    setSaving(false);
    onClose();
  }

  return <Modal title={existing ? 'Edit Parent Contact' : 'Register Parent Contact'} onClose={onClose} maxWidth="480px" portal footer={<>
    <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
    <Button variant="primary" size="sm" loading={saving} onClick={submit}>{existing ? 'Save Changes' : 'Register Parent'}</Button>
  </>}>
    <div className="space-y-4">
      {error && <Alert type="error">{error}</Alert>}
      <FormField label="Student" required id="parent-student">
        <select id="parent-student" className="field-input" value={form.studentId} onChange={(event) => set('studentId', event.target.value)} disabled={!!existing}>
          <option value="">Select student…</option>
          {students.map((student) => <option key={student.id} value={student.id}>{student.name || '—'} ({student.id})</option>)}
        </select>
      </FormField>
      <FormField label="Parent / Guardian Name" required id="parent-name">
        <input id="parent-name" className="field-input" value={form.parentName} onChange={(event) => set('parentName', event.target.value)} placeholder="Maria Santos" />
      </FormField>
      <FormField label="Mobile Number" required id="parent-phone" hint="Philippine format: +63XXXXXXXXXX">
        <input id="parent-phone" className="field-input" value={form.parentPhone} onChange={(event) => set('parentPhone', event.target.value)} onBlur={() => set('parentPhone', normalizePhilippinePhone(form.parentPhone))} placeholder="09XXXXXXXXX or +639XXXXXXXXX" />
      </FormField>
    </div>
  </Modal>;
}

export default function Parents() {
  const { parentContacts, students, saveParentContact, deleteParentContact } = useData();
  const [search, setSearch] = useState('');
  const [sortColumn, setSortColumn] = useState('student');
  const [sortDirection, setSortDirection] = useState('asc');
  const [currentPage, setCurrentPage] = useState(1);
  const [editing, setEditing] = useState(null);
  const [success, setSuccess] = useState('');
  const pageSize = 10;
  const rows = useMemo(() => parentContacts.map((contact) => ({
    ...contact,
    student: students.find((item) => item.id === contact.studentId),
  })).filter((contact) => {
    const query = search.toLowerCase();
    return !query || contact.parentName?.toLowerCase().includes(query) || contact.student?.name?.toLowerCase().includes(query) || contact.studentId?.toLowerCase().includes(query);
  }), [parentContacts, students, search]);
  useEffect(() => setCurrentPage(1), [search]);
  const sortedRows = sortRows(rows, sortColumn, sortDirection, (contact, column) => {
    if (column === 'student') return contact.student?.name || contact.studentId || '';
    if (column === 'parent') return contact.parentName || '';
    if (column === 'mobile') return contact.parentPhone || '';
    return contact[column] || '';
  });
  const pageRows = sortedRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const changeSort = (column) => {
    if (sortColumn === column) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortColumn(column);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  async function save(contact) {
    await saveParentContact(contact);
    setSuccess(`${editing?.id ? 'Parent contact updated.' : 'Parent contact saved.'} Attendance notifications will use this contact.`);
    setTimeout(() => setSuccess(''), 4000);
  }

  async function remove(contact) {
    if (!window.confirm(`Remove ${contact.parentName || 'this parent contact'}?`)) return;
    await deleteParentContact(contact.id);
    setSuccess('Parent contact removed.');
    setTimeout(() => setSuccess(''), 4000);
  }

  return <div className="animate-fade-in">
    {editing && <ParentModal key={editing.id || 'new-parent'} onClose={() => setEditing(null)} onSave={save} existing={editing.id ? editing : null} students={students} />}
    <PageCover
      eyebrow="Administrator Panel"
      title="Parents"
      subtitle="Register the contact used for attendance SMS notifications."
      actions={<Button variant="primary" size="sm" onClick={() => setEditing({ studentId: '', parentName: '', parentPhone: '' })}><Plus size={13} /> Register Parent</Button>}
    />
    {success && <Alert type="success" className="mb-4" onClose={() => setSuccess('')}>{success}</Alert>}
    <div className="parent-search relative mb-4" style={{ maxWidth: '340px' }}>
      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)', pointerEvents: 'none' }} />
      <input className="field-input" placeholder="Search parent or student…" value={search} onChange={(event) => setSearch(event.target.value)} />
    </div>
    <div className="card overflow-hidden"><div className="overflow-x-auto"><table className="data-table w-full parents-table">
      <thead><tr>
        <SortableHeader label="Student" column="student" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
        <SortableHeader label="Parent / Guardian" column="parent" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
        <SortableHeader label="Mobile Number" column="mobile" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
        <th>Notifications</th><th>Actions</th>
      </tr></thead>
      <tbody>{pageRows.map((contact) => <tr key={contact.id}>
        <td><div style={{ fontWeight: 600 }}>{displayValue(contact.student?.name)}</div><div style={{ fontFamily: 'JetBrains Mono', fontSize: '.72rem', color: 'var(--text-muted)' }}>{displayValue(contact.studentId)}</div></td>
        <td>{displayValue(contact.parentName)}</td><td style={{ fontFamily: 'JetBrains Mono', color: 'var(--text-sub)' }}>{displayValue(contact.parentPhone)}</td>
        <td><span className="pill-status pill-status--enabled">Enabled</span></td>
        <td><div className="row-actions"><Button variant="outline" className="table-action--edit" size="sm" onClick={() => setEditing(contact)} title="Edit parent contact" aria-label="Edit parent contact"><Pencil size={12} /> Edit</Button><Button variant="outline" className="table-action--remove" size="sm" onClick={() => remove(contact)} title="Remove parent contact" aria-label="Remove parent contact"><Trash2 size={12} /> Remove</Button></div></td>
      </tr>)}{!rows.length && <EmptyTableRow colSpan={5} icon={Users} title={parentContacts.length ? 'No parent contacts match your search.' : 'No parent contacts yet.'} subtitle={parentContacts.length ? 'Try another parent or student name.' : 'Register parent contacts to enable SMS notifications.'} />}</tbody>
    </table></div><Pagination totalItems={sortedRows.length} currentPage={currentPage} pageSize={pageSize} onPageChange={setCurrentPage} itemLabel="parent contacts" /></div>
  </div>;
}
````

## src/pages/Reports.jsx

**Program name:** Reports
**Description:** Implements the reports page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useMemo, useState } from 'react';
import { Download, FileText, Printer } from 'lucide-react';
import Button from '../components/Button';
import Alert from '../components/Alert';
import EmptyState, { EmptyTableRow } from '../components/EmptyState';
import PageCover from '../components/PageCover';
import { useData } from '../context/DataContext';
import { downloadCsv } from '../utils/csvExport';

const PERIODS = ['AM-1', 'AM-2', 'PM-1', 'PM-2'];

function arrivalStatus(record) {
  if ('arrivalStatus' in record) return record.arrivalStatus;
  if (record.scans) return record.scans['AM-1']?.status || '';
  return record.status;
}

function getPeriodScan(record, period) {
  if (record.scans) return record.scans[period] || null;
  if (period === 'AM-1' && record.status) return { time: record.time || '', status: record.status };
  return null;
}

function getSf2Mark(status) {
  return ({ present: 'P', late: 'L', absent: 'A', excused: 'E', 'pending-sync': 'Q' })[String(status || '').toLowerCase()] || '';
}

export default function Reports() {
  const now = new Date();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(now);
  const monthStart = `${today.slice(0, 8)}01`;
  const [dateFrom, setDateFrom] = useState(monthStart);
  const [dateTo, setDateTo]     = useState(today);
  const [datePreset, setDatePreset] = useState('month');
  const [tab, setTab]           = useState('summary');
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [exportScope, setExportScope] = useState('full');
  const [monthlyMonth, setMonthlyMonth] = useState(today.slice(0, 7));
  const [monthlySectionId, setMonthlySectionId] = useState('');
  const [monthlySchoolName, setMonthlySchoolName] = useState('Looc National High School');
  const [monthlySchoolId, setMonthlySchoolId] = useState('');
  const [monthlyDistrict, setMonthlyDistrict] = useState('Looc');
  const [monthlyDivision, setMonthlyDivision] = useState('Romblon');
  const [monthlyRegion, setMonthlyRegion] = useState('MIMAROPA');
  const [monthlyGenerated, setMonthlyGenerated] = useState(false);
  const [generated, setGenerated] = useState(false);
  const [notice, setNotice] = useState('');
  const { students, attendance, sections, smsLogs, offlineAttendance } = useData();
  const attendanceWithQueued = useMemo(() => {
    const queued = offlineAttendance.map((event) => ({
      id: `offline-${event.eventId}`,
      studentId: event.studentId,
      studentCode: students.find((student) => student.id === event.studentId)?.studentCode || '',
      sectionId: students.find((student) => student.id === event.studentId)?.sectionId || students.find((student) => student.id === event.studentId)?.section || '',
      date: event.date,
      time: event.time,
      period: event.period,
      status: 'pending-sync',
      smsStatus: 'pending',
      pendingSync: true,
      scans: { [event.period]: { time: event.time, status: 'pending-sync' } },
    }));
    return [...attendance, ...queued];
  }, [attendance, offlineAttendance, students]);

  const [year, month, day] = today.split('-').map(Number);
  const todayDate = new Date(Date.UTC(year, month - 1, day));
  const mondayOffset = (todayDate.getUTCDay() + 6) % 7;
  const mondayDate = new Date(todayDate);
  mondayDate.setUTCDate(mondayDate.getUTCDate() - mondayOffset);
  const weekStart = mondayDate.toISOString().slice(0, 10);

  function applyDatePreset(preset) {
    const rangeStart = preset === 'day' ? today : preset === 'week' ? weekStart : monthStart;
    setDateFrom(rangeStart);
    setDateTo(today);
    setDatePreset(preset);
  }

  const activeStudents = students.filter((student) => student.active !== false);
  const roster = activeStudents.length ? activeStudents : students;
  const filteredAttendance = useMemo(
    () => attendanceWithQueued.filter((record) => record.date >= dateFrom && record.date <= dateTo),
    [attendanceWithQueued, dateFrom, dateTo],
  );
  const totals = {
    enrolled: roster.length,
    present: filteredAttendance.filter((record) => arrivalStatus(record) === 'present').length,
    late: filteredAttendance.filter((record) => arrivalStatus(record) === 'late').length,
  };
  totals.absent = filteredAttendance.filter((record) => arrivalStatus(record) === 'absent').length;
  const overallRate = totals.enrolled
    ? (Math.min(totals.present + totals.late, totals.enrolled) / totals.enrolled * 100).toFixed(1)
    : '0.0';

  const sectionReport = useMemo(() => sections.map((section) => {
    const members = roster.filter((student) => (student.sectionId || student.section) === section.id || (student.sectionId || student.section) === section.name);
    const memberIds = new Set(members.map((student) => student.id));
    const records = filteredAttendance.filter((record) => record.sectionId === section.id || memberIds.has(record.studentId));
    const present = records.filter((record) => arrivalStatus(record) === 'present').length;
    const late = records.filter((record) => arrivalStatus(record) === 'late').length;
    const enrolled = members.length;
    const absent = records.filter((record) => arrivalStatus(record) === 'absent').length;
    const rate = enrolled ? Math.round((Math.min(present + late, enrolled) / enrolled) * 1000) / 10 : 0;
    return { section: section.name, adviser: section.adviser || section.teacherName || section.teacher || '—', enrolled, present, late, absent, rate };
  }), [sections, roster, filteredAttendance]);

  const sortedStudents = useMemo(() => [...students].sort((first, second) => {
    const firstName = String(first.name || first.studentCode || first.code || first.id || '');
    const secondName = String(second.name || second.studentCode || second.code || second.id || '');
    return firstName.localeCompare(secondName);
  }), [students]);
  const monthlySection = sections.find((section) => section.id === monthlySectionId) || sections[0] || null;
  const monthlyStudents = useMemo(() => {
    if (!monthlySection) return [];
    return roster
      .filter((student) => {
        const studentSection = student.sectionId || student.section;
        return studentSection === monthlySection.id || studentSection === monthlySection.name;
      })
      .sort((first, second) => String(first.name || first.studentCode || first.id || '').localeCompare(String(second.name || second.studentCode || second.id || '')));
  }, [roster, monthlySection]);
  const monthlyParts = monthlyMonth.split('-').map(Number);
  const monthlyYear = monthlyParts[0] || year;
  const monthlyMonthNumber = monthlyParts[1] || month;
  const monthlyDayCount = new Date(Date.UTC(monthlyYear, monthlyMonthNumber, 0)).getUTCDate();
  const monthlyDateKeys = useMemo(() => Array.from({ length: monthlyDayCount }, (_, index) => `${monthlyMonth}-${String(index + 1).padStart(2, '0')}`), [monthlyMonth, monthlyDayCount]);
  const monthlyDayStatuses = useMemo(() => {
    const studentIds = new Set(monthlyStudents.map((student) => student.id));
    const statuses = new Map();
    attendanceWithQueued.forEach((record) => {
      const date = String(record.date || '').slice(0, 10);
      if (!date.startsWith(`${monthlyMonth}-`) || !studentIds.has(record.studentId)) return;
      statuses.set(`${record.studentId}:${date}`, record.pendingSync ? 'pending-sync' : arrivalStatus(record));
    });
    return statuses;
  }, [attendanceWithQueued, monthlyMonth, monthlyStudents]);
  const monthlyRows = useMemo(() => monthlyStudents.map((student, index) => {
    const marks = monthlyDateKeys.map((date) => getSf2Mark(monthlyDayStatuses.get(`${student.id}:${date}`)));
    return {
      student,
      number: index + 1,
      marks,
      absent: marks.filter((mark) => mark === 'A').length,
      present: marks.filter((mark) => mark === 'P' || mark === 'L').length,
      late: marks.filter((mark) => mark === 'L').length,
      excused: marks.filter((mark) => mark === 'E').length,
      pending: marks.filter((mark) => mark === 'Q').length,
    };
  }), [monthlyStudents, monthlyDateKeys, monthlyDayStatuses]);
  const monthlyTotals = monthlyRows.reduce((totals, row) => ({
    absent: totals.absent + row.absent,
    present: totals.present + row.present,
    late: totals.late + row.late,
    excused: totals.excused + row.excused,
    pending: totals.pending + row.pending,
  }), { absent: 0, present: 0, late: 0, excused: 0, pending: 0 });
  const monthlySchoolYearStart = monthlyMonthNumber >= 6 ? monthlyYear : monthlyYear - 1;
  const monthlySchoolYear = `${monthlySchoolYearStart}-${monthlySchoolYearStart + 1}`;
  const selectedStudent = students.find((student) => student.id === selectedStudentId);
  const selectedStudentName = selectedStudent?.name || '—';
  const selectedStudentSection = selectedStudent?.sectionName || selectedStudent?.section || selectedStudent?.sectionId || 'Unassigned';
  const studentAttendance = useMemo(() => filteredAttendance
    .filter((record) => record.studentId === selectedStudentId)
    .sort((first, second) => String(second.date || '').localeCompare(String(first.date || ''))),
  [filteredAttendance, selectedStudentId]);
  const studentCounts = useMemo(() => {
    const counts = { present: 0, late: 0, absent: 0, excused: 0 };
    studentAttendance.forEach((record) => {
      const status = arrivalStatus(record);
      if (status in counts) counts[status] += 1;
    });
    return counts;
  }, [studentAttendance]);
  const eligibleStudentDays = studentCounts.present + studentCounts.late + studentCounts.absent;
  const studentAttendanceRate = eligibleStudentDays
    ? ((studentCounts.present + studentCounts.late) / eligibleStudentDays * 100).toFixed(1)
    : null;
  const studentReportContent = !selectedStudentId
    ? <div className="card"><EmptyState icon={FileText} title="Select a student to view attendance." subtitle="Choose a student to see attendance by period." /></div>
    : !studentAttendance.length
      ? <div className="card"><EmptyState icon={FileText} title="No attendance records for this student in the selected range." subtitle="Try a different date range." /></div>
      : (
        <section className="card report-block">
          <div className="card-header">
            <span className="card-title">{selectedStudentName} · {selectedStudentSection}</span>
            <span className="report-rate__value">{studentAttendanceRate === null ? '—' : `${studentAttendanceRate}%`}</span>
          </div>
          <p className="field-hint">
            Present: {studentCounts.present} · Late: {studentCounts.late} · Absent: {studentCounts.absent} · Excused: {studentCounts.excused} · Rate: {studentAttendanceRate === null ? '—' : `${studentAttendanceRate}%`}
          </p>
          <div className="overflow-x-auto">
            <table className="data-table w-full">
              <thead>
                <tr><th>Date</th>{PERIODS.map((period) => <th key={period}>{period}</th>)}</tr>
              </thead>
              <tbody>
                {studentAttendance.map((record) => (
                  <tr key={record.id || `${record.studentId}-${record.date}`}>
                    <td className="mono">{record.date || '—'}</td>
                    {PERIODS.map((period) => {
                      const scan = getPeriodScan(record, period);
                      const status = String(scan?.status || '').toLowerCase();
                      return (
                        <td key={period}>
                          {scan ? (
                            <div className="grid gap-1 justify-items-start">
                              <span className="mono">{scan.time || '—'}</span>
                              <span className={`badge badge-${status}`}>{scan.status}</span>
                            </div>
                          ) : <span className="text-muted">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      );
  const exportRows = exportScope === 'selected-student' && selectedStudentId ? studentAttendance : filteredAttendance;

  async function downloadReport(format, title) {
    if (format === 'PDF') {
      window.print();
      setNotice('Use the browser print dialog to save this report as PDF.');
      return;
    }
    const attendanceRows = [['Student ID', 'Student Name', 'Date', 'Section', ...PERIODS.flatMap((period) => [`${period} Time`, `${period} Status`]), 'SMS'], ...exportRows.map((record) => {
      const student = students.find((item) => item.id === record.studentId);
      return [student?.studentCode || student?.code || record.studentCode || record.studentId, student?.name || '', record.date, student?.sectionName || student?.section || record.sectionId, ...PERIODS.flatMap((period) => { const scan = getPeriodScan(record, period); return [scan?.time || '', scan?.status || '']; }), record.smsStatus || ''];
    })];
    const smsRows = [['Recipient', 'Message', 'Status', 'Sent At'], ...smsLogs.map((record) => [record.recipient || record.phone, record.message, record.status, record.createdAt || record.sentAt])];
    const rows = title === 'SMS Logs CSV' ? smsRows : attendanceRows;
    const filename = `${title === 'SMS Logs CSV' ? 'sms-logs' : 'attendance'}-${dateFrom}-to-${dateTo}.csv`;
    downloadCsv(rows, filename);
    setNotice(`${title} downloaded successfully.`);
  }

  function generateMonthlyReport() {
    if (!monthlySection) {
      setNotice('Create or select a section before generating the monthly report.');
      return;
    }
    setMonthlyGenerated(true);
    setNotice(`Monthly register generated for ${monthlySection.name}.`);
  }

  function getMonthlyCsvRows() {
    const weekdayRow = monthlyDateKeys.map((date) => {
      const [dateYear, dateMonth, dateDay] = date.split('-').map(Number);
      return new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(dateYear, dateMonth - 1, dateDay)));
    });
    return [
      ['School', monthlySchoolName, 'School ID', monthlySchoolId],
      ['District', monthlyDistrict, 'Division', monthlyDivision, 'Region', monthlyRegion],
      ['School Year', monthlySchoolYear, 'Month', monthlyMonth, 'Grade', monthlySection?.grade || '', 'Section', monthlySection?.name || ''],
      ['Strand', monthlySection?.strand || '', 'Adviser', monthlySection?.adviser || monthlySection?.teacherName || monthlySection?.teacher || ''],
      [],
      ['No.', 'Learner ID', 'Learner Name', ...monthlyDateKeys.map((date) => Number(date.slice(-2))), 'Absent', 'Present', 'Late', 'Excused', 'Pending Sync'],
      ['', '', '', ...weekdayRow, '', '', '', '', ''],
      ...monthlyRows.map((row) => [row.number, row.student.studentCode || row.student.code || row.student.id, row.student.name || '', ...row.marks, row.absent, row.present, row.late, row.excused, row.pending]),
      ['', '', 'Class Total', ...Array(monthlyDateKeys.length).fill(''), monthlyTotals.absent, monthlyTotals.present, monthlyTotals.late, monthlyTotals.excused, monthlyTotals.pending],
    ];
  }

  function exportMonthlyCsv() {
    const sectionSlug = String(monthlySection?.name || 'section').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    downloadCsv(getMonthlyCsvRows(), `sf2-${sectionSlug}-${monthlyMonth}.csv`);
    setNotice('Monthly class attendance CSV downloaded successfully.');
  }

  function printMonthlyReport() {
    document.body.classList.add('print-sf2');
    window.addEventListener('afterprint', () => document.body.classList.remove('print-sf2'), { once: true });
    window.print();
  }

  const TABS = [['summary','Summary'],['section','By Section'],['student','By Student'],['export','Export']];

  return (
    <div className="animate-fade-in">
      <PageCover eyebrow="Administrator Panel" title="Reports" subtitle="Attendance summary, section breakdown, and data exports." />

      {notice && <Alert type="success" onClose={() => setNotice('')} dismissAfter={4000} className="mb-4">{notice}</Alert>}

      {/* Date range */}
      <div className="card p-4 mb-4 flex flex-wrap items-center gap-3">
        <span style={{ fontFamily:'Work Sans', fontWeight:600, fontSize:'.82rem', color:'var(--text-primary)' }}>Date Range</span>
        <div className="flex items-center gap-1" role="group" aria-label="Date range presets">
          {[
            ['day', 'Day'],
            ['week', 'Week'],
            ['month', 'Month'],
          ].map(([preset, label]) => (
            <button
              key={preset}
              type="button"
              aria-pressed={datePreset === preset}
              className={`reports-tab ${datePreset === preset ? 'is-active' : ''}`}
              onClick={() => applyDatePreset(preset)}
            >
              {label}
            </button>
          ))}
          {datePreset === 'custom' && <span className="field-hint ml-2">Custom</span>}
        </div>
        <div className="flex items-center gap-2">
          <label className="field-label mb-0">From</label>
          <input type="date" className="field-input" value={dateFrom} onChange={(e)=>{setDateFrom(e.target.value);setDatePreset('custom');}} style={{ width:'auto' }} />
        </div>
        <div className="flex items-center gap-2">
          <label className="field-label mb-0">To</label>
          <input type="date" className="field-input" value={dateTo} onChange={(e)=>{setDateTo(e.target.value);setDatePreset('custom');}} style={{ width:'auto' }} />
        </div>
        <Button variant="primary" size="sm" onClick={() => { setGenerated(true); setNotice('Report generated successfully.'); }}>Generate Report</Button>
        {generated && <span className="badge badge-navy">Generated from live records</span>}
      </div>

      {/* Tabs */}
      <div className="reports-tabs" role="tablist" aria-label="Report views">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`reports-tab ${tab === id ? 'is-active' : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'summary' && (
        <div className="report-summary-layout">
          <section className="card report-block">
            <div className="card-header">
              <span className="card-title">Report Summary</span>
            </div>
            <div className="overflow-x-auto">
              <table className="report-summary__table">
                <thead>
                  <tr><th>Metric</th><th className="num">Count</th><th className="num">Percentage</th></tr>
                </thead>
                <tbody>
                  <tr><td>Enrolled students</td><td className="num">{totals.enrolled}</td><td className="num">—</td></tr>
                  <tr><td>Present</td><td className="num">{totals.present}</td><td className="num">{totals.enrolled ? `${(Math.min(totals.present, totals.enrolled) / totals.enrolled * 100).toFixed(1)}%` : '—'}</td></tr>
                  <tr><td>Late</td><td className="num">{totals.late}</td><td className="num">{totals.enrolled ? `${(Math.min(totals.late, totals.enrolled) / totals.enrolled * 100).toFixed(1)}%` : '—'}</td></tr>
                  <tr><td>Absent</td><td className="num">{totals.absent}</td><td className="num">{totals.enrolled ? `${(totals.absent / totals.enrolled * 100).toFixed(1)}%` : '—'}</td></tr>
                  <tr className="report-summary__total"><td>Overall attendance</td><td className="num">{Math.min(totals.present + totals.late, totals.enrolled)}</td><td className="num">{overallRate}%</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <section className="card report-block">
            <div className="card-header">
              <span className="card-title">School-wide Attendance Rate</span>
              <span className="report-rate__value">{overallRate}%</span>
            </div>
            <div className="report-rate">
              <div className="report-rate__track">
                <div className="report-rate__fill" style={{ width: `${Math.min(Number(overallRate), 100)}%` }} />
              </div>
              <div className="report-rate__scale"><span>0%</span><span>50%</span><span>100%</span></div>
            </div>
          </section>
        </div>
      )}

      {tab==='section' && (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="data-table w-full report-section-table">
              <thead>
                <tr>
                  <th>Section</th><th>Adviser</th>
                  <th style={{textAlign:'center'}}>Enrolled</th>
                  <th style={{textAlign:'center'}}>Present</th>
                  <th style={{textAlign:'center'}}>Late</th>
                  <th style={{textAlign:'center'}}>Absent</th>
                  <th>Attendance Rate</th>
                </tr>
              </thead>
              <tbody>
                {sectionReport.map(r => (
                    <tr key={r.section}>
                      <td style={{ fontWeight:600, fontSize:'.875rem' }}>{r.section}</td>
                      <td style={{ fontSize:'.85rem', color:'var(--text-sub)' }}>{r.adviser}</td>
                      <td style={{ textAlign:'center', fontFamily:'JetBrains Mono', fontSize:'.85rem' }}>{r.enrolled}</td>
                      <td style={{ textAlign:'center', fontFamily:'JetBrains Mono', fontSize:'.85rem', color:'var(--green-600)', fontWeight:500 }}>{r.present}</td>
                      <td style={{ textAlign:'center', fontFamily:'JetBrains Mono', fontSize:'.85rem', color:'#d97706', fontWeight:500 }}>{r.late}</td>
                      <td style={{ textAlign:'center', fontFamily:'JetBrains Mono', fontSize:'.85rem', color:'#dc2626', fontWeight:500 }}>{r.absent}</td>
                      <td className="num mono">{r.rate.toFixed(1)}%</td>
                    </tr>
                  ))}
                {!sectionReport.length && (
                  <EmptyTableRow
                    colSpan={7}
                    icon={FileText}
                    title="No section data for this range."
                    subtitle="Adjust the date range or add section records."
                  />
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab==='student' && (
        <div className="grid gap-4">
          <div className="card p-4">
            <label className="field-label" htmlFor="report-student">Student</label>
            <select
              id="report-student"
              className="field-input"
              value={selectedStudentId}
              onChange={(event) => { setSelectedStudentId(event.target.value); setExportScope('full'); }}
            >
              <option value="">Select a student</option>
              {sortedStudents.map((student) => {
                const name = student.name || '—';
                const section = student.sectionName || student.section || student.sectionId || 'Unassigned';
                return <option key={student.id} value={student.id}>{name} · {section}</option>;
              })}
            </select>
          </div>
          {studentReportContent}
        </div>
      )}

      {tab==='export' && (
        <>
          <section className="sf2-controls no-print">
            <div className="sf2-controls__heading">
              <div>
                <p className="sf2-eyebrow">Monthly register · SF2-style</p>
                <h2>Class attendance export</h2>
              </div>
              <span className="badge badge-navy">Internal report</span>
            </div>
            <div className="sf2-control-grid">
              <label className="sf2-control-field">Month
                <input type="month" className="field-input" value={monthlyMonth} onChange={(event) => { setMonthlyMonth(event.target.value); setMonthlyGenerated(false); }} />
              </label>
              <label className="sf2-control-field">Section
                <select className="field-input" value={monthlySection?.id || ''} onChange={(event) => { setMonthlySectionId(event.target.value); setMonthlyGenerated(false); }}>
                  {!sections.length && <option value="">No sections available</option>}
                  {sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
                </select>
              </label>
              <label className="sf2-control-field">School name
                <input className="field-input" value={monthlySchoolName} onChange={(event) => setMonthlySchoolName(event.target.value)} />
              </label>
              <label className="sf2-control-field">School ID
                <input className="field-input" value={monthlySchoolId} onChange={(event) => setMonthlySchoolId(event.target.value)} />
              </label>
              <label className="sf2-control-field">District
                <input className="field-input" value={monthlyDistrict} onChange={(event) => setMonthlyDistrict(event.target.value)} />
              </label>
              <label className="sf2-control-field">Division
                <input className="field-input" value={monthlyDivision} onChange={(event) => setMonthlyDivision(event.target.value)} />
              </label>
              <label className="sf2-control-field">Region
                <input className="field-input" value={monthlyRegion} onChange={(event) => setMonthlyRegion(event.target.value)} />
              </label>
            </div>
            <div className="sf2-controls__footer">
                <span className="settings-section__hint">Marks: P present, L late, A absent, E excused, Q pending sync; blank means no record.</span>
              <Button variant="primary" size="sm" onClick={generateMonthlyReport} disabled={!monthlySection}>Generate Monthly Register</Button>
            </div>
          </section>

          {monthlyGenerated && monthlySection && (
            <section className="sf2-preview">
              <div className="sf2-preview-actions no-print">
                <span className="field-hint">{monthlyMonth} · {monthlySection.name} · {monthlyRows.length} learners</span>
                <div className="sf2-preview-actions__buttons">
                  <Button variant="outline" size="sm" onClick={exportMonthlyCsv}><Download size={13} /> Export Register CSV</Button>
                  <Button variant="primary" size="sm" onClick={printMonthlyReport}><Printer size={13} /> Print / Save PDF</Button>
                </div>
              </div>
              <p className="sf2-internal-note no-print">SF2-style working report. Confirm against the current DepEd form before official filing.</p>
              <div className="sf2-scroll">
                <article className="sf2-print-root">
                  <header className="sf2-report-heading">
                    <div>
                      <p>Department of Education · Learner Attendance</p>
                      <h2>Monthly Learner Attendance Report</h2>
                      <strong>Senior High School · SF2-style</strong>
                    </div>
                    <p className="sf2-report-heading__month">{new Date(Date.UTC(monthlyYear, monthlyMonthNumber - 1, 1)).toLocaleDateString('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</p>
                  </header>
                  <div className="sf2-meta">
                    <div><span>School</span><strong>{monthlySchoolName || '—'}</strong></div>
                    <div><span>School ID</span><strong>{monthlySchoolId || '—'}</strong></div>
                    <div><span>District</span><strong>{monthlyDistrict || '—'}</strong></div>
                    <div><span>Division</span><strong>{monthlyDivision || '—'}</strong></div>
                    <div><span>Region</span><strong>{monthlyRegion || '—'}</strong></div>
                    <div><span>School Year</span><strong>{monthlySchoolYear}</strong></div>
                    <div><span>Grade / Strand</span><strong>{monthlySection.grade || '—'} / {monthlySection.strand || '—'}</strong></div>
                    <div><span>Section / Adviser</span><strong>{monthlySection.name} / {monthlySection.adviser || monthlySection.teacherName || monthlySection.teacher || '—'}</strong></div>
                  </div>
                  <div className="sf2-table-scroll">
                    <table className="sf2-table">
                      <thead>
                        <tr>
                          <th rowSpan={3}>No.</th>
                          <th rowSpan={3}>Learner ID</th>
                          <th rowSpan={3} className="sf2-learner-name">Learner name</th>
                          <th colSpan={monthlyDateKeys.length}>Day of month</th>
                          <th colSpan={5}>Total for month</th>
                        </tr>
                        <tr>
                          {monthlyDateKeys.map((date) => <th key={`day-${date}`}>{Number(date.slice(-2))}</th>)}
                          <th rowSpan={2}>Absent</th>
                          <th rowSpan={2}>Present</th>
                          <th rowSpan={2}>Late</th>
                          <th rowSpan={2}>Excused</th>
                          <th rowSpan={2}>Pending</th>
                        </tr>
                        <tr>
                          {monthlyDateKeys.map((date) => {
                            const [dateYear, dateMonth, dateDay] = date.split('-').map(Number);
                            const weekday = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(dateYear, dateMonth - 1, dateDay)));
                            return <th key={`weekday-${date}`}>{weekday}</th>;
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {monthlyRows.map((row) => (
                          <tr key={row.student.id}>
                            <td>{row.number}</td>
                            <td>{row.student.studentCode || row.student.code || row.student.id}</td>
                            <td className="sf2-learner-name">{row.student.name || '—'}</td>
                            {row.marks.map((mark, index) => <td key={monthlyDateKeys[index]}>{mark}</td>)}
                            <td>{row.absent}</td>
                            <td>{row.present}</td>
                            <td>{row.late}</td>
                            <td>{row.excused}</td>
                          </tr>
                        ))}
                        {!monthlyRows.length && <tr><td colSpan={3 + monthlyDateKeys.length + 5}>No active learners are assigned to this section.</td></tr>}
                        <tr className="sf2-total-row">
                          <td colSpan={3}>Class total</td>
                          {monthlyDateKeys.map((date) => <td key={`total-${date}`}></td>)}
                          <td>{monthlyTotals.absent}</td>
                          <td>{monthlyTotals.present}</td>
                          <td>{monthlyTotals.late}</td>
                          <td>{monthlyTotals.excused}</td>
                          <td>{monthlyTotals.pending}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div className="sf2-legend"><strong>Legend:</strong> P Present · L Late · A Absent · E Excused · Q Pending sync · blank No record</div>
                  <footer className="sf2-signatures">
                    <div><span>Prepared by / Class Adviser</span><strong>{monthlySection.adviser || monthlySection.teacherName || monthlySection.teacher || ''}</strong></div>
                    <div><span>Checked by / School Head</span><strong></strong></div>
                  </footer>
                </article>
              </div>
            </section>
          )}

          {selectedStudentId && (
            <div className="card p-4 mb-4 flex flex-wrap items-center gap-3">
              <label className="field-label mb-0" htmlFor="report-export-scope">Export scope</label>
              <select id="report-export-scope" className="field-input" value={exportScope} onChange={(event) => setExportScope(event.target.value)}>
                <option value="full">Full report</option>
                <option value="selected-student">Selected student only</option>
              </select>
            </div>
          )}
          {selectedStudentId && exportScope === 'selected-student' && <div className="mb-4">{studentReportContent}</div>}
          <div className="report-export-grid">
            {[
              { title:'CSV Export',          desc:'Daily attendance records, flat format.',       format:'CSV', Icon:Download },
              { title:'Excel-compatible CSV',desc:'Formatted for Excel or Google Sheets import.', format:'XLS', Icon:Download },
              { title:'PDF Report',          desc:'Print-ready attendance summary.',              format:'PDF', Icon:FileText },
              { title:'SMS Logs CSV',        desc:'Admin only — notification history export.',   format:'CSV', Icon:Download },
            ].map(e=>(
              <div key={e.title} className="report-export-card">
                <div className="flex items-start justify-between mb-3">
                  <div className="w-9 h-9 rounded flex items-center justify-center" style={{ background:'var(--navy-50)' }}>
                    <e.Icon size={17} style={{ color:'var(--text-secondary)' }} />
                  </div>
                  <span style={{ fontFamily:'JetBrains Mono', background:'#f0f4f8', color:'var(--text-sub)', border:'1px solid var(--border)', borderRadius:'3px', padding:'1px 6px', fontSize:'.72rem' }}>
                    {e.format}
                  </span>
                </div>
                <div style={{ fontFamily:'Work Sans', fontWeight:700, fontSize:'.9rem', color:'var(--text-primary)', marginBottom:'4px' }}>{e.title}</div>
                <div style={{ fontSize:'.8rem', color:'var(--text-muted)', marginBottom:'1rem' }}>{e.desc}</div>
                <Button variant="primary" size="sm" className="w-full" onClick={() => downloadReport(e.format, e.title)}>
                  <Download size={13} /> Download
                </Button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
````

## src/pages/Scanner.jsx

**Program name:** Scanner
**Description:** Implements the scanner page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { QrCode, CheckCircle, Clock, AlertTriangle, ShieldCheck, UserRound, Trash2, Info, MessageSquare, Usb, Keyboard, List, CalendarDays } from 'lucide-react';
import { staffApiGet, useData } from '../context/DataContext';
import { auth } from '../firebase';
import { OFFLINE_ATTENDANCE_SYNCED_EVENT } from '../utils/offlineAttendance';
import Button from '../components/Button';
import Alert from '../components/Alert';
import Modal from '../components/Modal';

const resolveApiBaseUrl = () => {
  if (typeof window !== 'undefined') {
    const { hostname } = window.location;
    const isLocalHost = ['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(hostname)
      || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(hostname);

    if (isLocalHost) return 'http://127.0.0.1:5000';
  }

  return (import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');
};
const API_URL = resolveApiBaseUrl();

function formatTime(date = new Date()) {
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Manila',
  });
}

function formatShortDate(dateKey) {
  const [year, month, day] = dateKey.split('-');
  return `${Number(month)}/${Number(day)}/${year}`;
}

function playTone(frequency, durationMs) {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.08, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + durationMs / 1000);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + durationMs / 1000);
    window.setTimeout(() => context.close(), durationMs + 100);
  } catch {
    return;
  }
}

function getSmsLabel(status) {
  return ({ sent: 'Sent', simulated: 'Simulated', skipped: 'No contact', failed: 'Failed', pending: 'Pending' })[status] || 'Not sent';
}

function getStatusLabel(status) {
  if (status === 'present') return 'Present';
  if (status === 'late') return 'Late';
    return 'Not recorded';
}

const PERIODS = ['AM-1', 'AM-2', 'PM-1', 'PM-2'];
const SCAN_IDLE_TIMEOUT_MS = 250;
const SCANNER_INPUT_FEEDBACK_MS = 2000;
const MANILA_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' });
const PERIOD_WINDOWS = {
  'AM-1': '7:00 – 7:30 AM',
  'AM-2': '11:00 – 11:30 AM',
  'PM-1': '1:00 – 1:30 PM',
  'PM-2': '4:00 – 4:30 PM',
};
const PERIOD_RANGES = [
  { period: 'AM-1', start: '07:00', end: '07:30' },
  { period: 'AM-2', start: '11:00', end: '11:30' },
  { period: 'PM-1', start: '13:00', end: '13:30' },
  { period: 'PM-2', start: '16:00', end: '16:30' },
];

function getCurrentPeriod(date = new Date()) {
  const clock = date.toLocaleTimeString('en-PH', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Manila',
  });
  for (let index = PERIOD_RANGES.length - 1; index >= 0; index -= 1) {
    if (clock >= PERIOD_RANGES[index].start) return PERIOD_RANGES[index].period;
  }
  return 'AM-1';
}

function getManilaDateKey(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  const date = value instanceof Date
    ? value
    : typeof value.toDate === 'function'
      ? value.toDate()
      : new Date(value);
  if (Number.isNaN(date.getTime())) return '';

  return MANILA_DATE_FORMATTER.format(date);
}

export default function Scanner() {
  const [input, setInput] = useState('');
  const [period, setPeriod] = useState(getCurrentPeriod);
  const [automaticPeriod, setAutomaticPeriod] = useState(true);
  const [scanState, setScanState] = useState('ready');
  const [excusedStudentId, setExcusedStudentId] = useState('');
  const [excuseReason, setExcuseReason] = useState('');
  const [excuseMessage, setExcuseMessage] = useState('');
  const [excuseSaving, setExcuseSaving] = useState(false);
  const [gatewayConfigured, setGatewayConfigured] = useState(null);
  const [preview, setPreview] = useState(null);
  const [smsModalOpen, setSmsModalOpen] = useState(false);
  const [smsTarget, setSmsTarget] = useState(null);
  const [smsMessage, setSmsMessage] = useState('');
  const [smsTemplates, setSmsTemplates] = useState(null);
  const [smsSending, setSmsSending] = useState(false);
  const [smsFeedback, setSmsFeedback] = useState(null);
  const [duplicateWarning, setDuplicateWarning] = useState('');
  const [recentScans, setRecentScans] = useState([]);
  const [time, setTime] = useState(formatTime());
  const [scannerInputActive, setScannerInputActive] = useState(false);
  const [sessionCount, setSessionCount] = useState({ present: 0, late: 0, errors: 0 });
  const [soundOn, setSoundOn] = useState(true);
  const [manualInputOpen, setManualInputOpen] = useState(false);
  const [scannerMessage, setScannerMessage] = useState('');
  const inputRef = useRef(null);
  const manualInputRef = useRef(null);
  const activePreviewIdRef = useRef(null);
  const inputActivityTimerRef = useRef(null);
  const bufferRef = useRef('');
  const bufferTimerRef = useRef(null);
  const duplicateWarningsRef = useRef(new Set());
  const processingScansRef = useRef(new Set());
  const {
    students,
    attendance,
    parentContacts,
    offlineAttendance,
    pendingAttendanceCount,
    offlineSyncError,
    networkOnline,
    recordAttendance,
    recordExcusedAttendance,
  } = useData();
  const todayKey = MANILA_DATE_FORMATTER.format(new Date());
  const studentByQrValue = useMemo(() => {
    const recordsByQrValue = new Map();
    for (const student of students) {
      for (const value of [student.qrValue, student.qrUuid, student.studentCode, student.code, student.id]) {
        if (value && !recordsByQrValue.has(value)) recordsByQrValue.set(value, student);
      }
    }
    return recordsByQrValue;
  }, [students]);
  const { todayAttendanceKeys, periodScanCounts, todayScanCount } = useMemo(() => {
    const scanKeys = new Set();
    const scanCounts = Object.fromEntries(PERIODS.map((item) => [item, 0]));
    let totalScans = 0;

    for (const event of offlineAttendance) {
      if (getManilaDateKey(event.date) !== todayKey) continue;
      scanKeys.add(`${todayKey}:${event.studentId}:${event.period}`);
      scanCounts[event.period] = (scanCounts[event.period] || 0) + 1;
      totalScans += 1;
    }

    for (const record of attendance) {
      if (getManilaDateKey(record.date) !== todayKey) continue;
      if (record.scans) {
        for (const item of PERIODS) {
          if (!record.scans[item]) continue;
          scanKeys.add(`${todayKey}:${record.studentId}:${item}`);
          scanCounts[item] += 1;
          totalScans += 1;
        }
      } else if (record.status) {
        scanKeys.add(`${todayKey}:${record.studentId}:AM-1`);
        scanCounts['AM-1'] += 1;
        totalScans += 1;
      }
    }

    return { todayAttendanceKeys: scanKeys, periodScanCounts: scanCounts, todayScanCount: totalScans };
  }, [attendance, offlineAttendance, todayKey]);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setTime(formatTime(now));
      if (automaticPeriod) setPeriod(getCurrentPeriod(now));
    };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, [automaticPeriod]);

  useEffect(() => {
    let active = true;
    staffApiGet('/staff/system-status')
      .then((status) => { if (active) setGatewayConfigured(Boolean(status.smsGatewayConfigured)); })
      .catch(() => { if (active) setGatewayConfigured(null); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    staffApiGet('/admin/settings/sms-templates')
      .then(({ templates }) => { if (active) setSmsTemplates(templates); })
      .catch(() => { if (active) setSmsTemplates(null); });
    return () => { active = false; };
  }, []);

  useEffect(() => () => {
    window.clearTimeout(bufferTimerRef.current);
    window.clearTimeout(inputActivityTimerRef.current);
  }, []);

  useEffect(() => {
    setScanState((current) => networkOnline ? (current === 'disconnected' ? 'ready' : current) : 'disconnected');
  }, [networkOnline]);

  useEffect(() => {
    if (smsModalOpen) return undefined;
    if (manualInputOpen) {
      manualInputRef.current?.focus();
      return undefined;
    }
    inputRef.current?.focus();
    const refocus = setInterval(() => inputRef.current?.focus(), 3000);
    return () => clearInterval(refocus);
  }, [manualInputOpen, smsModalOpen]);

  const recordSessionResult = useCallback((status) => {
    setSessionCount((current) => ({
      ...current,
      [status === 'present' || status === 'late' ? status : 'errors']:
        current[status === 'present' || status === 'late' ? status : 'errors'] + 1
    }));
  }, []);

  useEffect(() => {
    const handleOfflineSync = (event) => {
      const { eventId, record, duplicate } = event.detail || {};
      if (!eventId) return;
      setPreview((current) => {
        if (current?.id !== eventId || current.status !== 'pending-sync') return current;
        if (duplicate) return { ...current, status: 'duplicate', message: 'Attendance was already recorded.' };
        return { ...current, status: record?.status || 'present', record, message: 'Attendance synced successfully.' };
      });
      setRecentScans((current) => current.map((item) => item.id !== eventId
        ? item
        : { ...item, status: duplicate ? 'duplicate' : record?.status || 'present', record }));
      if (record) recordSessionResult(record.status || 'present');
      if (duplicate) setScanState('duplicate');
      else if (record) setScanState('success');
    };
    window.addEventListener(OFFLINE_ATTENDANCE_SYNCED_EVENT, handleOfflineSync);
    return () => window.removeEventListener(OFFLINE_ATTENDANCE_SYNCED_EVENT, handleOfflineSync);
  }, [recordSessionResult]);

  const lastPreviewIdRef = useRef(null);
  useEffect(() => {
    if (!preview?.id) return;
    if (lastPreviewIdRef.current && lastPreviewIdRef.current !== preview.id) {
      setSmsModalOpen(false);
      setSmsTarget(null);
      setSmsMessage('');
      setSmsFeedback(null);
    }
    lastPreviewIdRef.current = preview.id;
  }, [preview?.id]);

  const pushRecent = useCallback((entry) => {
    setRecentScans((current) => [entry, ...current].slice(0, 5));
  }, []);

  const warnDuplicate = useCallback((student, scanPeriod, scannedAt) => {
    const scanKey = `${todayKey}:${student.id}:${scanPeriod}`;
    setScanState('duplicate');
    if (duplicateWarningsRef.current.has(scanKey)) return;

    duplicateWarningsRef.current.add(scanKey);
    const message = `${student.name || 'This student'} already has a ${scanPeriod} scan today. Duplicate scan rejected.`;
    setDuplicateWarning(message);
    pushRecent({
      id: `${Date.now()}-${Math.random()}`,
      status: 'warning',
      time: scannedAt,
      period: scanPeriod,
      student,
      record: null,
      message,
    });
    if (soundOn) playTone(440, 120);
  }, [pushRecent, soundOn, todayKey]);

  const processQR = useCallback(async (raw, scanPeriod) => {
    const payload = raw.trim();
    if (!payload) return;
    const entryId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    activePreviewIdRef.current = entryId;
    setScanState('reading');

    const scanInstant = new Date();
    const scannedAt = formatTime(scanInstant);
    const student = studentByQrValue.get(payload);
    if (!student) {
      setScanState('not-found');
      const entry = { id: entryId, status: 'error', time: scannedAt, period: scanPeriod, message: 'QR credential was not found in the live student records.' };
      setPreview({ ...entry, student: null, record: null });
      pushRecent(entry);
      recordSessionResult('error');
      if (soundOn) playTone(220, 200);
      return;
    }

    const scanKey = `${todayKey}:${student.id}:${scanPeriod}`;
    const alreadyScanned = todayAttendanceKeys.has(scanKey);
    if (alreadyScanned || processingScansRef.current.has(scanKey)) {
      warnDuplicate(student, scanPeriod, scannedAt);
      return;
    }

    setDuplicateWarning('');
    processingScansRef.current.add(scanKey);
    setScanState('processing');
    setPreview({ id: entryId, status: 'pending', time: scannedAt, period: scanPeriod, student, record: null });
    try {
      const record = await recordAttendance(student, scanPeriod, {
        eventId: entryId,
        scannedAt: scanInstant.toISOString(),
      });
      if (record.pendingSync) {
        const entry = {
          id: entryId,
          status: 'pending-sync',
          time: scannedAt,
          period: scanPeriod,
          student,
          record: null,
          message: 'Saved on this device. Waiting to sync.',
        };
        if (activePreviewIdRef.current === entryId) {
          setScanState('pending-sync');
          setPreview(entry);
        }
        pushRecent(entry);
        if (soundOn) playTone(660, 130);
        return;
      }
      const status = record.status || 'present';
      const entry = {
        id: entryId,
        status,
        time: scannedAt,
        period: scanPeriod,
        student,
        record,
        message: `${scanPeriod} attendance recorded as ${status}.`
      };
      if (activePreviewIdRef.current === entryId) {
        setScanState('success');
        setPreview(entry);
      }
      pushRecent(entry);
      recordSessionResult(status);
      if (soundOn) playTone(status === 'late' ? 660 : 880, 130);
    } catch (error) {
      if (error.message?.includes('already has an')) {
        warnDuplicate(student, scanPeriod, scannedAt);
        return;
      }

      setDuplicateWarning('');
      const state = error.message?.includes('assigned section') ? 'denied'
          : error.name === 'TypeError' ? 'disconnected'
            : 'not-found';
      const entry = {
        id: entryId,
        status: 'error',
        time: scannedAt,
        period: scanPeriod,
        student,
        record: null,
        message: error.message || 'Attendance could not be recorded.'
      };
      if (activePreviewIdRef.current === entryId) {
        setScanState(state);
        setPreview(entry);
      }
      pushRecent(entry);
      recordSessionResult('error');
      if (soundOn) playTone(220, 250);
    } finally {
      processingScansRef.current.delete(scanKey);
    }
  }, [pushRecent, recordAttendance, recordSessionResult, soundOn, studentByQrValue, todayAttendanceKeys, todayKey, warnDuplicate]);

  const submitScan = () => {
    const payload = bufferRef.current || input;
    if (!payload.trim()) return;
    processQR(bufferRef.current || input, period);
    bufferRef.current = '';
    window.clearTimeout(bufferTimerRef.current);
    if (manualInputOpen) setInput('');
    else if (inputRef.current) inputRef.current.value = '';
  };

  const handleKeyDown = (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    submitScan();
  };

  const handleInputChange = (event) => {
    const value = event.target.value;
    bufferRef.current = value;
    if (manualInputOpen) setInput(value);
    window.clearTimeout(bufferTimerRef.current);
    if (value.length >= 3 && !manualInputOpen) {
      setScannerInputActive(true);
      window.clearTimeout(inputActivityTimerRef.current);
      inputActivityTimerRef.current = window.setTimeout(() => setScannerInputActive(false), SCANNER_INPUT_FEEDBACK_MS);
    }
    if (value && !manualInputOpen) {
      bufferTimerRef.current = window.setTimeout(() => {
        if (bufferRef.current === value) submitScan();
      }, SCAN_IDLE_TIMEOUT_MS);
    }
  };

  const handleExcusedSubmit = async (event) => {
    event.preventDefault();
    setExcuseMessage('');
    if (!excusedStudentId) {
      setExcuseMessage('Select a student before marking the period excused.');
      return;
    }
    setExcuseSaving(true);
    try {
      await recordExcusedAttendance(excusedStudentId, period, excuseReason);
      const student = students.find((item) => item.id === excusedStudentId);
      setExcuseMessage(`${student?.name || '—'} marked excused for ${period}.`);
      setExcusedStudentId('');
      setExcuseReason('');
    } catch (error) {
      setExcuseMessage(error.message || 'Unable to mark this period excused.');
    } finally {
      setExcuseSaving(false);
    }
  };

  const manilaTime = new Date().toLocaleTimeString('en-PH', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Manila',
  });
  const activePeriod = PERIOD_RANGES.find(({ start, end }) => manilaTime >= start && manilaTime <= end)?.period;
  const getPeriodState = (item) => {
    const range = PERIOD_RANGES.find((entry) => entry.period === item);
    if (students.length > 0 && periodScanCounts[item] >= students.length) return 'Completed';
    if (activePeriod === item) return 'Active';
    if (range && manilaTime > range.end) return 'Completed';
    return 'Pending';
  };
  const previewIsError = preview?.status === 'error';
  const previewIsPending = preview?.status === 'pending' || preview?.status === 'pending-sync';
  const previewIsSyncPending = preview?.status === 'pending-sync';
  const previewIsDuplicate = preview?.status === 'duplicate';
  const statusLabel = preview?.status === 'present' && preview?.record?.period === 'AM-1'
    ? 'On-Time'
    : getStatusLabel(preview?.status);
  const studentCode = preview?.student?.studentCode || preview?.student?.code || preview?.student?.id || '';
  const sectionName = preview?.student?.section || preview?.record?.sectionId || preview?.student?.sectionId || '';
  const previewPeriod = preview?.period || preview?.record?.period || '';
  const canSendManualSms = Boolean(preview?.student?.id && PERIODS.includes(previewPeriod) && !previewIsError && !previewIsPending && !previewIsDuplicate);
  const smsStatus = preview?.record?.smsStatus;
  const smsParentContact = smsTarget
    ? parentContacts.find((contact) => contact.studentId === smsTarget.student.id)
    : null;
  const smsParentPhone = [smsParentContact?.parentPhone, smsTarget?.student.parentPhone, smsTarget?.student.contactNumber, smsTarget?.student.phone]
    .find((value) => typeof value === 'string' && value.trim()) || '';

  const openManualSmsModal = () => {
    if (!canSendManualSms || !preview?.student) return;
    const studentName = preview.student.name || preview.student.studentCode || preview.student.id;
    const scanStatus = preview.status === 'late' ? 'Late' : 'Present';
    const scanDate = getManilaDateKey(preview.record?.date) || todayKey;
    const section = preview.student.sectionName || preview.student.section || preview.student.sectionId || '';
    const fallbackMessage = `Your child ${studentName} was marked ${scanStatus} for ${previewPeriod} on ${scanDate}.`;
    let message = fallbackMessage;
    try {
      const template = preview.status === 'late' ? smsTemplates?.late : smsTemplates?.present;
      if (typeof template === 'string' && template.trim()) {
        message = template
          .replaceAll('{student_name}', studentName)
          .replaceAll('{section}', section)
          .replaceAll('{period}', previewPeriod)
          .replaceAll('{date}', scanDate)
          .replaceAll('{status}', scanStatus);
      }
    } catch {
      message = fallbackMessage;
    }
    setSmsTarget({ id: preview.id, student: preview.student, period: previewPeriod, status: scanStatus, date: scanDate });
    setSmsMessage(message);
    setSmsFeedback(null);
    setSmsModalOpen(true);
  };

  const closeManualSmsModal = useCallback(() => {
    if (smsSending) return;
    setSmsModalOpen(false);
    setSmsTarget(null);
    setSmsMessage('');
    setSmsFeedback(null);
  }, [smsSending]);

  const handleManualSmsSubmit = async (event) => {
    event.preventDefault();
    if (!smsTarget || !smsMessage.trim() || smsSending) return;
    setSmsSending(true);
    setSmsFeedback(null);

    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Firebase authentication required.');
      const response = await fetch(`${API_URL}/sms/send-manual`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ studentId: smsTarget.student.id, period: smsTarget.period, message: smsMessage.trim() }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Unable to send SMS.');

      if (result.status === 'sent') {
        setSmsMessage('');
        setSmsFeedback({ type: 'success', text: 'SMS sent to parent.' });
      } else if (result.status === 'simulated') {
        setSmsFeedback({ type: 'warn', text: 'Simulated — no live SMS was sent. Configure an SMS gateway in Settings to send real messages.' });
      } else {
        throw new Error(result.error || 'SMS delivery failed.');
      }
    } catch (error) {
      setSmsFeedback({ type: 'error', text: error.message || 'Unable to send SMS.' });
    } finally {
      setSmsSending(false);
    }
  };
  const activeParentContact = preview?.student?.id
    ? parentContacts.find((contact) => contact.studentId === preview.student.id)
    : null;
  const activeParentPhone = [activeParentContact?.parentPhone, preview?.student?.parentPhone, preview?.student?.contactNumber, preview?.student?.phone]
    .find((value) => typeof value === 'string' && value.trim()) || '';
  const scanDate = getManilaDateKey(preview?.record?.date) || todayKey;
  const scanDateDisplay = formatShortDate(scanDate);
  const scanOutcome = preview?.status === 'late' ? 'LATE' : preview?.status === 'present' ? 'PRESENT' : '';
  const scanStatusMessage = preview?.status === 'late'
    ? 'Attendance recorded successfully. Arrival was marked late.'
    : 'Attendance recorded successfully!';

  return (
    <div className="scanner-page animate-fade-in">
      <header className="scanner-page__header">
        <div className="scanner-page__actions">
          {pendingAttendanceCount > 0 && (
            <span className="scanner-pending-sync" role="status" aria-live="polite" title={offlineSyncError || 'Saved on this device; waiting for a connection to sync.'}>
              Pending Sync · {pendingAttendanceCount}
            </span>
          )}
          <span className={`scanner-connection ${!networkOnline ? 'is-disconnected' : scannerInputActive ? 'is-detected' : 'is-waiting'}`}>
            <span className="scanner-connection__dot" />
            {!networkOnline ? 'Service unavailable' : scannerInputActive ? 'Input detected' : 'Ready for scan'}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setSoundOn((current) => !current)} aria-pressed={soundOn}>
            Sound {soundOn ? 'On' : 'Off'}
          </Button>
        </div>
      </header>

      {!networkOnline && (
        <Alert type="warn" className="mb-4">
          The attendance service is unavailable. QR scans will be saved on this device and synced when the service is ready.
        </Alert>
      )}

      {duplicateWarning && (
        <Alert type="warn" className="scanner-duplicate-warning" onClose={() => setDuplicateWarning('')}>
          {duplicateWarning}
        </Alert>
      )}

      <div className="scanner-layout">
        <div className="scanner-primary">
          <section className={`card scanner-active-card state-${scanState}`} aria-live="polite" aria-label="Active scan result">
            <div className="scanner-active-card__topline">
              <span className={`scanner-result-pill ${previewIsPending ? 'is-pending' : previewIsError ? 'is-error' : preview ? 'is-success' : 'is-ready'}`}>
                {previewIsPending ? <Clock size={15} /> : previewIsError ? <AlertTriangle size={15} /> : <CheckCircle size={15} />}
                {previewIsSyncPending ? 'Pending Sync' : preview?.status === 'pending' ? 'Recording…' : previewIsDuplicate ? 'Already Recorded' : previewIsError ? 'Scan Rejected' : preview ? 'Scan Successful' : 'Ready to Scan'}
              </span>
              <span className="scanner-active-card__time"><Clock size={14} />{preview?.time || time}</span>
            </div>

            {preview ? (
              <div className="scanner-active-card__student">
                <div className="scanner-active-card__photo">
                  {preview.student?.photoUrl
                    ? <img src={preview.student.photoUrl} alt={preview.student.name || 'Student'} />
                    : <div className="scanner-result__placeholder"><UserRound size={38} aria-hidden="true" /></div>}
                </div>
                <div className="scanner-active-card__details">
                  <h2>{preview.student ? (preview.student.name || '—') : 'Unknown credential'}</h2>
                  {studentCode && <p className="scanner-active-card__code">Student Code: <strong>{studentCode}</strong></p>}
                  <div className="scanner-active-card__tags">
                    {preview.student?.strand && <span>{preview.student.strand}</span>}
                    {sectionName && <span>{sectionName}</span>}
                    <span>{previewPeriod || period}</span>
                  </div>
                  <div className="scanner-active-card__summary">
                    <div>
                      <span className="scanner-detail-label">Scan Time</span>
                      <strong><Clock size={15} /> {preview.time}</strong>
                    </div>
                    <div>
                      <span className="scanner-detail-label">Attendance</span>
                      <span className={`scanner-attendance-pill ${previewIsPending ? 'is-pending' : preview.status === 'late' ? 'is-late' : previewIsError ? 'is-error' : 'is-present'}`}>
                        {previewIsSyncPending ? 'PENDING SYNC' : previewIsPending ? 'PENDING' : previewIsDuplicate ? 'ALREADY RECORDED' : previewIsError ? 'REJECTED' : scanOutcome || statusLabel.toUpperCase()}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="scanner-active-card__empty">
                <div className="scanner-active-card__empty-icon"><QrCode size={26} /></div>
                <div><strong>Waiting for a student QR code</strong><span>Scan using the connected keyboard-wedge reader.</span></div>
              </div>
            )}

            {preview && (
              <div className={`scanner-attendance-message ${previewIsPending ? 'is-pending' : previewIsError ? 'is-error' : preview.status === 'late' ? 'is-late' : 'is-success'}`} role="status">
                {previewIsPending ? <Clock size={17} /> : previewIsError ? <AlertTriangle size={17} /> : <CheckCircle size={17} />}
                <div>
                  <strong>{previewIsSyncPending ? 'Attendance saved on this device.' : previewIsPending ? 'Student found. Recording attendance…' : previewIsDuplicate ? 'This attendance was already recorded.' : previewIsError ? 'Attendance was not recorded.' : scanStatusMessage}</strong>
                  {previewIsSyncPending && <span>It will sync automatically when the server is available.</span>}
                  {preview?.status === 'pending' && <span>Waiting for attendance confirmation.</span>}
                  {!previewIsError && !previewIsPending && !previewIsDuplicate && <span>SMS notification will be sent to the parent/guardian when available.</span>}
                  {previewIsError && <span>{preview.message}</span>}
                </div>
              </div>
            )}

            <div className="scanner-active-card__contacts">
              <div className="scanner-contact-box">
                <MessageSquare size={18} />
                <div><span>SMS Status</span><strong>{preview ? getSmsLabel(smsStatus) : 'Waiting for scan'}</strong></div>
              </div>
              <div className="scanner-contact-box scanner-contact-box--parent">
                <Info size={18} />
                <div><span>Parent / Guardian</span><strong>{activeParentPhone || 'No contact on file'}</strong></div>
              </div>
              {canSendManualSms && (
                <Button variant="outline" size="sm" onClick={openManualSmsModal}>
                  <MessageSquare size={13} aria-hidden="true" /> Send SMS
                </Button>
              )}
            </div>
          </section>

          <div className="scanner-workbench">
            <section className="card scanner-card scanner-controls-card">
              <div className="scanner-card__header"><h2><Usb size={17} /> Scanner Controls</h2><span className="scanner-log__count">{todayScanCount} scans today</span></div>
              <div className="scanner-controls-card__actions">
                <Button variant="primary" size="lg" onClick={() => {
                  setManualInputOpen(false);
                  inputRef.current?.focus();
                  setScannerMessage(networkOnline
                    ? 'Keyboard input is ready. Scan a QR code to test the reader.'
                    : 'Offline mode is ready. Scans will be saved for later sync.');
                }}>
                  <Usb size={17} /> Test Scan Input
                </Button>
                <div className="scanner-device-chip">
                  <span className={`device-dot ${!networkOnline ? 'is-off' : scannerInputActive ? 'is-on' : 'is-waiting'}`} />
                  <div><strong>Keyboard-wedge HID</strong><span>{!networkOnline ? 'Attendance service unavailable' : scannerInputActive ? 'Input received' : 'Ready for scan'}</span></div>
                  <Keyboard size={17} />
                </div>
              </div>
              <div className="scanner-period-heading">
                <label className="scanner-period-label" htmlFor="scan-period">Attendance period</label>
                <label className="scanner-period-auto">
                  <input type="checkbox" checked={automaticPeriod} onChange={(event) => setAutomaticPeriod(event.target.checked)} />
                  Auto schedule
                </label>
              </div>
              <select id="scan-period" className="field-input scanner-period-select" value={period} disabled={automaticPeriod} onChange={(event) => setPeriod(event.target.value)}>
                {PERIODS.map((item) => <option key={item} value={item}>{item} · {PERIOD_WINDOWS[item]}</option>)}
              </select>
              <div className="scanner-period-status" aria-label="Period status">
                {PERIODS.map((item) => <span key={item} className={`scanner-period-status__item is-${getPeriodState(item).toLowerCase()}`}><strong>{item}</strong>{getPeriodState(item)}</span>)}
              </div>
              {scannerMessage && <p className="scanner-control-message" role="status">{scannerMessage}</p>}
              <button type="button" className="scanner-manual-toggle" onClick={() => setManualInputOpen((open) => !open)}>
                {manualInputOpen ? 'Hide manual input' : 'Manual Input'}
              </button>
              {manualInputOpen && (
                <div className="scanner-manual-fallback">
                  <label className="field-label" htmlFor="manual-scan-input">QR code value</label>
                  <div className="scanner-manual-fallback__row">
                    <input id="manual-scan-input" ref={manualInputRef} className="field-input" value={input} onChange={handleInputChange} onKeyDown={handleKeyDown} placeholder="Enter or scan a QR value" />
                    <Button variant="secondary" size="sm" onClick={submitScan} disabled={!input.trim()}>Submit</Button>
                  </div>
                </div>
              )}
              <div className="scanner-session-counts">
                This session: <strong>{sessionCount.present} present</strong><span>·</span><strong>{sessionCount.late} late</strong><span>·</span><strong>{sessionCount.errors} errors</strong>
              </div>
            </section>

            <section className="card scanner-card scanner-recent-card">
              <div className="scanner-card__header"><h2><List size={17} /> Recent Scans</h2><span className="scanner-log__count">{recentScans.length} of 5</span></div>
              <div className="scanner-recent-table-wrap">
                <table className="scanner-recent-table">
                  <thead><tr><th>Time</th><th>Student Name</th><th>Code</th><th>Status</th></tr></thead>
                  <tbody>
                    {recentScans.map((entry) => {
                      const status = entry.status === 'warning' || entry.status === 'duplicate' ? 'Duplicate' : entry.status === 'pending-sync' ? 'Pending Sync' : entry.status === 'error' ? 'Rejected' : entry.status === 'late' ? 'Late' : 'Present';
                      return <tr key={entry.id}>
                        <td>{entry.time}</td>
                        <td>{entry.student?.name || (entry.student ? '—' : 'Unknown credential')}</td>
                        <td>{entry.student?.studentCode || entry.student?.code || entry.student?.id || '—'}</td>
                        <td><span className={`scanner-table-status is-${entry.status}`}>{status}</span></td>
                      </tr>;
                    })}
                    {!recentScans.length && <tr><td colSpan="4" className="scanner-recent-table__empty">No scans recorded this session.</td></tr>}
                  </tbody>
                </table>
              </div>
              {recentScans.length > 0 && <Button variant="ghost" size="sm" className="scanner-clear-button" onClick={() => {
                setRecentScans([]);
                setSessionCount({ present: 0, late: 0, errors: 0 });
              }}><Trash2 size={12} /> Clear recent scans</Button>}
            </section>
          </div>
        </div>

        <aside className="scanner-sidebar">
          <section className="card scanner-card scanner-status-card">
            <div className="scanner-card__header"><h2><QrCode size={18} /> Scanner Status</h2><span className={`scanner-status-pill ${!networkOnline ? 'is-disconnected' : scannerInputActive ? 'is-detected' : 'is-waiting'}`}><span className="scanner-connection__dot" />{!networkOnline ? 'Service unavailable' : scannerInputActive ? 'Input detected' : 'Ready for scan'}</span></div>
            <div className="scanner-status-rows">
              <div><Keyboard size={16} /><span>Device</span><strong>Keyboard-wedge HID</strong></div>
              <div><Usb size={16} /><span>Connection Type</span><strong>USB keyboard input</strong></div>
              <div><QrCode size={16} /><span>Input Method</span><strong>Enter or 250 ms idle</strong></div>
              <div><ShieldCheck size={16} /><span>Permission</span><strong>No browser permission required</strong></div>
            </div>
            <p className={`scanner-gateway-note ${gatewayConfigured ? 'is-configured' : ''}`}>
              {gatewayConfigured === null ? 'SMS gateway status unavailable.' : gatewayConfigured ? 'SMS gateway configured.' : 'SMS gateway not configured; attendance still works.'}
            </p>
          </section>

          <section className="card scanner-card scanner-howto-card">
            <div className="scanner-card__header"><h2><Info size={17} /> How to Use</h2></div>
            <ol className="scanner-howto-list">
              <li><span>1</span><p>Connect a USB QR scanner that types as a keyboard.</p></li>
              <li><span>2</span><p>Choose the active attendance period.</p></li>
              <li><span>3</span><p>Scan the student's QR code.</p></li>
              <li><span>4</span><p>Confirm the result in Active Scan.</p></li>
            </ol>
          </section>

          <section className="card scanner-card scanner-information-card">
            <div className="scanner-card__header"><h2><Clock size={17} /> Scan Information</h2></div>
            <div className="scanner-information-card__grid">
              <div><span>Last Scan</span><strong>{preview?.time || '—'}</strong><small>{scanDateDisplay}</small></div>
              <div><span>Status</span><strong className={networkOnline ? 'is-ready' : 'is-offline'}><span className="scanner-connection__dot" />{networkOnline ? 'Ready for next scan' : 'Service unavailable'}</strong></div>
            </div>
          </section>
        </aside>
      </div>

      {smsModalOpen && smsTarget && (
        <Modal
          title="Send SMS to Parent"
          onClose={closeManualSmsModal}
          maxWidth="520px"
          footer={(
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={closeManualSmsModal} disabled={smsSending}>Cancel</Button>
              <Button variant="primary" type="submit" form="manual-sms-form" loading={smsSending} disabled={!smsMessage.trim()}>
                {smsSending ? 'Sending...' : 'Send'}
              </Button>
            </div>
          )}
        >
          <form id="manual-sms-form" onSubmit={handleManualSmsSubmit} className="grid gap-3">
            <p className="page-sub">{smsTarget.student.name || '—'} · {smsTarget.student.section || smsTarget.student.sectionId || 'Unassigned section'}</p>
            <div>
              <label className="field-label" htmlFor="manual-sms-parent-phone">Parent contact</label>
              <input id="manual-sms-parent-phone" className="field-input" value={smsParentPhone || 'Will be resolved from parent contacts on file'} readOnly />
            </div>
            <p className="page-sub">Period: <strong>{smsTarget.period}</strong></p>
            {gatewayConfigured === false && (
              <Alert type="warn">No live SMS gateway is configured. The server will report whether this message is sent, simulated, or unavailable.</Alert>
            )}
            <div>
              <label className="field-label" htmlFor="manual-sms-message">Message</label>
              <textarea
                id="manual-sms-message"
                className="field-input"
                value={smsMessage}
                onChange={(event) => setSmsMessage(event.target.value)}
                maxLength={320}
                rows={4}
                autoFocus
              />
              <p className="field-hint text-right">{smsMessage.length} / 320</p>
            </div>
            {smsFeedback && <Alert type={smsFeedback.type}>{smsFeedback.text}</Alert>}
          </form>
        </Modal>
      )}

      <section className="card scanner-manual-card">
        <div className="scanner-card__header"><h2><CalendarDays size={17} /> Manual Excused Entry</h2><span className="scanner-log__count">Selected period: {period}</span></div>
        <form className="scanner-manual-form" onSubmit={handleExcusedSubmit}>
          <label className="field-label" htmlFor="excused-student">Student</label>
          <select id="excused-student" className="field-input" value={excusedStudentId} onChange={(event) => setExcusedStudentId(event.target.value)}>
            <option value="">Select a student</option>
            {students.map((student) => <option key={student.id} value={student.id}>{student.name || '—'} · {student.studentCode || student.code || student.id} · {student.section || student.sectionId || 'Unassigned'}</option>)}
          </select>
          <label className="field-label" htmlFor="excuse-reason">Reason <span className="text-muted">(optional)</span></label>
          <input id="excuse-reason" className="field-input" value={excuseReason} onChange={(event) => setExcuseReason(event.target.value)} maxLength={240} />
          <Button type="submit" variant="secondary" loading={excuseSaving} disabled={excuseSaving}>Mark Excused</Button>
        </form>
        {excuseMessage && <p className="scanner-manual-message" role="status">{excuseMessage}</p>}
      </section>

      <input
        ref={inputRef}
        className="scanner-capture-input"
        onChange={handleInputChange}
        onKeyDown={handleKeyDown}
        disabled={manualInputOpen || smsModalOpen}
        tabIndex={-1}
        aria-label="QR scanner keyboard input"
      />
    </div>
  );
}
````

## src/pages/Sections.jsx

**Program name:** Sections
**Description:** Implements the sections page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Pencil, Layers, Trash2 } from 'lucide-react';
import Button from '../components/Button';
import EmptyState from '../components/EmptyState';
import Modal from '../components/Modal';
import FormField from '../components/FormField';
import Alert from '../components/Alert';
import PageCover from '../components/PageCover';
import { useData } from '../context/DataContext';
import { displayValue } from '../utils/display';

function SectionModal({ onClose, onSave, existing, advisers }) {
  const [form, setForm] = useState(existing ?? { name:'', grade:'12', room:'', strand:'STEM', adviser:'' });
  const [errs, setErrs] = useState({});
  const [saving, setSaving] = useState(false);

  const set = (k, v) => setForm(f=>({...f,[k]:v}));
  const validate = () => {
    const e = {};
    if (!form.name.trim())    e.name    = 'Section name is required.';
    if (!form.room.trim())    e.room    = 'Room is required.';
    if (!form.adviser.trim()) e.adviser = 'Adviser is required.';
    return e;
  };

  const handleSave = async () => {
    const e = validate();
    if (Object.keys(e).length) { setErrs(e); return; }
    setSaving(true);
    await onSave({ ...form, id: existing?.id, active: existing?.active ?? true });
    setSaving(false);
    onClose();
  };

  return (
    <Modal title={existing ? 'Edit Section' : 'Add Section'} onClose={onClose} maxWidth="460px" portal
      footer={<>
        <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
        <Button variant="primary" size="sm" loading={saving} onClick={handleSave}>
          {existing ? 'Save Changes' : 'Create Section'}
        </Button>
      </>}>
      <div className="space-y-3">
        <FormField label="Section Name" required id="sec-name" error={errs.name}>
          <input id="sec-name" className={`field-input${errs.name?' error':''}`} placeholder="Grade 12 — STEM C"
            value={form.name} onChange={(e)=>set('name',e.target.value)} />
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Grade Level" id="sec-grade">
            <select id="sec-grade" className="field-input" value={form.grade} onChange={(e)=>set('grade',e.target.value)}>
              {[7,8,9,10,11,12].map(g=><option key={g}>{g}</option>)}
            </select>
          </FormField>
          <FormField label="Room" required id="sec-room" error={errs.room}>
            <input id="sec-room" className={`field-input${errs.room?' error':''}`} placeholder="Room 305"
              value={form.room} onChange={(e)=>set('room',e.target.value)} />
          </FormField>
        </div>
        <FormField label="Strand" id="sec-strand">
          <select id="sec-strand" className="field-input" value={form.strand} onChange={(e)=>set('strand',e.target.value)}>
            {['STEM','ABM','HUMSS','TVL','GAS'].map(s=><option key={s}>{s}</option>)}
          </select>
        </FormField>
        <FormField label="Adviser" required id="sec-adviser" error={errs.adviser}>
          <select id="sec-adviser" className={`field-input${errs.adviser?' error':''}`}
            value={form.adviser} onChange={(e)=>set('adviser',e.target.value)}>
            <option value="">Select adviser…</option>
            {advisers.map(a=><option key={a}>{a}</option>)}
          </select>
        </FormField>
      </div>
    </Modal>
  );
}

function SectionDeleteModal({ section, onClose, onConfirm, loading, error }) {
  return (
    <Modal title="Delete Section" onClose={onClose} maxWidth="420px" portal
      footer={<>
        <Button variant="ghost" size="sm" onClick={onClose} disabled={loading}>Cancel</Button>
        <Button variant="destructive" size="sm" loading={loading} onClick={onConfirm}>
          <Trash2 size={13} /> Delete
        </Button>
      </>}>
      <div className="space-y-3">
        <p>Delete {section.name}? This cannot be undone.</p>
        {error && <Alert type="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

export default function Sections() {
  const { sections: liveSections, teachers, students, saveSection, deleteSection } = useData();
  const navigate = useNavigate();
  const [sections, setSections]   = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing]     = useState(null);
  const [success, setSuccess]     = useState('');
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);

  useEffect(() => setSections(liveSections.map((section) => ({
    ...section,
    active: section.active !== false,
    adviser: section.adviser || section.teacherName || section.teacher || teachers.find((teacher) => teacher.uid === section.teacherId)?.name || '',
  }))), [liveSections, teachers]);
  const adviserOptions = teachers.map((teacher) => teacher.name).filter(Boolean);

  const handleSave = async (data) => {
    await saveSection({ ...data, teacherId: teachers.find((teacher) => teacher.name === data.adviser)?.uid || '' });
    setSuccess(editing ? `${data.name} updated successfully.` : `${data.name} created successfully.`);
    setTimeout(()=>setSuccess(''),4000);
  };

  const requestDelete = (section) => {
    const studentCount = students.filter((student) =>
      student.sectionId === section.id
      || student.section === section.id
      || student.sectionId === section.name
      || student.section === section.name
    ).length;
    if (studentCount > 0) {
      setDeleteError(`Cannot delete: section has ${studentCount} student(s).`);
      return;
    }
    setDeleteError('');
    setDeleting(section);
  };

  const confirmDelete = async () => {
    if (!deleting?.id) return;
    setDeleteLoading(true);
    setDeleteError('');
    try {
      await deleteSection(deleting.id);
      setSections((current) => current.filter((section) => section.id !== deleting.id));
      setSuccess(`${deleting.name} deleted successfully.`);
      setTimeout(() => setSuccess(''), 4000);
      setDeleting(null);
    } catch (error) {
      setDeleteError(error.message || 'Unable to delete section.');
    } finally {
      setDeleteLoading(false);
    }
  };

  const normalizeGrade = (value) => String(value || '').replace(/^grade\s*/i, '').trim();
  const grades = [...new Set(sections.map((section) => normalizeGrade(section.grade)).filter(Boolean))].sort((a,b)=>Number(b)-Number(a));

  return (
    <div className="animate-fade-in">
      {deleting && (
        <SectionDeleteModal
          section={deleting}
          onClose={() => { if (!deleteLoading) { setDeleting(null); setDeleteError(''); } }}
          onConfirm={confirmDelete}
          loading={deleteLoading}
          error={deleteError}
        />
      )}
      {(showModal || editing) && (
        <SectionModal
          key={editing?.id || 'new-section'}
          onClose={() => { setShowModal(false); setEditing(null); }}
          onSave={handleSave}
          existing={editing}
          advisers={adviserOptions}
        />
      )}

      <PageCover
        eyebrow="Administrator Panel"
        title="Sections"
        subtitle={`${sections.filter(s=>s.active).length} active sections · ${students.filter((student) => sections.some((section) => section.id === (student.sectionId || student.section) || section.name === (student.sectionId || student.section))).length} students enrolled`}
        actions={<Button variant="primary" size="sm" onClick={()=>{setEditing(null);setShowModal(true);}}><Plus size={13} /> Add Section</Button>}
      />

      {success && <Alert type="success" onClose={()=>setSuccess('')} className="mb-4">{success}</Alert>}
      {deleteError && !deleting && <Alert type="error" onClose={()=>setDeleteError('')} className="mb-4">{deleteError}</Alert>}

      {!sections.length ? (
        <EmptyState icon={Layers} title="No sections yet." subtitle="Add a section to organize students and advisers." />
      ) : grades.map(grade=>(
        <div key={grade} className="mb-4">
          <div className="flex items-center gap-3 mb-3">
            <span style={{ fontFamily:'Work Sans', fontWeight:800, fontSize:'.9rem', color:'var(--text-primary)' }}>
              Grade {grade}
            </span>
            <div style={{ flex:1, height:'1px', background:'var(--border)' }} />
          </div>
          <div className="grid gap-3" style={{ gridTemplateColumns:'repeat(auto-fill,minmax(220px,1fr))' }}>
            {sections.filter((section) => normalizeGrade(section.grade) === grade).map(sec=>(
              <div key={sec.id} className="card p-3" style={{ opacity: sec.active ? 1 : .65 }}>
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <div style={{ fontFamily:'Work Sans', fontWeight:700, fontSize:'.95rem', color:'var(--text-primary)' }}>
                      {displayValue(sec.name)}
                    </div>
                    <div style={{ fontSize:'.8rem', color:'var(--text-muted)', marginTop:'1px' }}>{displayValue(sec.room)}</div>
                  </div>
                  <span className="badge badge-navy">{displayValue(sec.strand)}</span>
                </div>
                <div className="space-y-1.5 mb-4 text-sm">
                  <div className="flex justify-between">
                    <span style={{ color:'var(--text-muted)' }}>Adviser</span>
                    <span style={{ fontWeight:600, color:'var(--text-main)' }}>{displayValue(sec.adviser)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color:'var(--text-muted)' }}>Students</span>
                    <span style={{ fontFamily:'JetBrains Mono', fontWeight:500, color:'var(--text-secondary)' }}>{displayValue(students.filter((student) => (student.sectionId || student.section) === sec.id || (student.sectionId || student.section) === sec.name).length)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color:'var(--text-muted)' }}>Status</span>
                    <span className={`badge ${sec.active ? 'badge-active' : 'badge-inactive'}`}>
                      {sec.active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
                <div className="section-actions flex gap-2 flex-wrap">
                  <Button variant="ghost" size="sm" className="flex-1" onClick={()=>setEditing(sec)}>
                    <Pencil size={12} /> Edit
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}
                    onClick={() => requestDelete(sec)}
                  >
                    <Trash2 size={12} /> Delete
                  </Button>
                  <Button variant="ghost" size="sm" className="w-full" onClick={() => navigate(`/attendance?section=${encodeURIComponent(sec.name)}`)}>
                    View Attendance
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
````

## src/pages/Settings.jsx

**Program name:** Settings
**Description:** Implements the settings page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Building2, Calendar, Clock, KeyRound, MessageSquare, Moon, Save, ShieldCheck, Sun } from 'lucide-react';
import Alert from '../components/Alert';
import Button from '../components/Button';
import FormField from '../components/FormField';
import Modal from '../components/Modal';
import PageCover from '../components/PageCover';
import { useAuth } from '../context/AuthContext';
import { staffApiGet, useData } from '../context/DataContext';
import { useTheme } from '../context/ThemeContext';

const DEFAULT_SMS_TEMPLATES = {
  present: 'Your child {student_name} was marked Present for {period} on {date}.',
  late: 'Your child {student_name} was marked Late for {period} on {date}.',
  absent: 'Your child {student_name} was marked Absent for {period} on {date}.'
};
const DEFAULT_SMS_RUNTIME = { mode: 'inherit', disabled: false, dailyCapPerStudent: 4 };

const TABS = [
  { id: 'general', label: 'General', icon: Building2 },
  { id: 'attendance', label: 'Attendance', icon: Clock },
  { id: 'sms', label: 'SMS', icon: MessageSquare },
  { id: 'security', label: 'Security', icon: ShieldCheck },
];

export default function Settings() {
  const [tab, setTab] = useState('general');
  const [settingsNow, setSettingsNow] = useState(() => new Date());
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [cutoff, setCutoff] = useState('07:30');
  const [qrValidity, setQrValidity] = useState('365');
  const [allowRescan, setAllowRescan] = useState(true);
  const [smsSender, setSmsSender] = useState('LNHS');
  const [gatewayConfigured, setGatewayConfigured] = useState(false);
  const [gatewayLoading, setGatewayLoading] = useState(true);
  const [gatewayLoadFailed, setGatewayLoadFailed] = useState(false);
  const [notifyPresent, setNotifyPresent] = useState(true);
  const [notifyLate, setNotifyLate] = useState(true);
  const [simulateSms, setSimulateSms] = useState(false);
  const [presentTemplate, setPresentTemplate] = useState(DEFAULT_SMS_TEMPLATES.present);
  const [lateTemplate, setLateTemplate] = useState(DEFAULT_SMS_TEMPLATES.late);
  const [absentTemplate, setAbsentTemplate] = useState(DEFAULT_SMS_TEMPLATES.absent);
  const [templatesLoadFailed, setTemplatesLoadFailed] = useState(false);
  const [templatesSaving, setTemplatesSaving] = useState(false);
  const [templatesFeedback, setTemplatesFeedback] = useState(null);
  const [runtimeMode, setRuntimeMode] = useState(DEFAULT_SMS_RUNTIME.mode);
  const [runtimeDisabled, setRuntimeDisabled] = useState(DEFAULT_SMS_RUNTIME.disabled);
  const [runtimeDailyCap, setRuntimeDailyCap] = useState(DEFAULT_SMS_RUNTIME.dailyCapPerStudent);
  const [runtimeLoading, setRuntimeLoading] = useState(true);
  const [runtimeLoadFailed, setRuntimeLoadFailed] = useState(false);
  const [runtimeSaving, setRuntimeSaving] = useState(false);
  const [runtimeFeedback, setRuntimeFeedback] = useState(null);
  const [savedRuntimeMode, setSavedRuntimeMode] = useState(DEFAULT_SMS_RUNTIME.mode);
  const [savedRuntimeDisabled, setSavedRuntimeDisabled] = useState(DEFAULT_SMS_RUNTIME.disabled);
  const [showLiveConfirm, setShowLiveConfirm] = useState(false);
  const [liveConfirmText, setLiveConfirmText] = useState('');
  const [loginRateLimit, setLoginRateLimit] = useState('5');
  const [qrRateLimit, setQrRateLimit] = useState('60');
  const [auditExports, setAuditExports] = useState(true);
  const [schoolName, setSchoolName] = useState('Looc National High School');
  const [schoolDivision, setSchoolDivision] = useState('Division of Romblon');
  const [schoolRegion, setSchoolRegion] = useState('Region IV-B MIMAROPA');
  const [schoolContact, setSchoolContact] = useState('+63917XXXXXXX');

  const { saveAttendanceSettings, saveSmsTemplates, saveSmsRuntime } = useData();
  const { changePassword } = useAuth();
  const { theme, setTheme } = useTheme();
  const runtimeSectionRef = useRef(null);

  useEffect(() => {
    const timer = window.setInterval(() => setSettingsNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  const settingsDate = settingsNow.toLocaleDateString('en-PH', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila',
  });
  const settingsTime = settingsNow.toLocaleTimeString('en-PH', {
    hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Manila',
  });

  useEffect(() => {
    if (!saved) return undefined;
    const timeout = window.setTimeout(() => setSaved(false), 3000);
    return () => window.clearTimeout(timeout);
  }, [saved]);

  useEffect(() => {
    let active = true;
    staffApiGet('/admin/settings/sms-templates')
      .then(({ templates = {} }) => {
        if (!active) return;
        setPresentTemplate(typeof templates.present === 'string' ? templates.present : DEFAULT_SMS_TEMPLATES.present);
        setLateTemplate(typeof templates.late === 'string' ? templates.late : DEFAULT_SMS_TEMPLATES.late);
        setAbsentTemplate(typeof templates.absent === 'string' ? templates.absent : DEFAULT_SMS_TEMPLATES.absent);
      })
      .catch(() => {
        if (active) setTemplatesLoadFailed(true);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    staffApiGet('/admin/settings/sms-gateway')
      .then(({ configured = false }) => {
        if (!active) return;
        setGatewayConfigured(configured);
      })
      .catch(() => {
        if (active) setGatewayLoadFailed(true);
      })
      .finally(() => {
        if (active) setGatewayLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    staffApiGet('/admin/settings/sms-runtime')
      .then(({ runtime = {} }) => {
        if (!active) return;
        const mode = ['inherit', 'simulated', 'live'].includes(runtime.mode) ? runtime.mode : DEFAULT_SMS_RUNTIME.mode;
        const disabled = runtime.disabled === true;
        const dailyCapPerStudent = Number.isInteger(runtime.dailyCapPerStudent) && runtime.dailyCapPerStudent >= 0
          ? runtime.dailyCapPerStudent
          : DEFAULT_SMS_RUNTIME.dailyCapPerStudent;
        setRuntimeMode(mode);
        setRuntimeDisabled(disabled);
        setRuntimeDailyCap(dailyCapPerStudent);
        setSavedRuntimeMode(mode);
        setSavedRuntimeDisabled(disabled);
      })
      .catch(() => {
        if (active) setRuntimeLoadFailed(true);
      })
      .finally(() => {
        if (active) setRuntimeLoading(false);
      });
    return () => { active = false; };
  }, []);

  const handleSaveSmsTemplates = async () => {
    setTemplatesSaving(true);
    setTemplatesFeedback(null);
    try {
      await saveSmsTemplates({ present: presentTemplate, late: lateTemplate, absent: absentTemplate });
      setTemplatesFeedback({ type: 'success', text: 'SMS templates saved.' });
    } catch (error) {
      setTemplatesFeedback({ type: 'error', text: error?.message || 'Unable to save SMS templates.' });
    } finally {
      setTemplatesSaving(false);
    }
  };

  const closeLiveConfirm = useCallback(() => {
    setShowLiveConfirm(false);
    setLiveConfirmText('');
  }, []);

  const doSaveRuntime = async () => {
    const dailyCapPerStudent = Number(runtimeDailyCap);
    if (!Number.isInteger(dailyCapPerStudent) || dailyCapPerStudent < 0 || dailyCapPerStudent > 20) {
      setRuntimeFeedback({ type: 'error', text: 'Daily cap must be a whole number from 0 to 20.' });
      return false;
    }

    setRuntimeSaving(true);
    setRuntimeFeedback(null);
    try {
      await saveSmsRuntime({ mode: runtimeMode, disabled: runtimeDisabled, dailyCapPerStudent });
      setSavedRuntimeMode(runtimeMode);
      setSavedRuntimeDisabled(runtimeDisabled);
      setRuntimeDailyCap(dailyCapPerStudent);
      setRuntimeFeedback({ type: 'success', text: 'Runtime SMS settings saved.' });
      return true;
    } catch (error) {
      setRuntimeFeedback({ type: 'error', text: error?.message || 'Unable to save runtime SMS settings.' });
      return false;
    } finally {
      setRuntimeSaving(false);
    }
  };

  const handleSaveRuntime = async () => {
    setRuntimeFeedback(null);
    if (runtimeMode === 'live' && !runtimeDisabled && (savedRuntimeMode !== 'live' || savedRuntimeDisabled)) {
      setLiveConfirmText('');
      setShowLiveConfirm(true);
      return;
    }
    await doSaveRuntime();
  };

  const handleConfirmLive = async () => {
    if (liveConfirmText !== 'CONFIRM' || runtimeSaving) return;
    await doSaveRuntime();
    closeLiveConfirm();
  };

  const openRuntimeControl = (event) => {
    event.preventDefault();
    setTab('sms');
    window.setTimeout(() => runtimeSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  };

  const runtimePreview = runtimeDisabled
    ? 'Next SMS will be: BLOCKED (disabled)'
    : runtimeMode === 'inherit'
      ? 'Next SMS will be: inherit server default'
      : runtimeMode === 'simulated'
        ? 'Next SMS will be: SIMULATED'
        : 'Next SMS will be: LIVE (real SMS)';

  const handleSave = async () => {
    setSaveError('');
    setSaved(false);
    try {
      if (tab === 'attendance') {
        await saveAttendanceSettings(cutoff);
        setSaved(true);
      } else {
        setSaveError('These settings are local to this page and are not persisted by the server yet.');
      }
    } catch (error) {
      setSaveError(error?.message || 'Failed to save attendance settings.');
    }
  };

  const handlePasswordChange = async () => {
    const currentPassword = document.getElementById('current-admin-password')?.value || '';
    const newPassword = document.getElementById('new-admin-password')?.value || '';
    const confirmPassword = document.getElementById('confirm-admin-password')?.value || '';
    setPasswordError('');
    setPasswordSuccess('');

    if (newPassword.length < 6) {
      setPasswordError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }

    setPasswordSaving(true);
    try {
      await changePassword(currentPassword, newPassword);
      document.getElementById('admin-password-form')?.reset();
      setPasswordSuccess('Admin password updated successfully.');
    } catch {
      setPasswordError('The current password is incorrect or the update was rejected.');
    } finally {
      setPasswordSaving(false);
    }
  };

  return (
    <div className="settings-page animate-fade-in">
      {savedRuntimeMode === 'live' && !savedRuntimeDisabled && !runtimeLoading && (
        <div className="settings-live-banner" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>LIVE SMS MODE ACTIVE — Real messages are being sent to parents.</span>
          <a href="#sms-runtime-control" onClick={openRuntimeControl}>Go to Runtime Control</a>
        </div>
      )}
      <PageCover
        eyebrow="Administrator Panel"
        title="Settings"
        subtitle="School configuration and system parameters."
        actions={(
          <div className="settings-cover__datetime" aria-label="Current date and time in Asia/Manila">
            <span><Calendar size={14} aria-hidden="true" />{settingsDate}</span>
            <span><Clock size={14} aria-hidden="true" />{settingsTime}</span>
          </div>
        )}
      />
      {saved && <Alert type="success" className="mb-4">Attendance settings saved successfully.</Alert>}
      {saveError && <Alert type={tab === 'attendance' ? 'error' : 'warn'} className="mb-4">{saveError}</Alert>}

      <div className="settings-layout">
        <nav className="settings-tabs" aria-label="Settings sections" role="tablist">
          {TABS.map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`settings-panel-${id}`}
                onClick={() => setTab(id)}
                className={`settings-tab ${active ? 'is-active' : ''}`}
              >
                <Icon size={15} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="settings-content">
          <section className="card settings-panel" id={`settings-panel-${tab}`} role="tabpanel">
            {tab === 'general' && (
              <div className="settings-section">
                <h2 className="settings-section__title">School Information</h2>
                <FormField label="School Name" id="sch-name">
                  <input id="sch-name" className="field-input" value={schoolName} onChange={(event) => setSchoolName(event.target.value)} />
                </FormField>
                <div className="settings-form-grid">
                  <FormField label="Division" id="sch-div">
                    <input id="sch-div" className="field-input" value={schoolDivision} onChange={(event) => setSchoolDivision(event.target.value)} />
                  </FormField>
                  <FormField label="Region" id="sch-reg">
                    <input id="sch-reg" className="field-input" value={schoolRegion} onChange={(event) => setSchoolRegion(event.target.value)} />
                  </FormField>
                </div>
                <FormField label="School Contact" id="sch-contact" hint="Philippine mobile number format">
                  <input id="sch-contact" className="field-input mono" value={schoolContact} onChange={(event) => setSchoolContact(event.target.value)} />
                </FormField>

                <h2 className="settings-section__title">Appearance</h2>
                <p className="settings-section__hint">Choose the display theme for the attendance system. This applies to all users.</p>
                <div className="theme-switch" role="group" aria-label="Appearance theme">
                  <button type="button" className={`theme-switch__option ${theme === 'light' ? 'is-active' : ''}`} onClick={() => setTheme('light')} aria-pressed={theme === 'light'}>
                    <Sun size={15} /><span>Light</span>
                  </button>
                  <button type="button" className={`theme-switch__option ${theme === 'dark' ? 'is-active' : ''}`} onClick={() => setTheme('dark')} aria-pressed={theme === 'dark'}>
                    <Moon size={15} /><span>Dark</span>
                  </button>
                </div>
              </div>
            )}

            {tab === 'attendance' && (
              <div className="settings-section">
                <h2 className="settings-section__title">Attendance Rules</h2>
                <FormField label="Daily Cutoff Time - LATE after" id="cutoff" hint="Server time is authoritative. Students scanned at or before this time are Present; after, they are Late.">
                  <input type="time" id="cutoff" className="field-input mono settings-time-input" value={cutoff} onChange={(event) => setCutoff(event.target.value)} />
                </FormField>
                <FormField label="QR Credential Validity (days)" id="qr-validity">
                  <input type="number" id="qr-validity" className="field-input mono settings-number-input" value={qrValidity} onChange={(event) => setQrValidity(event.target.value)} />
                </FormField>
                <label className="checkbox-row">
                  <input type="checkbox" checked={allowRescan} onChange={(event) => setAllowRescan(event.target.checked)} />
                  <span>Allow permitted rescan (updates rescan data, retries SMS)</span>
                </label>
              </div>
            )}

            {tab === 'sms' && (
              <div className="settings-section">
                <h2 className="settings-section__title">SMS Provider Configuration</h2>
                <Alert type="warn">SMS credentials are stored in server environment variables only. Never paste API keys here; this form configures non-secret settings only.</Alert>
                {gatewayLoadFailed && <Alert type="error">SMS provider settings could not be loaded.</Alert>}
                <fieldset className="settings-runtime__mode" disabled={gatewayLoading}>
                  <legend className="field-label">Active SMS provider</legend>
                  <div className="checkbox-row">
                    <span>Semaphore</span>
                    <span className="settings-section__hint">{gatewayLoading ? 'Checking configuration…' : gatewayConfigured ? 'Configured on server' : 'SEMAPHORE_API_KEY is missing'}</span>
                  </div>
                </fieldset>
                <FormField label="Sender Name / Short Code" id="sms-sender">
                  <input id="sms-sender" className="field-input" value={smsSender} onChange={(event) => setSmsSender(event.target.value)} />
                </FormField>
                <div className="settings-checkboxes">
                  <label className="checkbox-row">
                    <input type="checkbox" checked={simulateSms} onChange={(event) => setSimulateSms(event.target.checked)} />
                    <span>Simulate SMS (test mode; no real messages sent)</span>
                  </label>
                  <label className="checkbox-row">
                    <input type="checkbox" checked={notifyPresent} onChange={(event) => setNotifyPresent(event.target.checked)} />
                    <span>Notify parents on Present</span>
                  </label>
                  <label className="checkbox-row">
                    <input type="checkbox" checked={notifyLate} onChange={(event) => setNotifyLate(event.target.checked)} />
                    <span>Notify parents on Late</span>
                  </label>
                </div>

                <div id="sms-runtime-control" ref={runtimeSectionRef}>
                  <h2 className="settings-section__title settings-section__title--spaced">Runtime SMS Control</h2>
                  <p className="settings-section__hint">These settings override the server's default SMS mode. Changes take effect immediately — no server restart required.</p>
                  {runtimeLoadFailed && <Alert type="warn">Using safe defaults — runtime settings could not be loaded.</Alert>}
                  {runtimeFeedback && <Alert type={runtimeFeedback.type}>{runtimeFeedback.text}</Alert>}

                  <fieldset className="settings-runtime__mode" disabled={runtimeLoading || runtimeSaving}>
                    <legend className="field-label">SMS mode</legend>
                    <label className="checkbox-row">
                      <input type="radio" name="sms-runtime-mode" value="inherit" checked={runtimeMode === 'inherit'} onChange={() => { setRuntimeMode('inherit'); setRuntimeFeedback(null); }} />
                      <span>Use server default (inherit)</span>
                    </label>
                    <label className="checkbox-row">
                      <input type="radio" name="sms-runtime-mode" value="simulated" checked={runtimeMode === 'simulated'} onChange={() => { setRuntimeMode('simulated'); setRuntimeFeedback(null); }} />
                      <span>Force Simulated (no real SMS)</span>
                    </label>
                    <label className="checkbox-row">
                      <input type="radio" name="sms-runtime-mode" value="live" checked={runtimeMode === 'live'} onChange={() => { setRuntimeMode('live'); setRuntimeFeedback(null); }} />
                      <span>Force Live (real SMS will be sent)</span>
                    </label>
                  </fieldset>

                  <label className="checkbox-row">
                    <input type="checkbox" checked={runtimeDisabled} disabled={runtimeLoading || runtimeSaving} onChange={(event) => { setRuntimeDisabled(event.target.checked); setRuntimeFeedback(null); }} />
                    <span>Stop all SMS immediately</span>
                  </label>

                  <FormField label="Max SMS per student per day" id="sms-runtime-daily-cap" hint="0 means no limit. Applies only to Live mode.">
                    <input
                      id="sms-runtime-daily-cap"
                      type="number"
                      className="field-input mono settings-number-input"
                      min={0}
                      max={20}
                      step={1}
                      value={runtimeDailyCap}
                      disabled={runtimeLoading || runtimeSaving}
                      onChange={(event) => { setRuntimeDailyCap(event.target.value); setRuntimeFeedback(null); }}
                    />
                  </FormField>

                  <p className="settings-section__hint" role="status">{runtimePreview}</p>
                  <Button variant="primary" onClick={handleSaveRuntime} loading={runtimeSaving} disabled={runtimeLoading}>
                    Save Runtime Settings
                  </Button>
                </div>

                <h2 className="settings-section__title settings-section__title--spaced">Message Templates</h2>
                <p className="settings-section__hint">Placeholders: {'{student_name}'}, {'{section}'}, {'{period}'}, {'{date}'}, {'{status}'}. These are filled in when the message is sent.</p>
                {templatesLoadFailed && <Alert type="warn">Using default templates — could not load saved ones.</Alert>}
                {templatesFeedback && <Alert type={templatesFeedback.type}>{templatesFeedback.text}</Alert>}

                <div>
                  <label className="field-label" htmlFor="sms-template-present">Present message</label>
                  <textarea
                    id="sms-template-present"
                    className="field-input"
                    rows={3}
                    maxLength={320}
                    value={presentTemplate}
                    onChange={(event) => { setPresentTemplate(event.target.value); setTemplatesFeedback(null); }}
                  />
                  <p className="field-hint text-right">{presentTemplate.length} / 320</p>
                </div>
                <div>
                  <label className="field-label" htmlFor="sms-template-late">Late message</label>
                  <textarea
                    id="sms-template-late"
                    className="field-input"
                    rows={3}
                    maxLength={320}
                    value={lateTemplate}
                    onChange={(event) => { setLateTemplate(event.target.value); setTemplatesFeedback(null); }}
                  />
                  <p className="field-hint text-right">{lateTemplate.length} / 320</p>
                </div>
                <div>
                  <label className="field-label" htmlFor="sms-template-absent">Absent message</label>
                  <textarea
                    id="sms-template-absent"
                    className="field-input"
                    rows={3}
                    maxLength={320}
                    value={absentTemplate}
                    onChange={(event) => { setAbsentTemplate(event.target.value); setTemplatesFeedback(null); }}
                  />
                  <p className="field-hint text-right">{absentTemplate.length} / 320</p>
                </div>
                <Button variant="primary" onClick={handleSaveSmsTemplates} loading={templatesSaving}>
                  {templatesSaving ? 'Saving...' : 'Save Templates'}
                </Button>
              </div>
            )}

            {tab === 'security' && (
              <div className="settings-section">
                <h2 className="settings-section__title">Rate Limiting</h2>
                <div className="settings-form-grid">
                  <FormField label="Login attempts / 15 min" id="rl-login">
                    <input type="number" id="rl-login" className="field-input mono" value={loginRateLimit} onChange={(event) => setLoginRateLimit(event.target.value)} />
                  </FormField>
                  <FormField label="QR scans / minute" id="rl-qr">
                    <input type="number" id="rl-qr" className="field-input mono" value={qrRateLimit} onChange={(event) => setQrRateLimit(event.target.value)} />
                  </FormField>
                </div>

                <h2 className="settings-section__title settings-section__title--spaced"><KeyRound size={14} /> Admin Password</h2>
                <p className="settings-section__hint">Confirm the current password before creating a new admin password.</p>
                {passwordError && <Alert type="error">{passwordError}</Alert>}
                {passwordSuccess && <Alert type="success">{passwordSuccess}</Alert>}
                <form id="admin-password-form" className="settings-form" onSubmit={(event) => { event.preventDefault(); handlePasswordChange(); }}>
                  <FormField label="Current Password" required id="current-admin-password">
                    <input id="current-admin-password" type="password" className="field-input" autoComplete="current-password" />
                  </FormField>
                  <FormField label="New Password" required id="new-admin-password" hint="At least 6 characters.">
                    <input id="new-admin-password" type="password" className="field-input" autoComplete="new-password" />
                  </FormField>
                  <FormField label="Confirm New Password" required id="confirm-admin-password">
                    <input id="confirm-admin-password" type="password" className="field-input" autoComplete="new-password" />
                  </FormField>
                  <Button variant="primary" type="submit" loading={passwordSaving}>Set Admin Password</Button>
                </form>

                <h2 className="settings-section__title settings-section__title--spaced">Audit</h2>
                <label className="checkbox-row">
                  <input type="checkbox" checked={auditExports} onChange={(event) => setAuditExports(event.target.checked)} />
                  <span>Audit-log all sensitive data exports</span>
                </label>
              </div>
            )}

            <div className="settings-footer">
              <Button variant="primary" onClick={handleSave}><Save size={14} /> Save Settings</Button>
            </div>
          </section>
        </div>
      </div>

      {showLiveConfirm && (
        <Modal
          title="Enable Live SMS Mode?"
          onClose={closeLiveConfirm}
          maxWidth="520px"
          footer={(
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={closeLiveConfirm} disabled={runtimeSaving}>Cancel</Button>
              <Button variant="destructive" onClick={handleConfirmLive} loading={runtimeSaving} disabled={liveConfirmText !== 'CONFIRM'}>
                Enable Live Mode
              </Button>
            </div>
          )}
        >
          <div className="grid gap-3">
            <Alert type="warn">
              <span className="flex items-center gap-2"><AlertTriangle size={16} aria-hidden="true" /> Real SMS messages will be sent to real parents. Each message costs money. Only proceed if your SMS gateway is configured and approved.</span>
            </Alert>
            <FormField label="Type CONFIRM to enable live mode" id="sms-live-confirm">
              <input id="sms-live-confirm" className="field-input" value={liveConfirmText} onChange={(event) => setLiveConfirmText(event.target.value)} autoComplete="off" />
            </FormField>
          </div>
        </Modal>
      )}
    </div>
  );
}
````

## src/pages/SmsLogs.jsx

**Program name:** SmsLogs
**Description:** Implements the sms logs page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { Fragment, useEffect, useState, useMemo } from 'react';
import { Search, Download, MessageSquare, RotateCw } from 'lucide-react';
import Button from '../components/Button';
import Alert from '../components/Alert';
import { EmptyTableRow } from '../components/EmptyState';
import Pagination from '../components/Pagination';
import PageCover from '../components/PageCover';
import SortableHeader, { sortRows } from '../components/SortableHeader';
import { useData } from '../context/DataContext';
import { displayValue } from '../utils/display';

const STATUS_OPTS = ['All','sent','failed','simulated','skipped'];
const PAGE_SIZE = 10;

function maskPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return '—';
  return `${'*'.repeat(Math.max(4, digits.length - 2))}${digits.slice(-2)}`;
}

function maskPhoneForCsv(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits ? `+63 ****** ${digits.slice(-4)}` : '';
}

function csvCell(value, protectFormula = true) {
  let text = String(value ?? '');
  if (protectFormula && /^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function formatDateTime(value) {
  const date = value?.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value || '');
  return date.toLocaleString('en-PH', {
    dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Manila',
  });
}

function downloadCsv(rows, getStudent) {
  const columns = ['Date/Time', 'Student', 'Period', 'Recipient (masked)', 'Message', 'Status', 'Provider', 'Manual'];
  const csvRows = rows.map((log) => {
    const student = getStudent(log);
    return [
      formatDateTime(log.createdAt),
      student?.name || log.studentId || 'Unknown student',
      log.period || '',
      maskPhoneForCsv(log.phone),
      log.message || '',
      log.status || '',
      log.provider || '',
      log.manual === true ? 'Yes' : 'No',
    ];
  });
  const csv = [columns, ...csvRows].map((row) => row.map((value, index) => csvCell(value, index !== 3)).join(',')).join('\r\n');
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  anchor.href = url;
  anchor.download = `sms-logs-${date}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export default function SmsLogs() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('All');
  const [sortColumn, setSortColumn] = useState('createdAt');
  const [sortDirection, setSortDirection] = useState('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [retryingId, setRetryingId] = useState('');
  const [retryErrors, setRetryErrors] = useState({});
  const { smsLogs: logs, students, retrySmsLog } = useData();
  const getStudent = (log) => students.find((student) => student.id === log.studentId);

  const latestLogs = useMemo(() => {
    const supersededIds = new Set(logs.map((log) => log.retryOf).filter(Boolean));
    return logs.filter((log) => !supersededIds.has(log.id));
  }, [logs]);

  const filtered = useMemo(() => latestLogs.filter((l) => {
    const q = search.toLowerCase();
    const student = getStudent(l);
    const studentName = student?.name || l.studentId || 'Unknown student';
    const studentCode = student?.studentCode || student?.code || l.studentId || '';
    return (!q || studentName.toLowerCase().includes(q) || studentCode.toLowerCase().includes(q) || String(l.phone || '').includes(q))
        && (status === 'All' || l.status === status);
  }), [latestLogs, students, search, status]);

  useEffect(() => setCurrentPage(1), [search, status]);
  const sortedLogs = sortRows(filtered, sortColumn, sortDirection, (log, column) => {
    if (column === 'createdAt') return new Date(log.createdAt || 0).getTime();
    if (column === 'student') return getStudent(log)?.name || log.studentId || '';
    return log[column] || '';
  });
  const pageLogs = sortedLogs.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const changeSort = (column) => {
    if (sortColumn === column) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortColumn(column);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  const handleRetry = async (log) => {
    setRetryingId(log.id);
    setRetryErrors((current) => ({ ...current, [log.id]: '' }));
    try {
      await retrySmsLog(log.id);
    } catch (error) {
      setRetryErrors((current) => ({ ...current, [log.id]: error.message || 'Unable to retry SMS.' }));
    } finally {
      setRetryingId('');
    }
  };

  const handleExport = () => downloadCsv(filtered, getStudent);

  return (
    <div className="animate-fade-in">
      <PageCover
        eyebrow="Administrator Panel"
        title="SMS Logs"
        subtitle="Parent notification history. Phone numbers masked in display."
        actions={<Button variant="ghost" size="sm" onClick={handleExport}><Download size={13} /> Export CSV</Button>}
      />

      <Alert type="warn" className="mb-4">
        <strong>Privacy:</strong> Phone numbers are masked in the table and export. Simulated delivery is never shown as real.
      </Alert>

      <div className="flex gap-2 mb-4 flex-wrap">
        <div className="relative flex-1" style={{ minWidth:'220px', maxWidth:'340px' }}>
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color:'var(--text-muted)', pointerEvents:'none' }} />
          <input className="field-input pl-9" placeholder="Search by student or phone…" value={search} onChange={(e)=>setSearch(e.target.value)} />
        </div>
        <div className="flex gap-1.5 flex-wrap">
          {STATUS_OPTS.map(s=>(
            <Button key={s} variant={status===s?'primary':'ghost'} size="sm"
              solid={status===s}
              onClick={()=>setStatus(s)}>
              {s.charAt(0).toUpperCase()+s.slice(1)}
            </Button>
          ))}
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto mobile-card-table-wrap">
          <table className="data-table w-full sms-logs-table mobile-card-table">
            <thead>
              <tr>
                <th>Log ID</th>
                <SortableHeader label="Student" column="student" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Period" column="period" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <th>Recipient (masked)</th><th>Message Preview</th>
                <SortableHeader label="Status" column="status" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <th>Provider</th>
                <SortableHeader label="Date/Time" column="createdAt" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageLogs.map((l) => {
                const student = getStudent(l);
                const message = displayValue(l.message);
                const status = displayValue(l.status);
                return <Fragment key={l.id}>
                  <tr className="mobile-card-row">
                    <td data-label="Log ID" data-mobile-hidden="true"><span style={{ fontFamily:'JetBrains Mono', fontSize:'.75rem', color:'var(--text-muted)' }}>{displayValue(l.id)}</span></td>
                    <td data-label="Student">
                      <div style={{ fontWeight:600, fontSize:'.875rem' }}>{displayValue(student?.name)}</div>
                      <div className="sms-log-student-code" style={{ fontFamily:'JetBrains Mono', fontSize:'.7rem', color:'var(--text-muted)' }}>{displayValue(student?.studentCode || student?.code || l.studentId)}</div>
                    </td>
                    <td data-label="Period">{displayValue(l.period)}</td>
                    <td data-label="Recipient"><span style={{ fontFamily:'JetBrains Mono', fontSize:'.82rem', color:'var(--text-sub)' }}>{maskPhone(l.phone)}</span></td>
                    <td data-label="Message preview" style={{ maxWidth:'220px' }}>
                      <span style={{ fontSize:'.82rem', color:'var(--text-sub)' }} title={l.message || ''}>
                        {message.length > 60 ? `${message.slice(0, 60)}…` : message}
                      </span>
                    </td>
                    <td data-label="Status">
                      {status === '—'
                        ? <span className="text-muted">—</span>
                        : <span className={`badge badge-${status}`}>{status.charAt(0).toUpperCase() + status.slice(1)}</span>}
                    </td>
                    <td data-label="Provider" data-mobile-hidden="true" style={{ fontSize:'.82rem', color:'var(--text-sub)' }}>{displayValue(l.provider)}</td>
                    <td data-label="Date/time"><span style={{ fontFamily:'JetBrains Mono', fontSize:'.75rem', color:'var(--text-muted)' }}>{displayValue(l.createdAt)}</span></td>
                    <td data-label="Actions">
                      {l.status === 'failed' && (
                        <Button variant="outline" className="table-action--retry" size="sm" loading={retryingId === l.id} onClick={() => handleRetry(l)}>
                          <RotateCw size={12} /> Retry
                        </Button>
                      )}
                    </td>
                  </tr>
                  {retryErrors[l.id] && (
                    <tr key={`${l.id}-retry-error`}>
                      <td colSpan={9}><Alert type="error">{retryErrors[l.id]}</Alert></td>
                    </tr>
                  )}
                </Fragment>
              })}
              {!filtered.length && (
                <EmptyTableRow
                  colSpan={9}
                  icon={MessageSquare}
                  title={logs.length ? 'No SMS logs match your filters.' : 'No SMS logs yet.'}
                  subtitle={logs.length ? 'Try a different search or status.' : 'Scans and manual sends will appear here.'}
                />
              )}
            </tbody>
          </table>
        </div>
        <Pagination totalItems={sortedLogs.length} currentPage={currentPage} pageSize={PAGE_SIZE} onPageChange={setCurrentPage} itemLabel="SMS logs" />
      </div>
    </div>
  );
}
````

## src/pages/Students.jsx

**Program name:** Students
**Description:** Implements the students page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect, useMemo, useState } from 'react';
import { Download, Eye, IdCard, Pencil, Plus, Search, Trash2, UserX, Users } from 'lucide-react';
import Alert from '../components/Alert';
import Button from '../components/Button';
import { EmptyTableRow } from '../components/EmptyState';
import FormField from '../components/FormField';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';
import StudentIdCard from '../components/StudentIdCard';
import PageCover from '../components/PageCover';
import SortableHeader, { sortRows } from '../components/SortableHeader';
import { useData } from '../context/DataContext';
import { displayValue } from '../utils/display';
import { normalizePhilippinePhone } from '../utils/phone';

const STRANDS = ['All Strands', 'STEM', 'ABM', 'HUMSS', 'TVL', 'GAS'];
const PAGE_SIZE = 10;
const EMPTY_FORM = {
  lastName: '', firstName: '', middle: '', studentCode: '', strand: 'STEM',
  sectionId: '', section: '', adviser: '', parentName: '', parentPhone: '', relationship: 'Parent',
};

function nextStudentCode(studentCodes) {
  const prefix = `${new Date().getFullYear()}-`;
  const usedCodes = new Set([...studentCodes].map((code) => String(code || '').trim()));
  let sequence = 1;
  while (usedCodes.has(`${prefix}${String(sequence).padStart(4, '0')}`)) sequence += 1;
  return `${prefix}${String(sequence).padStart(4, '0')}`;
}

function splitStudentName(value) {
  const name = String(value || '').trim();
  if (name.includes(', ')) {
    const [lastName, remainder = ''] = name.split(', ');
    const middleMatch = remainder.match(/\s(\w)\.$/);
    return { lastName, firstName: remainder.replace(/\s\w\.$/, ''), middle: middleMatch?.[1] || '' };
  }
  const parts = name.split(/\s+/).filter(Boolean);
  return { lastName: parts.pop() || '', firstName: parts.join(' '), middle: '' };
}

function validate(form, existing) {
  const errors = {};
  const originalCode = existing ? existing.studentCode || existing.code || existing.id : '';
  if (!form.lastName.trim()) errors.lastName = 'Last name is required.';
  if (!form.firstName.trim()) errors.firstName = 'First name is required.';
  if (!form.studentCode.trim()) errors.studentCode = 'Student code is required.';
  if ((!existing || form.studentCode.trim() !== originalCode) && !/^\d{4}-\d{4}$/.test(form.studentCode.trim())) {
    errors.studentCode = 'Format: YYYY-NNNN (e.g. 2024-0001)';
  }
  if (!form.section) errors.section = 'Section is required.';
  const hasParentDetails = form.parentName.trim() || form.parentPhone.trim();
  if (hasParentDetails) {
    if (!form.parentName.trim()) errors.parentName = 'Parent or guardian name is required.';
    const normalizedPhone = normalizePhilippinePhone(form.parentPhone);
    if (!normalizedPhone) errors.parentPhone = 'Contact number is required.';
    if (normalizedPhone && !/^\+63\d{10}$/.test(normalizedPhone)) errors.parentPhone = 'Format: +63XXXXXXXXXX';
  }
  return errors;
}

function StudentModal({ onClose, onSave, existing, studentCodes, sections, advisers }) {
  const existingSection = existing
    ? sections.find((section) => section.id === existing.sectionId || section.name === existing.section)
    : null;
  const existingName = splitStudentName(existing?.name);
  const [form, setForm] = useState(existing ? {
    lastName: existingName.lastName,
    firstName: existingName.firstName,
    middle: existingName.middle,
    studentCode: existing.studentCode || existing.code || existing.id,
    strand: existing.strand || 'STEM',
    sectionId: existing.sectionId || existingSection?.id || '',
    section: existingSection?.name || existing.section || '',
    adviser: existing.adviser || '',
    parentName: existing.parentName || '',
    parentPhone: String(existing.parentPhone || '').replace(/•{3}/, '0000000'),
    relationship: existing.relationship || 'Parent',
  } : { ...EMPTY_FORM, studentCode: nextStudentCode(studentCodes) });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(existing?.photoUrl || '');

  const setField = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const handleBlur = (key) => {
    const fieldErrors = validate(form, existing);
    setErrors((current) => ({ ...current, [key]: fieldErrors[key] }));
  };

  const handleSave = async () => {
    const fieldErrors = validate(form, existing);
    if (Object.keys(fieldErrors).length) {
      setErrors(fieldErrors);
      return;
    }
    if (!existing && studentCodes.has(form.studentCode.trim())) {
      setErrors({ studentCode: 'This student code already exists.' });
      return;
    }

    setSaving(true);
    const namePartsUnchanged = existing
      && form.lastName === existingName.lastName
      && form.firstName === existingName.firstName
      && form.middle === existingName.middle;
    const name = namePartsUnchanged
      ? existing.name
      : `${form.lastName}, ${form.firstName}${form.middle ? ` ${form.middle}.` : ''}`;

    try {
      await onSave({
        ...(existing || {}),
        id: existing ? existing.id : form.studentCode.trim(),
        studentCode: form.studentCode.trim(),
        name,
        strand: form.strand,
        sectionId: form.sectionId,
        section: form.section,
        adviser: form.adviser || (existing ? existing.adviser || '' : advisers[0] || ''),
        active: existing ? existing.active !== false : true,
        parentPhone: normalizePhilippinePhone(form.parentPhone),
        parentName: form.parentName,
        ...(existing?.qrValue ? { qrValue: existing.qrValue } : {}),
        ...(existing?.qrUuid ? { qrUuid: existing.qrUuid } : {}),
      }, photoFile);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const input = (key, type = 'text', extra = {}) => (
    <input
      type={type}
      id={key}
      className={`field-input${errors[key] ? ' error' : ''}`}
      value={form[key]}
      onChange={(event) => setField(key, event.target.value)}
      onBlur={() => handleBlur(key)}
      {...extra}
    />
  );

  return (
    <Modal
      title={existing ? 'Edit Student Record' : 'Register New Student'}
      onClose={onClose}
      maxWidth="620px"
      className="student-form-modal"
      portal
      footer={(
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" loading={saving} onClick={handleSave}>
            {existing ? 'Update Student' : 'Register Student'}
          </Button>
        </>
      )}
    >
      <div className="modal-section">
        <div className="modal-section__label">Personal Information</div>
        <div className="student-form-grid student-form-grid--three">
          <FormField label="Last Name" required id="lastName" error={errors.lastName}>{input('lastName', 'text', { placeholder: 'Santos' })}</FormField>
          <FormField label="First Name" required id="firstName" error={errors.firstName}>{input('firstName', 'text', { placeholder: 'Maria' })}</FormField>
          <FormField label="Middle Initial" id="middle">{input('middle', 'text', { placeholder: 'L' })}</FormField>
        </div>
      </div>

      <div className="modal-section">
        <div className="modal-section__label">Enrollment</div>
        <div className="student-form-grid student-form-grid--two">
          <FormField label="Student Code" required id="studentCode" error={errors.studentCode} hint="Format: YYYY-NNNN">
            {input('studentCode', 'text', { placeholder: '2024-0001', style: { fontFamily: 'ui-monospace, monospace' }, readOnly: true })}
          </FormField>
          <FormField label="Strand" id="strand">
            <select id="strand" className="field-input" value={form.strand} onChange={(event) => setField('strand', event.target.value)}>
              {STRANDS.slice(1).map((strand) => <option key={strand}>{strand}</option>)}
            </select>
          </FormField>
          <FormField label="Section" required id="section" error={errors.section}>
            <select id="section" className={`field-input${errors.section ? ' error' : ''}`} value={form.sectionId}
              onChange={(event) => {
                const section = sections.find((item) => item.id === event.target.value);
                setForm((current) => ({ ...current, sectionId: event.target.value, section: section?.name || '' }));
              }}>
              <option value="">Select section...</option>
              {sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
            </select>
          </FormField>
          <FormField label="Adviser" id="adviser">
            <select id="adviser" className="field-input" value={form.adviser} onChange={(event) => setField('adviser', event.target.value)}>
              <option value="">Select adviser...</option>
              {advisers.map((adviser) => <option key={adviser}>{adviser}</option>)}
            </select>
          </FormField>
        </div>
      </div>

      <div className="modal-section">
        <div className="modal-section__label">Student Photo</div>
        <FormField hint="Optional. JPG or PNG, used on the student ID card.">
          <input type="file" accept="image/jpeg,image/png" className="field-input" onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setPhotoFile(file);
            setPhotoPreview(URL.createObjectURL(file));
          }} />
          {photoPreview && <img src={photoPreview} alt="Student preview" className="student-photo-preview" />}
        </FormField>
      </div>

      <div className="modal-section">
        <div className="modal-section__label">Parent / Guardian Contact</div>
        <p className="modal-section__hint">Optional. Add this later from the Parents page.</p>
        <div className="student-form-grid student-form-grid--two">
          <FormField label="Parent / Guardian Name" id="parentName" error={errors.parentName}>{input('parentName', 'text', { placeholder: 'Luisa Santos' })}</FormField>
          <FormField label="Relationship" id="relationship">
            <select id="relationship" className="field-input" value={form.relationship} onChange={(event) => setField('relationship', event.target.value)}>
              {['Parent', 'Guardian', 'Grandparent', 'Sibling', 'Other'].map((relationship) => <option key={relationship}>{relationship}</option>)}
            </select>
          </FormField>
        </div>
        <FormField label="Mobile Number" id="parentPhone" error={errors.parentPhone} hint="Philippine format: +63XXXXXXXXXX" className="student-phone-field">
          {input('parentPhone', 'tel', {
            placeholder: '09XXXXXXXXX or +639XXXXXXXXX',
            style: { fontFamily: 'ui-monospace, monospace' },
            onBlur: () => setField('parentPhone', normalizePhilippinePhone(form.parentPhone)),
          })}
        </FormField>
      </div>
    </Modal>
  );
}

function StudentDeleteModal({ student, onClose, onConfirm, loading, error }) {
  return (
    <Modal title="Delete Student" onClose={onClose} maxWidth="440px" portal
      footer={(
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={loading}>Cancel</Button>
          <Button variant="destructive" size="sm" loading={loading} onClick={onConfirm}>
            <Trash2 size={13} /> Delete Student
          </Button>
        </>
      )}>
      <div className="student-delete-confirmation">
        <p>Delete <strong>{student.name}</strong> ({student.studentCode || student.code || student.id})?</p>
        <p>Parent contact and active QR credentials will be removed. Attendance and SMS history will be kept.</p>
        {error && <Alert type="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

export default function Students() {
  const { students: liveStudents, sections, teachers, parentContacts, saveStudent, deleteStudent } = useData();
  const [students, setStudents] = useState([]);
  const [search, setSearch] = useState('');
  const [strand, setStrand] = useState('All Strands');
  const [sortColumn, setSortColumn] = useState('studentId');
  const [sortDirection, setSortDirection] = useState('asc');
  const [currentPage, setCurrentPage] = useState(1);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [success, setSuccess] = useState('');
  const [previewStudent, setPreviewStudent] = useState(null);
  const [exportIdWhenReady, setExportIdWhenReady] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);

  useEffect(() => setStudents(liveStudents), [liveStudents]);

  const adviserNames = teachers.map((teacher) => teacher.name).filter(Boolean);
  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const parentByStudentId = new Map(parentContacts.map((contact) => [contact.studentId, contact]));
  const studentCodes = useMemo(
    () => new Set(students.flatMap((student) => [student.id, student.studentCode, student.code].filter(Boolean))),
    [students],
  );
  const filtered = useMemo(() => students.filter((student) => {
    const query = search.trim().toLowerCase();
    const name = String(student.name || '').toLowerCase();
    const id = String(student.id || '').toLowerCase();
    return (!query || name.includes(query) || id.includes(query))
      && (strand === 'All Strands' || student.strand === strand);
  }), [students, search, strand]);

  useEffect(() => setCurrentPage(1), [search, strand]);

  const displayStudentId = (student) => {
    const source = student.studentCode || student.code;
    if (source) {
      const normalized = String(source).replace(/[^A-Za-z0-9-]/g, '').toUpperCase();
      return normalized.startsWith('LNHS-') ? normalized : `LNHS-${normalized}`;
    }
    return `LNHS-${String(student.id).replace(/[^A-Za-z0-9]/g, '').slice(0, 10).toUpperCase()}`;
  };

  const sortedStudents = useMemo(() => sortRows(filtered, sortColumn, sortDirection, (student, column) => {
    if (column === 'studentId') return displayStudentId(student);
    if (column === 'section') return student.section || sectionById.get(student.sectionId)?.name || '';
    if (column === 'status') return student.active ? 'Active' : 'Inactive';
    return student[column] || '';
  }), [filtered, sortColumn, sortDirection, sectionById]);
  const pageStudents = sortedStudents.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const changeSort = (column) => {
    if (sortColumn === column) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortColumn(column);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  const handleSave = async (data, photoFile) => {
    const updatedStudent = await saveStudent(data, photoFile);
    if (previewStudent?.id === updatedStudent.id) setPreviewStudent(updatedStudent);
    setSuccess(editing ? `${data.name} updated successfully.` : `${data.name} registered successfully.`);
    window.setTimeout(() => setSuccess(''), 4000);
  };

  const handlePreviewPhoto = async (photoFile) => {
    if (!previewStudent) return;
    const updatedStudent = await saveStudent(previewStudent, photoFile);
    setStudents((current) => current.map((student) => student.id === updatedStudent.id ? updatedStudent : student));
    setPreviewStudent(updatedStudent);
    setSuccess('Student photo saved to the live record.');
    window.setTimeout(() => setSuccess(''), 4000);
  };

  const handleIdExport = async (student) => {
    const exportStudent = {
      ...student,
      idCardGeneratedAt: student.idCardGeneratedAt || new Date().toISOString(),
      idCardQrValue: student.qrValue || student.qrUuid || student.studentCode || student.code || student.id,
    };
    try {
      await saveStudent(exportStudent);
      setSuccess('Student ID export recorded. The same QR credential will be reused.');
    } catch {
      setSuccess('Student ID is ready to export, but its export record could not be saved.');
    }
    window.setTimeout(() => setSuccess(''), 4000);
    return exportStudent;
  };

  const toggleActive = async (id) => {
    const student = students.find((item) => item.id === id);
    if (!student) return;
    await saveStudent({ ...student, active: !student.active });
    setSuccess(`${student.name} ${student.active ? 'deactivated' : 'activated'} successfully.`);
    window.setTimeout(() => setSuccess(''), 4000);
  };

  const confirmDelete = async () => {
    if (!deleting?.id) return;
    setDeleteLoading(true);
    setDeleteError('');
    try {
      await deleteStudent(deleting.id);
      setCurrentPage((current) => Math.min(current, Math.max(1, Math.ceil((filtered.length - 1) / PAGE_SIZE))));
      setSuccess(`${deleting.name} deleted. Attendance and SMS history were retained.`);
      setDeleting(null);
      window.setTimeout(() => setSuccess(''), 5000);
    } catch (error) {
      setDeleteError(error.message || 'Unable to delete student.');
    } finally {
      setDeleteLoading(false);
    }
  };

  return (
    <div className="animate-fade-in">
      {deleting && (
        <StudentDeleteModal
          student={deleting}
          onClose={() => { if (!deleteLoading) { setDeleting(null); setDeleteError(''); } }}
          onConfirm={confirmDelete}
          loading={deleteLoading}
          error={deleteError}
        />
      )}
      {previewStudent && (
        <Modal title="Student ID Preview" onClose={() => { setPreviewStudent(null); setExportIdWhenReady(false); }} maxWidth="1200px" className="student-id-preview-modal" portal>
          <StudentIdCard student={previewStudent} onPhotoUpload={handlePreviewPhoto}
            onPrint={() => { void handleIdExport(previewStudent); }}
            onExport={() => handleIdExport(previewStudent)}
            autoExportPdf={exportIdWhenReady}
            onAutoExportComplete={setExportIdWhenReady} />
        </Modal>
      )}

      {(showModal || editing) && (
        <StudentModal key={editing?.id || 'new-student'}
          onClose={() => { setShowModal(false); setEditing(null); }}
          onSave={handleSave} existing={editing} studentCodes={studentCodes}
          sections={sections.filter((section) => section.id && section.name)} advisers={adviserNames} />
      )}

      <PageCover
        eyebrow="Administrator Panel"
        title="Students"
        subtitle={`${students.length} registered · ${students.filter((student) => student.active).length} active`}
        actions={(
          <>
          <Button variant="ghost" size="sm" type="button" aria-label="Export students"><Download size={13} /> Export</Button>
          <Button variant="primary" size="sm" onClick={() => { setEditing(null); setShowModal(true); }}><Plus size={13} /> Add Student</Button>
          </>
        )}
      />

      {success && <Alert type="success" onClose={() => setSuccess('')} className="mb-4">{success}</Alert>}

      <div className="toolbar">
        <label className="toolbar__search">
          <Search size={14} aria-hidden="true" />
          <input className="toolbar__input" placeholder="Search by name or student ID..." value={search}
            onChange={(event) => setSearch(event.target.value)} aria-label="Search students by name or student ID" />
        </label>
        <select className="field-input toolbar__select" value={strand} onChange={(event) => setStrand(event.target.value)} aria-label="Filter by strand">
          {STRANDS.map((item) => <option key={item}>{item}</option>)}
        </select>
      </div>

      <div className="card students-table-card">
        <div className="overflow-x-auto">
          <table className="data-table students-table">
            <thead><tr>
              <SortableHeader label="Student ID" column="studentId" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
              <SortableHeader label="Name" column="name" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
              <SortableHeader label="Strand" column="strand" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
              <SortableHeader label="Section" column="section" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
              <th>Adviser</th><th>Parent Contact</th>
              <SortableHeader label="Status" column="status" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
              <th className="right">Actions</th>
            </tr></thead>
            <tbody>
              {pageStudents.map((student) => {
                const parent = parentByStudentId.get(student.id);
                return <tr key={student.id}>
                  <td className="mono students-table__id">{displayStudentId(student)}</td>
                  <td>
                    <span className="cell-name">{displayValue(student.name)}</span>
                    <span className="students-table__meta">
                      {[
                        student.strand,
                        student.section || sectionById.get(student.sectionId)?.name,
                        student.adviser || sectionById.get(student.sectionId)?.adviser,
                        parent?.parentPhone || student.parentPhone,
                      ].filter(Boolean).map(displayValue).join(' · ')}
                    </span>
                  </td>
                  <td><span className="pill-strand badge-strand" data-strand={student.strand}>{displayValue(student.strand)}</span></td>
                  <td>{displayValue(student.section || sectionById.get(student.sectionId)?.name)}</td>
                  <td>{displayValue(student.adviser || sectionById.get(student.sectionId)?.adviser)}</td>
                  <td className="mono students-table__phone">{displayValue(parent?.parentPhone || student.parentPhone)}</td>
                  <td><span className={`pill-status ${student.active ? 'pill-status--active' : 'pill-status--inactive'}`}>{student.active ? 'Active' : 'Inactive'}</span></td>
                  <td className="right"><div className="row-actions">
                    <Button variant="outline" className="table-action--edit" size="sm" onClick={() => setEditing({
                      ...student,
                      parentName: parent?.parentName || student.parentName || '',
                      parentPhone: parent?.parentPhone || student.parentPhone || '',
                    })} title="Edit student" aria-label={`Edit ${student.name || 'student'}`}><Pencil size={12} /> Edit</Button>
                    <Button variant="outline" className="table-action--preview" size="sm" onClick={() => setPreviewStudent(student)} title="Preview ID" aria-label={`Preview ID for ${student.name || 'student'}`}><Eye size={12} /> Preview ID</Button>
                    <Button variant="outline" className="table-action--export" size="sm" onClick={() => {
                      const exportStudent = { ...student, idCardGeneratedAt: new Date().toISOString() };
                      setPreviewStudent(exportStudent);
                      setExportIdWhenReady(true);
                    }} title="Export ID" aria-label={`Export ID for ${student.name || 'student'}`}><IdCard size={12} /> Export ID</Button>
                    <Button variant="outline" className={student.active ? 'table-action--delete' : 'table-action--approve'} size="sm" onClick={() => toggleActive(student.id)}
                      title={student.active ? 'Deactivate' : 'Activate'} aria-label={`${student.active ? 'Deactivate' : 'Activate'} ${student.name || 'student'}`}>
                      <UserX size={12} /> {student.active ? 'Deactivate' : 'Activate'}
                    </Button>
                    <Button variant="outline" className="table-action--delete students-table__delete" size="sm"
                      onClick={() => { setDeleteError(''); setDeleting(student); }}
                      title="Permanently delete student" aria-label={`Delete ${student.name || 'student'}`}>
                      <Trash2 size={12} />
                    </Button>
                  </div></td>
                </tr>;
              })}
              {!filtered.length && (
                <EmptyTableRow
                  colSpan={8}
                  icon={Users}
                  title={students.length ? 'No students match these filters.' : 'No students yet.'}
                  subtitle={students.length ? 'Try changing the search or strand filter.' : 'Add a student to get started.'}
                />
              )}
            </tbody>
          </table>
        </div>
        <Pagination totalItems={sortedStudents.length} currentPage={currentPage} pageSize={PAGE_SIZE} onPageChange={setCurrentPage} itemLabel="students" />
      </div>
    </div>
  );
}
````

## src/pages/TeacherPortal.jsx

**Program name:** TeacherPortal
**Description:** Implements the teacher portal page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useEffect, useState } from 'react';
import { BookOpen, RefreshCw, Users } from 'lucide-react';
import Alert from '../components/Alert';
import Button from '../components/Button';
import { useAuth } from '../context/AuthContext';
import { staffApiGet } from '../context/DataContext';

const EMPTY_DATA = { sections: [], students: [], todayBySection: {} };

export default function TeacherPortal() {
  const { user } = useAuth();
  const [data, setData] = useState(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;

    async function loadTeacherData() {
      setLoading(true);
      setError('');
      try {
        const [sectionResult, studentResult] = await Promise.all([
          staffApiGet('/teacher/sections'),
          staffApiGet('/students'),
        ]);
        const sections = sectionResult.sections || [];
        const dailyResults = await Promise.all(sections.map(async (section) => [
          section.id,
          await staffApiGet(`/attendance/section/${encodeURIComponent(section.id)}/today`),
        ]));

        if (!active) return;
        setData({
          sections,
          students: studentResult.students || [],
          todayBySection: Object.fromEntries(dailyResults),
        });
      } catch (requestError) {
        if (active) setError(requestError.message || 'Unable to load your classes.');
      } finally {
        if (active) setLoading(false);
      }
    }

    loadTeacherData();
    return () => { active = false; };
  }, [user?.uid, refreshKey]);

  const attendanceByStudent = new Map();
  Object.values(data.todayBySection).forEach((daily) => {
    (daily.attendance || []).forEach((record) => attendanceByStudent.set(record.studentId, record.status));
  });

  const presentToday = Object.values(data.todayBySection).reduce((total, daily) => total + (daily.present || 0), 0);
  const lateToday = Object.values(data.todayBySection).reduce((total, daily) => total + (daily.late || 0), 0);

  return (
    <div className="animate-fade-in">
      <div className="flex items-start justify-between gap-4 mb-5 flex-wrap">
        <div>
          <h1 className="page-title">My Classes</h1>
          <p className="page-sub">Assigned sections and today&apos;s attendance.</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading}>
          <RefreshCw size={13} /> Refresh
        </Button>
      </div>

      {error && <Alert type="error" className="mb-4">{error}</Alert>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        <div className="card p-3 flex items-center gap-3">
          <BookOpen size={18} aria-hidden="true" />
          <div><div className="text-sm text-muted">Assigned sections</div><strong>{loading ? '—' : data.sections.length}</strong></div>
        </div>
        <div className="card p-3 flex items-center gap-3">
          <Users size={18} aria-hidden="true" />
          <div><div className="text-sm text-muted">Students</div><strong>{loading ? '—' : data.students.length}</strong></div>
        </div>
        <div className="card p-3">
          <div className="text-sm text-muted">Present / late today</div>
          <strong>{loading ? '—' : `${presentToday} / ${lateToday}`}</strong>
        </div>
      </div>

      {loading ? (
        <div className="card p-4 text-muted">Loading your classes…</div>
      ) : data.sections.length === 0 ? (
        <div className="card p-4 text-muted">No sections are assigned to your teacher account.</div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mb-4">
            {data.sections.map((section) => {
              const daily = data.todayBySection[section.id] || {};
              const grade = String(section.grade || '').trim();
              const room = String(section.room || '').trim();
              const gradeLabel = grade ? (/^grade\b/i.test(grade) ? grade : `Grade ${grade}`) : '';
              const roomLabel = room ? (/^room\b/i.test(room) ? room : `Room ${room}`) : '';
              const sectionDetails = [gradeLabel, section.strand, roomLabel].filter(Boolean).join(' · ');
              const studentsInSection = data.students.filter((student) => {
                const assignedSection = student.sectionId || student.section;
                return assignedSection === section.id || assignedSection === section.name;
              });
              return (
                <section key={section.id} className="card p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold">{section.name || 'Assigned section'}</h2>
                      <p className="text-sm text-muted">{sectionDetails}</p>
                    </div>
                    <span className="text-sm text-muted">{studentsInSection.length} students</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-4 text-center">
                    <div><strong>{daily.present || 0}</strong><div className="text-xs text-muted">Present</div></div>
                    <div><strong>{daily.late || 0}</strong><div className="text-xs text-muted">Late</div></div>
                    <div><strong>{daily.absent || 0}</strong><div className="text-xs text-muted">Absent</div></div>
                  </div>
                </section>
              );
            })}
          </div>

          <section className="card overflow-hidden">
            <div className="card-header"><strong>Assigned students</strong></div>
            {data.students.length === 0 ? (
              <div className="p-4 text-muted">No students are currently enrolled in your assigned sections.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="data-table w-full">
                  <thead><tr><th>Student</th><th>Student No.</th><th>Section</th><th>Today</th></tr></thead>
                  <tbody>
                    {data.students.map((student) => (
                      <tr key={student.id}>
                        <td>{student.name || 'Student'}</td>
                        <td>{student.studentCode || student.code || student.id}</td>
                        <td>{student.section || data.sections.find((section) => section.id === student.sectionId)?.name || '—'}</td>
                        <td>{attendanceByStudent.get(student.id) || 'Not recorded'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
````

## src/pages/Teachers.jsx

**Program name:** Teachers
**Description:** Implements the teachers page and its user-facing system workflow.
**Called by:** `src/App.jsx`
**Tables used:** No direct database collection calls in this module; data is accessed through application contexts and/or backend API endpoints.

```` jsx
import { useState, useEffect } from 'react';
import { Search, Plus, Pencil, CheckCircle, Trash2, Users } from 'lucide-react';
import Button from '../components/Button';
import { EmptyTableRow } from '../components/EmptyState';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';
import FormField from '../components/FormField';
import Alert from '../components/Alert';
import PageCover from '../components/PageCover';
import SortableHeader, { sortRows } from '../components/SortableHeader';
import { useData } from '../context/DataContext';
import { displayValue } from '../utils/display';

function emailValid(v) { return /^[^\s@]+@lnhs\.edu\.ph$/i.test(v.trim()); }
const PAGE_SIZE = 10;

function TeacherModal({ onClose, onSave, existing, sections }) {
  const [form, setForm] = useState(existing ? {
    id: existing.id, uid: existing.uid,
    name: existing.name, email: existing.email, strand: existing.strand,
    sectionId: existing.sectionId || '', approved: existing.approved, password: '', confirmPassword: '',
  } : { name: '', email: '', strand: 'STEM', sectionId: '', approved: true, password: '', confirmPassword: '' });
  const [errs, setErrs]     = useState({});
  const [saving, setSaving] = useState(false);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const validate = () => {
    const e = {};
    if (!form.name.trim())         e.name  = 'Full name is required.';
    if ((!existing || form.email.trim().toLowerCase() !== existing.email.trim().toLowerCase()) && !emailValid(form.email)) {
      e.email = 'Must be a valid @lnhs.edu.ph address.';
    }
    if (!existing && form.password.length < 6) e.password = 'Password must be at least 6 characters.';
    if (form.password && form.password !== form.confirmPassword) e.confirmPassword = 'Passwords do not match.';
    return e;
  };

  const handleSave = async () => {
    const e = validate();
    if (Object.keys(e).length) { setErrs(e); return; }
    setSaving(true);
    await onSave({ ...form, id: existing?.id, uid: existing?.uid });
    setSaving(false);
    onClose();
  };

  return (
    <Modal title={existing ? 'Edit Teacher Account' : 'Add Teacher Account'} onClose={onClose} maxWidth="480px" portal
      footer={<>
        <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
        <Button variant="primary" size="sm" loading={saving} onClick={handleSave}>
          {existing ? 'Save Changes' : 'Create Account'}
        </Button>
      </>}>
      <div className="space-y-4">
        <FormField label="Full Name" required id="name" error={errs.name}>
          <input id="name" className={`field-input${errs.name?' error':''}`} placeholder="Juan dela Cruz"
            value={form.name} onChange={(e)=>set('name',e.target.value)} onBlur={()=>setErrs(p=>({...p,name:validate().name}))} />
        </FormField>
        <FormField label="School Email" required id="email" error={errs.email} hint="Must end in @lnhs.edu.ph">
          <input id="email" type="email" className={`field-input${errs.email?' error':''}`} placeholder="j.delacruz@lnhs.edu.ph"
            value={form.email} onChange={(e)=>set('email',e.target.value)} onBlur={()=>setErrs(p=>({...p,email:validate().email}))} disabled={!!existing} />
        </FormField>
        {(!existing || existing.uid) && (
          <div className="grid grid-cols-2 gap-3">
            <FormField label={existing ? 'New Password (optional)' : 'Password'} required={!existing} id="teacher-password" error={errs.password} hint="At least 6 characters. Stored securely in Firebase Authentication.">
              <input id="teacher-password" type="password" className={`field-input${errs.password?' error':''}`} value={form.password} onChange={(e)=>set('password',e.target.value)} autoComplete="new-password" />
            </FormField>
            <FormField label="Confirm Password" required={!existing} id="teacher-confirm-password" error={errs.confirmPassword}>
              <input id="teacher-confirm-password" type="password" className={`field-input${errs.confirmPassword?' error':''}`} value={form.confirmPassword} onChange={(e)=>set('confirmPassword',e.target.value)} autoComplete="new-password" />
            </FormField>
          </div>
        )}
        <FormField label="Strand" id="strand">
          <select id="strand" className="field-input" value={form.strand} onChange={(e)=>set('strand',e.target.value)}>
            {['STEM','ABM','HUMSS','TVL','GAS'].map(s=><option key={s}>{s}</option>)}
          </select>
        </FormField>
        <FormField label="Assigned Section" id="teacher-section">
          <select id="teacher-section" className="field-input" value={form.sectionId} onChange={(e)=>set('sectionId',e.target.value)}>
            <option value="">No section assigned</option>
            {sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
          </select>
        </FormField>
        <div className="flex items-center gap-3">
          <input type="checkbox" id="approved" checked={form.approved}
            onChange={(e)=>set('approved',e.target.checked)} style={{ accentColor: 'var(--navy-800)', width:16, height:16 }} />
          <label htmlFor="approved" style={{ fontFamily:'Work Sans', fontWeight:600, fontSize:'.875rem', color:'var(--text-primary)', cursor:'pointer' }}>
            Mark as approved immediately
          </label>
        </div>
        {!existing && (
          <Alert type="warn">
            A Firebase Authentication account will be created with this password. Passwords are never stored in Firestore.
          </Alert>
        )}
      </div>
    </Modal>
  );
}

function TeacherDeleteModal({ teacher, onClose, onConfirm, loading, error }) {
  return (
    <Modal title="Delete Teacher" onClose={onClose} maxWidth="420px" portal
      footer={<>
        <Button variant="ghost" size="sm" onClick={onClose} disabled={loading}>Cancel</Button>
        <Button variant="destructive" size="sm" loading={loading} onClick={onConfirm}>
          <Trash2 size={13} /> Delete
        </Button>
      </>}>
      <div className="space-y-3">
        <p>Delete {teacher.name}? This cannot be undone.</p>
        {error && <Alert type="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

export default function Teachers() {
  const { teachers: liveTeachers, sections, saveTeacher, deleteTeacher } = useData();
  const [teachers, setTeachers]   = useState([]);
  const [search, setSearch]       = useState('');
  const [sortColumn, setSortColumn] = useState('name');
  const [sortDirection, setSortDirection] = useState('asc');
  const [currentPage, setCurrentPage] = useState(1);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing]     = useState(null);
  const [success, setSuccess]     = useState('');
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);

  useEffect(() => setTeachers(liveTeachers), [liveTeachers]);

  const filtered = teachers.filter((t) => {
    const q = search.toLowerCase();
    return !q || t.name.toLowerCase().includes(q) || t.email.toLowerCase().includes(q);
  });
  useEffect(() => setCurrentPage(1), [search]);
  const sectionNameById = new Map(sections.map((section) => [section.id, section.name]));
  const sortedTeachers = sortRows(filtered, sortColumn, sortDirection);
  const pageTeachers = sortedTeachers.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const changeSort = (column) => {
    if (sortColumn === column) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortColumn(column);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  const handleSave = async (data) => {
    await saveTeacher(data);
    setSuccess(`${data.name} ${editing?'updated':'created'} successfully.`);
    setTimeout(() => setSuccess(''), 4000);
  };

  const approve = async (teacherId) => {
    const teacher = teachers.find((item) => (item.uid || item.id) === teacherId);
    if (!teacher) return;
    await saveTeacher({ ...teacher, approved: true });
    setSuccess(teacher.uid
      ? 'Teacher approved. Role claims will be assigned by the backend.'
      : 'Teacher record approved. No Firebase Auth account is linked.');
    setTimeout(() => setSuccess(''), 4000);
  };

  const requestDelete = (teacher) => {
    const teacherIds = new Set([teacher.id, teacher.uid].filter(Boolean).map(String));
    const assignedSections = new Set([
      teacher.sectionId,
      ...(Array.isArray(teacher.sections) ? teacher.sections : []),
    ].filter(Boolean).map(String));
    const advisedSections = sections.filter((section) => {
      return assignedSections.has(section.id)
        || assignedSections.has(section.name);
    });
    if (advisedSections.length) {
      setDeleteError(`Cannot delete: teacher is still assigned to ${advisedSections.map((section) => section.name).join(', ')}. Set the section to “No section assigned” and save first.`);
      return;
    }
    if (!teacher.id && !teacher.uid) {
      setDeleteError('Cannot delete: teacher record has no document ID.');
      return;
    }
    setDeleteError('');
    setDeleting(teacher);
  };

  const confirmDelete = async () => {
    const teacherId = deleting?.id || deleting?.uid;
    if (!teacherId) return;
    setDeleteLoading(true);
    setDeleteError('');
    try {
      await deleteTeacher(teacherId);
      setTeachers((current) => current.filter((teacher) => teacher.id !== deleting.id && teacher.uid !== deleting.uid));
      setSuccess(`${deleting.name} deleted successfully.`);
      setTimeout(() => setSuccess(''), 4000);
      setDeleting(null);
    } catch (error) {
      setDeleteError(error.message || 'Unable to delete teacher.');
    } finally {
      setDeleteLoading(false);
    }
  };

  return (
    <div className="animate-fade-in">
      {deleting && (
        <TeacherDeleteModal
          teacher={deleting}
          onClose={() => { if (!deleteLoading) { setDeleting(null); setDeleteError(''); } }}
          onConfirm={confirmDelete}
          loading={deleteLoading}
          error={deleteError}
        />
      )}
      {(showModal || editing) && (
        <TeacherModal
          key={editing?.id || editing?.uid || 'new-teacher'}
          onClose={() => { setShowModal(false); setEditing(null); }}
          onSave={handleSave}
          existing={editing}
          sections={sections}
        />
      )}

      <PageCover
        eyebrow="Administrator Panel"
        title="Teachers"
        subtitle={`${teachers.length} accounts · ${teachers.filter(t=>t.approved).length} approved`}
        actions={<Button variant="primary" size="sm" onClick={() => { setEditing(null); setShowModal(true); }}><Plus size={13} /> Add Teacher</Button>}
      />

      {success && <Alert type="success" onClose={() => setSuccess('')} className="mb-4">{success}</Alert>}
      {deleteError && !deleting && <Alert type="error" onClose={() => setDeleteError('')} className="mb-4">{deleteError}</Alert>}

      <div className="relative mb-4" style={{ maxWidth: '340px' }}>
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color:'var(--text-muted)', pointerEvents:'none' }} />
        <input className="field-input pl-9" placeholder="Search by name or email…" value={search} onChange={(e)=>setSearch(e.target.value)} />
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto mobile-card-table-wrap">
          <table className="data-table w-full teachers-table mobile-card-table">
            <thead>
              <tr>
                <SortableHeader label="Name" column="name" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Email" column="email" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <SortableHeader label="Strand" column="strand" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <th>Assigned Sections</th>
                <SortableHeader label="Approval" column="approved" sortColumn={sortColumn} sortDirection={sortDirection} onSort={changeSort} />
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageTeachers.map((t) => {
                const assignedSections = (t.sections || (t.sectionId ? [t.sectionId] : []))
                  .map((section) => displayValue(sectionNameById.get(section) || section));
                return <tr key={t.uid || t.id} className="mobile-card-row">
                  <td data-label="Name">
                    <div style={{ fontWeight:600, color:'var(--text-main)' }}>{displayValue(t.name)}</div>
                    <div className="teacher-row-id" style={{ fontFamily:'JetBrains Mono', fontSize:'.7rem', color:'var(--text-muted)' }}>{displayValue(t.uid || t.id)}</div>
                  </td>
                  <td data-label="Email" style={{ fontFamily:'JetBrains Mono', fontSize:'.8rem', color:'var(--text-sub)' }}>{displayValue(String(t.email || '').toLowerCase())}</td>
                  <td data-label="Strand"><span className="pill-strand" data-strand={t.strand}>{displayValue(t.strand)}</span></td>
                  <td data-label="Assigned sections">
                    <div className="flex flex-wrap gap-1">
                      {assignedSections.length ? assignedSections.map((section) => (
                        <span key={section} style={{ fontSize:'.74rem', background:'#f0f4f8', color:'var(--text-sub)', border:'1px solid var(--border)', borderRadius:'3px', padding:'1px 6px' }}>
                          {section}
                        </span>
                      )) : <span className="text-muted">—</span>}
                    </div>
                  </td>
                  <td data-label="Approval">
                    <span className={`pill-status ${t.approved ? 'pill-status--approved' : 'pill-status--pending'}`}>
                      {t.approved ? 'Approved' : 'Pending'}
                    </span>
                  </td>
                  <td data-label="Actions">
                    <div className="row-actions">
                      <Button variant="outline" className="table-action--edit" size="sm" onClick={() => setEditing(t)} title="Edit teacher" aria-label={`Edit ${t.name || 'teacher'}`}>
                        <Pencil size={12} /> Edit
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="table-action--delete"
                        onClick={() => requestDelete(t)}
                        title="Delete teacher"
                        aria-label={`Delete ${t.name || 'teacher'}`}
                      >
                        <Trash2 size={12} /> Delete
                      </Button>
                      {!t.approved && (
                        <Button variant="outline" className="table-action--approve" size="sm" onClick={() => approve(t.uid || t.id)} title="Approve teacher" aria-label={`Approve ${t.name || 'teacher'}`}>
                          <CheckCircle size={12} /> Approve
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>;
              })}
              {!filtered.length && (
                <EmptyTableRow
                  colSpan={6}
                  icon={Users}
                  title={teachers.length ? 'No teachers match your search.' : 'No teachers yet.'}
                  subtitle={teachers.length ? 'Try another name or email.' : 'Register a teacher account to get started.'}
                />
              )}
            </tbody>
          </table>
        </div>
        <Pagination totalItems={sortedTeachers.length} currentPage={currentPage} pageSize={PAGE_SIZE} onPageChange={setCurrentPage} itemLabel="teachers" />
      </div>
    </div>
  );
}
````

## src/styles/tokens.css

**Program name:** tokens
**Description:** Defines presentation styles for tokens.
**Called by:** `src/index.css`
**Tables used:** None directly referenced.

```` css
:root {
  --navy-900: #0a1628;
  --navy-800: #14233d;
  --navy-700: #1a3050;
  --navy-600: #234065;
  --navy-500: #2f5080;
  --navy-400: #3d6096;

  --bg: #f0f2f6;
  --surface: #ffffff;
  --surface-alt: #f7f9fc;
  --border: #e2e6ed;
  --border-light: #f0f2f6;
  --border-strong: #c8d4e2;

  --text-primary: #0a1628;
  --text-secondary: #1a2634;
  --text-muted: #5a6f8a;
  --text-light: #7a94b8;

  --positive: #1a6b66;
  --positive-bg: #e0f0ed;
  --positive-border: #b8dcd7;

  --warning: #9e7a3a;
  --warning-bg: #f5ede0;
  --warning-border: #e6d4b8;

  --danger: #b84a42;
  --danger-bg: #f5e8e6;
  --danger-border: #e6c4c0;

  --info: #1a3050;
  --info-bg: #e4eaf3;
  --info-border: #c4d0e0;

  --neutral: #5a6f8a;
  --neutral-bg: #eef0f3;

  --font: 'Work Sans', 'Segoe UI', sans-serif;
  --font-display: Georgia, 'Times New Roman', serif;
  --fs-xs: 12px;
  --fs-sm: 13px;
  --fs-base: 14px;
  --fs-md: 15px;
  --fs-lg: 17px;
  --fs-xl: 21px;
  --fs-2xl: 27px;

  --sp-xs: 4px;
  --sp-sm: 8px;
  --sp-md: 12px;
  --sp-lg: 16px;
  --sp-xl: 20px;
  --sp-2xl: 24px;
  --sp-3xl: 32px;

  --r-sm: 4px;
  --r-md: 6px;
  --r-lg: 8px;

  --navy-950: var(--navy-900);
  --navy-200: var(--info-border);
  --navy-100: var(--info-bg);
  --navy-50: #f4f6f9;
  --gold-700: var(--warning);
  --gold-600: var(--warning);
  --gold-500: var(--warning);
  --gold-400: #b99557;
  --gold-100: var(--warning-bg);
  --gold-50: #faf7f1;
  --green-700: var(--positive);
  --green-600: var(--positive);
  --green-100: var(--positive-bg);
  --green-50: #f3f8f7;
  --red-700: var(--danger);
  --red-600: var(--danger);
  --red-100: var(--danger-bg);
  --red-50: #fbf5f4;
  --amber-700: var(--warning);
  --amber-600: var(--warning);
  --amber-100: var(--warning-bg);
  --amber-50: #faf7f1;
  --info-700: var(--info);
  --info-100: var(--info-bg);

  --bg-page: var(--bg);
  --bg-card: var(--surface);
  --bg-hover: var(--surface-alt);
  --bg-sunken: var(--neutral-bg);
  --header-bg: var(--navy-900);
  --sidebar-bg: var(--navy-900);
  --text-main: var(--text-primary);
  --text-sub: var(--text-secondary);
  --text-invert: #ffffff;
  --border-subtle: var(--border-light);
  --radius-sm: var(--r-sm);
  --radius: var(--r-md);
  --radius-lg: var(--r-lg);
  --shadow-menu: 0 8px 24px rgba(10, 22, 40, .12);
  --shadow-modal: 0 16px 48px rgba(10, 22, 40, .18);
}

/* ============================================================
   DARK THEME OVERRIDES
   Applied when ThemeContext sets <html data-theme="dark">.
   Shell (sidebar + topbar) stays navy for LNHS identity.
   Content surfaces flip to dark neutral tones.
   ============================================================ */
html[data-theme='dark'] {
  /* Content surfaces */
  --bg: #0d1726;
  --surface: #131f30;
  --surface-alt: #182739;
  --bg-page: #0d1726;
  --bg-card: #131f30;
  --bg-hover: #182739;
  --bg-sunken: #0a1220;

  /* Borders */
  --border: #1f3148;
  --border-light: #182739;
  --border-strong: #2a4060;
  --border-subtle: #182739;

  /* Text */
  --text-primary: #e8f0ff;
  --text-secondary: #c8d6e8;
  --text-muted: #8aacd4;
  --text-light: #5a7a9e;
  --text-main: #e8f0ff;
  --text-sub: #c8d6e8;
  --text-invert: #0a1628;

  /* Shell — keep navy identity intact */
  --header-bg: var(--navy-900);
  --sidebar-bg: var(--navy-900);

  /* Status surfaces — slightly deeper for dark mode */
  --positive-bg: #14332f;
  --positive-border: #1a4a44;
  --warning-bg: #3a2f1e;
  --warning-border: #4a3a24;
  --danger-bg: #3a1f1d;
  --danger-border: #4a2a27;
  --info-bg: #1a2a44;
  --info-border: #243a5a;
  --neutral-bg: #1a2332;
  --positive: #75c9aa;
  --warning: #f0c674;
  --danger: #ff9188;
  --info: #a8c9ef;
  --neutral: #b7c5d5;
  --text-light: #9bb2cc;

  /* Neutral scale aliases used by some components */
  --navy-50: #182739;
  --navy-100: #1f3148;
  --navy-200: #2a4060;
}
````

## src/utils/csvExport.js

**Program name:** csvExport
**Description:** Provides reusable csv export helper functions.
**Called by:** `src/pages/Attendance.jsx`, `src/pages/Reports.jsx`
**Tables used:** None directly referenced.

```` javascript
export function serializeCsv(rows) {
  const escapeCell = (value) => {
    const text = String(value ?? '');
    const safeText = /^[\t\r ]*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safeText.replaceAll('"', '""')}"`;
  };

  return `\uFEFF${rows.map((row) => row.map(escapeCell).join(',')).join('\r\n')}`;
}

export function downloadCsv(rows, filename) {
  const blob = new Blob([serializeCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
````

## src/utils/display.js

**Program name:** display
**Description:** Provides reusable display helper functions.
**Called by:** `src/pages/AuditLogs.jsx`, `src/pages/Parents.jsx`, `src/pages/Sections.jsx`, `src/pages/SmsLogs.jsx`, `src/pages/Students.jsx`, `src/pages/Teachers.jsx`
**Tables used:** None directly referenced.

```` javascript
export function displayValue(value) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return !trimmed || trimmed.toLowerCase() === 'n/a' ? '—' : value;
  }
  return value;
}
````

## src/utils/offlineAttendance.js

**Program name:** offlineAttendance
**Description:** Provides reusable offline attendance helper functions.
**Called by:** `src/context/DataContext.jsx`, `src/pages/Scanner.jsx`
**Tables used:** None directly referenced.

```` javascript
const STORAGE_PREFIX = 'lnhs-attendance:offline:v1:';
export const OFFLINE_ATTENDANCE_QUEUE_EVENT = 'school-app:offline-attendance-queue';
export const OFFLINE_ATTENDANCE_SYNCED_EVENT = 'school-app:offline-attendance-synced';
const VALID_PERIODS = new Set(['AM-1', 'AM-2', 'PM-1', 'PM-2']);

function storageKey(uid) {
  if (!uid) throw new Error('An authenticated user is required for offline attendance.');
  return `${STORAGE_PREFIX}${uid}`;
}

function notifyQueueChanged(uid, count) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_ATTENDANCE_QUEUE_EVENT, { detail: { uid, count } }));
  }
}

export function readOfflineAttendance(uid) {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const stored = window.localStorage.getItem(storageKey(uid));
    const parsed = stored ? JSON.parse(stored) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item
      && typeof item.eventId === 'string'
      && typeof item.studentId === 'string'
      && VALID_PERIODS.has(item.period)
      && typeof item.date === 'string'
      && typeof item.time === 'string'
      && typeof item.scannedAt === 'string'
      && !Number.isNaN(Date.parse(item.scannedAt)));
  } catch {
    return [];
  }
}

export function enqueueOfflineAttendance(uid, event) {
  const queue = readOfflineAttendance(uid);
  const existing = queue.find((item) => item.eventId === event.eventId);
  if (existing) return queue;

  const nextQueue = [...queue, event];
  window.localStorage.setItem(storageKey(uid), JSON.stringify(nextQueue));
  notifyQueueChanged(uid, nextQueue.length);
  return nextQueue;
}

export function removeOfflineAttendance(uid, eventId) {
  const nextQueue = readOfflineAttendance(uid).filter((item) => item.eventId !== eventId);
  window.localStorage.setItem(storageKey(uid), JSON.stringify(nextQueue));
  notifyQueueChanged(uid, nextQueue.length);
  return nextQueue;
}
````

## src/utils/phone.js

**Program name:** phone
**Description:** Provides reusable phone helper functions.
**Called by:** `src/context/DataContext.jsx`, `src/pages/Parents.jsx`, `src/pages/Students.jsx`
**Tables used:** None directly referenced.

```` javascript
export function normalizePhilippinePhone(value) {
  const compact = String(value || '').trim().replace(/[^\d+]/g, '');
  if (compact.startsWith('+63') && compact.length === 13) return compact;
  if (compact.startsWith('63') && compact.length === 12) return `+${compact}`;
  if (compact.startsWith('09') && compact.length === 11) return `+63${compact.slice(1)}`;
  if (compact.startsWith('9') && compact.length === 10) return `+63${compact}`;
  return compact;
}
````

## src/vite-env.d.ts

**Program name:** vite-env.d
**Description:** Declares Vite client types used by the frontend TypeScript toolchain.
**Called by:** No direct in-workspace importer detected (entry point or standalone module).
**Tables used:** None directly referenced.

```` typescript
/// <reference types="vite/client" />
````

## vite.config.ts

**Program name:** vite.config
**Description:** Configures Vite, the React plugin, and frontend build behavior.
**Called by:** Vite build/dev tooling
**Tables used:** None directly referenced.

```` typescript
import { defineConfig, type HtmlTagDescriptor, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

import siteConfiguration from './.figma/make/site.json'

// Vite config — https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // .figma/make/deploy-preview passes `--mode development` for cached-preview builds.
  const emitSourcemaps = mode === 'development'

  return {
    base: process.env.FIGMA_PUBLIC_URL ? `${process.env.FIGMA_PUBLIC_URL}/` : '/',
    build: {
      sourcemap: emitSourcemaps ? 'inline' : false,
      minify: !emitSourcemaps,
    },
    plugins: [
      react(),
      tailwindcss(),
      figmaSiteConfiguration(siteConfiguration),
      figmaErrorOverlayReplay(),
      figmaReactRefreshBoundaryFallback(),
      figmaMakeKitPlugin({ storiesGlob: '/src/**/*.stories.{ts,tsx,js,jsx}' }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      host: process.env.FIGMA_DEV_SERVER_HOST || '0.0.0.0',
      port: parseInt(process.env.PORT || '8443'),
      strictPort: true,
      watch: {
        ignored: [
          '**/.figma/**',
],
      },
    },
    preview: {
      host: process.env.FIGMA_DEV_SERVER_HOST || '0.0.0.0',
      port: parseInt(process.env.PORT || '8443'),
    },
  }
})

type FigmaSiteConfiguration = {
  title?: string
  description?: string
  language?: string
  robots?: {
    index?: boolean
  }
  icons?: {
    icon?: string
  }
  openGraph?: {
    image?: string
  }
  analytics?: {
    googleAnalyticsId?: string
  }
  customScripts?: {
    headStart?: string
    headEnd?: string
    bodyStart?: string
    bodyEnd?: string
  }
  accessibility?: {
    addBypassLinks?: boolean
  }
}

/** Applies /.figma/make/site.json to the generated document shell. */
function figmaSiteConfiguration(config: FigmaSiteConfiguration): Plugin {
  function sanitizeHtmlValue(value: string | undefined): string {
    return value?.replace(/[^a-zA-Z0-9_-]/g, '') || ''
  }
  function escapeHtmlText(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  }
  function replaceHtmlCommentSlot(html: string, slotName: string, content: string): string {
    return html.replace(`<!-- ${slotName} -->`, content)
  }

  const title = config.title ?? "Figma Make App"
  const description = config.description ?? ''
  const favicon = config.icons?.icon ?? ''
  const socialImage = config.openGraph?.image ?? ''
  const language = sanitizeHtmlValue(config.language) || 'en'
  const googleAnalyticsId = sanitizeHtmlValue(config.analytics?.googleAnalyticsId)
  const headStart = config.customScripts?.headStart ?? ''
  const headEnd = config.customScripts?.headEnd ?? ''
  const bodyStart = config.customScripts?.bodyStart ?? ''
  const bodyEnd = config.customScripts?.bodyEnd ?? ''
  const robotsTxt = config.robots?.index === false ? 'User-agent: *\nDisallow: /\n' : ''

  return {
    name: 'figma-site-configuration',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!robotsTxt || req.url?.split('?')[0] !== '/robots.txt') return next()

        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.end(robotsTxt)
      })
    },
    generateBundle() {
      if (!robotsTxt) return

      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: robotsTxt,
      })
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        let result = html
        result = replaceHtmlCommentSlot(result, 'figma:lang', language)
        result = replaceHtmlCommentSlot(result, 'figma:title', escapeHtmlText(title))
        result = replaceHtmlCommentSlot(result, 'figma:head-start', headStart)
        result = replaceHtmlCommentSlot(result, 'figma:head-end', headEnd)
        result = replaceHtmlCommentSlot(result, 'figma:body-start', bodyStart)
        result = replaceHtmlCommentSlot(result, 'figma:body-end', bodyEnd)

        const tags: HtmlTagDescriptor[] = []
        if (description) {
          tags.push({ tag: 'meta', attrs: { name: 'description', content: description }, injectTo: 'head' })
        }
        if (config.robots?.index === false) {
          tags.push({ tag: 'meta', attrs: { name: 'robots', content: 'noindex, nofollow' }, injectTo: 'head' })
        }
        if (favicon) {
          tags.push({ tag: 'link', attrs: { rel: 'icon', href: favicon }, injectTo: 'head' })
        }
        if (title) {
          tags.push({ tag: 'meta', attrs: { property: 'og:title', content: title }, injectTo: 'head' })
        }
        if (description) {
          tags.push({ tag: 'meta', attrs: { property: 'og:description', content: description }, injectTo: 'head' })
        }
        if (socialImage) {
          tags.push(
            { tag: 'meta', attrs: { property: 'og:image', content: socialImage }, injectTo: 'head' },
            { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' }, injectTo: 'head' },
            { tag: 'meta', attrs: { name: 'twitter:image', content: socialImage }, injectTo: 'head' },
          )
        }

        if (googleAnalyticsId) {
          tags.push(
            {
              tag: 'script',
              attrs: {
                async: true,
                src: `https://www.googletagmanager.com/gtag/js?id=${googleAnalyticsId}`,
              },
              injectTo: 'head',
            },
            {
              tag: 'script',
              children: `
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', ${JSON.stringify(googleAnalyticsId)});
`,
              injectTo: 'head',
            },
          )
        }

        if (config.accessibility?.addBypassLinks) {
          tags.push(
            {
              tag: 'style',
              children: `
  .figma-bypass-link {
    position: fixed;
    top: 8px;
    left: 8px;
    z-index: 2147483647;
    transform: translateY(-150%);
    border-radius: 6px;
    background: #111827;
    color: #fff;
    padding: 8px 12px;
    font: 600 14px/1.2 system-ui, sans-serif;
    text-decoration: none;
  }
  .figma-bypass-link:focus {
    transform: translateY(0);
  }
`,
              injectTo: 'head',
            },
            {
              tag: 'a',
              attrs: { class: 'figma-bypass-link', href: '#root' },
              children: 'Skip to content',
              injectTo: 'body-prepend',
            },
          )
        }

        return {
          html: result,
          tags,
        }
      },
    },
  }
}

/**
 * Replay the most recent build error to clients that connect after
 * it was first broadcast. Vite buffers an error payload only while
 * no clients are connected and clears the buffer on the first
 * reconnect (see `bufferedMessage` in `createWebSocketServer`), so
 * if the preview iframe reloads after Vite already delivered an
 * error to a live socket, the new socket misses the payload and
 * the overlay stays hidden even though the build is still broken.
 * We intercept `ws.send` to remember the latest error and replay
 * it on every new connection; the cache clears on a successful
 * `update` or `full-reload` so a stale overlay can't survive a
 * fixed build.
 */
function figmaErrorOverlayReplay(): Plugin {
  return {
    name: 'figma-error-overlay-replay',
    apply: 'serve',
    configureServer(server) {
      let lastError: object | null = null

      const origSend = server.ws.send.bind(server.ws) as (...args: any[]) => void
      server.ws.send = ((...args: any[]) => {
        const payload = args[0]
        if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
          const type = (payload as { type?: string }).type
          if (type === 'error') {
            lastError = payload as object
          } else if (type === 'update' || type === 'full-reload') {
            lastError = null
          }
        }
        return origSend(...args)
      }) as typeof server.ws.send

      server.ws.on('connection', (socket) => {
        if (lastError !== null) {
          socket.send(JSON.stringify(lastError))
        }
      })
    },
  }
}


function figmaReactRefreshBoundaryFallback(): Plugin {
  const hadRefreshBoundary = new Map<string, boolean>()
  let sendFullReload: (() => void) | null = null

  return {
    name: 'figma-react-refresh-boundary-fallback',
    apply: 'serve',
    enforce: 'post',
    configureServer(server) {
      sendFullReload = () => server.ws.send({ type: 'full-reload', path: '*' })
    },
    transform(code, id) {
      if (!/\.[jt]sx?(?:\?|$)/.test(id) || id.includes('/node_modules/')) return null

      const moduleId = id.split('?')[0] ?? id
      const hasRefreshBoundary = code.includes('registerExportsForReactRefresh')
      const previousHadRefreshBoundary = hadRefreshBoundary.get(moduleId)
      hadRefreshBoundary.set(moduleId, hasRefreshBoundary)

      if (previousHadRefreshBoundary && !hasRefreshBoundary) {
        queueMicrotask(() => sendFullReload?.())
      }

      return null
    },
  }
}

/**
 * Serves a blank render-target page at /.figma/make/kit.html that
 * the Figma preview script drives directly. The page exposes a
 * registry of every file matching `storiesGlob` on
 * window.__FIGMA__.stories so the design surface can dynamically
 * import + mount each entry into its own grid view.
 *
 * Dev-only: `apply: 'serve'` gates the plugin to `vite dev`. Prod
 * builds (`vite build`) skip it entirely so the route doesn't leak
 * into shipped bundles.
 */
function figmaMakeKitPlugin(options: { storiesGlob: string | string[] }): Plugin {
  const storiesGlob = Array.isArray(options.storiesGlob) ? options.storiesGlob : [options.storiesGlob]
  const ROUTE = '/.figma/make/kit.html'
  const VIRTUAL_ID = 'virtual:figma-stories'
  const RESOLVED_ID = '\0' + VIRTUAL_ID
  const STORIES_MODULE = `export const stories = import.meta.glob(${JSON.stringify(storiesGlob)})`
  const HTML_BOOTSTRAP = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body>
<div id="figma-make-kit-root"></div>
<script type="module">
  import { stories } from 'virtual:figma-stories'
  window.__FIGMA__ = Object.assign(window.__FIGMA__ ?? {}, { stories })
  window.dispatchEvent(new CustomEvent('figma.ready'))
</script>
</body>
</html>`

  return {
    name: 'figma-make-kit',
    apply: 'serve',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID
      return null
    },
    load(id) {
      if (id !== RESOLVED_ID) return null
      return STORIES_MODULE
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || ''
        if (url.split('?')[0] !== ROUTE) return next()

        try {
          res.setHeader('Content-Type', 'text/html')
          res.end(await server.transformIndexHtml(url, HTML_BOOTSTRAP))
        } catch (err) {
          next(err as Error)
        }
      })
    },
  }
}
````
