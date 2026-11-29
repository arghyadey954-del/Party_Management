import crypto from "node:crypto";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import {
    formatTimestamp,
    generateTicketToken,
    getDb,
    hashPassword,
    mapCoupon,
    mapEntryLog,
    mapParty,
    mapPaymentHistory,
    mapRegistration,
    mapUserPublic,
    verifyPassword,
    withTransaction
} from "./db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const HOST = "0.0.0.0";
const SESSION_COOKIE = "cp_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");

const ALLOWED_MEALS = new Set(["Veg Meal", "Non-Veg Meal", "Jain Meal"]);
const ALLOWED_ROLES = new Set(["student", "admin"]);

// Initialize SQLite database & seed initial data if empty
getDb();

class BadRequest extends Error {}

function hasControlChars(str) {
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code < 0x20 || code === 0x7f) return true;
    }
    return false;
}

function requiredString(body, key, maxLen) {
    const raw = body?.[key];
    if (typeof raw !== "string" || raw.trim().length === 0) {
        throw new BadRequest(`${key} is required`);
    }
    const trimmed = raw.trim();
    if (trimmed.length > maxLen) {
        throw new BadRequest(`${key} must be at most ${maxLen} characters`);
    }
    if (hasControlChars(trimmed)) {
        throw new BadRequest(`${key} contains invalid control characters`);
    }
    return trimmed;
}

function optionalString(raw, fallback, maxLen) {
    if (typeof raw !== "string" || raw.trim().length === 0) return fallback;
    const trimmed = raw.trim();
    if (trimmed.length > maxLen || hasControlChars(trimmed)) {
        throw new BadRequest("Invalid text field");
    }
    return trimmed;
}

function requiredInt(body, key, min, max) {
    const raw = body?.[key];
    if (raw === undefined || raw === null || String(raw).trim() === "") {
        throw new BadRequest(`${key} must be an integer from ${min} to ${max}`);
    }
    const parsed = Number(String(raw).trim());
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        throw new BadRequest(`${key} must be an integer from ${min} to ${max}`);
    }
    return parsed;
}

function optionalInt(body, key, fallback, min, max) {
    const raw = body?.[key];
    if (raw === undefined || raw === null || String(raw).trim() === "") {
        return fallback;
    }
    const parsed = Number(String(raw).trim());
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        throw new BadRequest(`${key} must be an integer from ${min} to ${max}`);
    }
    return parsed;
}

function isValidIsoDate(dateStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return (
        dt.getUTCFullYear() === y &&
        dt.getUTCMonth() === m - 1 &&
        dt.getUTCDate() === d
    );
}

function parseCookies(cookieHeader) {
    const cookies = {};
    if (typeof cookieHeader !== "string" || !cookieHeader) return cookies;
    for (const part of cookieHeader.split(";")) {
        const idx = part.indexOf("=");
        if (idx === -1) continue;
        const name = part.slice(0, idx).trim();
        const val = part.slice(idx + 1).trim();
        if (name) {
            try {
                cookies[name] = decodeURIComponent(val);
            } catch {
                cookies[name] = val;
            }
        }
    }
    return cookies;
}

function signSessionToken(userId, role) {
    const payload = Buffer.from(
        JSON.stringify({ uid: userId, role, exp: Date.now() + SESSION_TTL_MS }),
        "utf8"
    ).toString("base64url");
    const sig = crypto
        .createHmac("sha256", SESSION_SECRET)
        .update(payload)
        .digest("base64url");
    return `${payload}.${sig}`;
}

function verifySessionToken(token) {
    if (typeof token !== "string") return null;
    const dotIdx = token.indexOf(".");
    if (dotIdx <= 0) return null;
    const payload = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    const expectedSig = crypto
        .createHmac("sha256", SESSION_SECRET)
        .update(payload)
        .digest("base64url");
    try {
        const a = Buffer.from(sig);
        const b = Buffer.from(expectedSig);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
        const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        if (!parsed || typeof parsed.uid !== "number" || typeof parsed.exp !== "number") return null;
        if (parsed.exp <= Date.now()) return null;
        return parsed;
    } catch {
        return null;
    }
}

function isHttpsRequest(req) {
    const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
    const origin = String(req.headers.origin || "").toLowerCase();
    const referer = String(req.headers.referer || "").toLowerCase();
    const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim().toLowerCase();
    return Boolean(
        req.secure ||
        proto === "https" ||
        origin.startsWith("https://") ||
        referer.startsWith("https://") ||
        (forwardedHost && !forwardedHost.startsWith("localhost") && !forwardedHost.startsWith("127.0.0.1"))
    );
}

function setSessionCookie(req, res, token) {
    const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
    const parts = [
        `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
        "Path=/",
        `Max-Age=${maxAgeSec}`,
        "HttpOnly"
    ];
    if (isHttpsRequest(req)) {
        parts.push("Secure", "SameSite=None", "Partitioned");
    } else {
        parts.push("SameSite=Lax");
    }
    res.setHeader("Set-Cookie", parts.join("; "));
}

function clearSessionCookie(req, res) {
    const parts = [`${SESSION_COOKIE}=`, "Path=/", "Max-Age=0", "HttpOnly"];
    if (isHttpsRequest(req)) {
        parts.push("Secure", "SameSite=None", "Partitioned");
    } else {
        parts.push("SameSite=Lax");
    }
    res.setHeader("Set-Cookie", parts.join("; "));
}

function verifySameOriginForMutations(req, res, next) {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
        return next();
    }
    const origin = req.headers.origin;
    const host = (req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    if (origin && host) {
        try {
            const originHost = new URL(origin).host;
            if (originHost.toLowerCase() !== host.toLowerCase()) {
                return res.status(403).json({ success: false, message: "Cross-origin request rejected" });
            }
        } catch {
            return res.status(403).json({ success: false, message: "Invalid request origin" });
        }
    }
    return next();
}

function extractSessionToken(req) {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[SESSION_COOKIE]) {
        return cookies[SESSION_COOKIE];
    }
    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
        return authHeader.slice(7).trim();
    }
    return null;
}

function attachUser(req, _res, next) {
    const token = extractSessionToken(req);
    const parsed = verifySessionToken(token);
    if (!parsed) {
        req.userRow = null;
        return next();
    }
    const userRow = getDb().prepare("SELECT * FROM users WHERE id = ?").get(parsed.uid);
    req.userRow = userRow || null;
    return next();
}

function requireAuth(req, res, next) {
    if (!req.userRow) {
        return res.status(401).json({ success: false, message: "Authentication required" });
    }
    return next();
}

function requireAdmin(req, res, next) {
    if (!req.userRow) {
        return res.status(401).json({ success: false, message: "Authentication required" });
    }
    if (req.userRow.role !== "admin") {
        return res.status(403).json({ success: false, message: "Admin privileges required" });
    }
    return next();
}

function generateNextStudentId(database) {
    const rows = database.prepare("SELECT student_id FROM registrations").all();
    let maxId = 100;
    for (const r of rows) {
        if (typeof r.student_id === "string" && r.student_id.startsWith("STU-")) {
            const num = parseInt(r.student_id.slice(4).trim(), 10);
            if (Number.isInteger(num) && num > maxId) {
                maxId = num;
            }
        }
    }
    return `STU-${maxId + 1}`;
}

function ensureCouponRowForRegistration(database, regRow) {
    if (!regRow) throw new BadRequest("Student registration not found");
    let existingCoupon = regRow.coupon_code
        ? database.prepare("SELECT * FROM coupons WHERE coupon_code = ? COLLATE NOCASE").get(regRow.coupon_code)
        : database.prepare("SELECT * FROM coupons WHERE student_id = ? COLLATE NOCASE").get(regRow.student_id);

    if (existingCoupon) {
        if (!regRow.coupon_code || regRow.coupon_code.toUpperCase() !== existingCoupon.coupon_code.toUpperCase()) {
            database
                .prepare("UPDATE registrations SET coupon_code = ? WHERE student_id = ?")
                .run(existingCoupon.coupon_code, regRow.student_id);
        }
        return {
            alreadyIssued: true,
            coupon: existingCoupon,
            registration: database.prepare("SELECT * FROM registrations WHERE student_id = ?").get(regRow.student_id)
        };
    }

    let code = regRow.coupon_code ? regRow.coupon_code.trim() : "";
    if (!code) {
        const findCouponStmt = database.prepare("SELECT 1 FROM coupons WHERE coupon_code = ? COLLATE NOCASE");
        do {
            const num = 100 + Math.floor(Math.random() * 900);
            code = `PARTY-FD-2026-${num}`;
        } while (findCouponStmt.get(code));
    }

    const now = formatTimestamp();
    const ticketToken = generateTicketToken();
    const status = regRow.food_status && regRow.food_status.toLowerCase() === "redeemed" ? "Redeemed" : "Unused";

    database
        .prepare(
            `INSERT INTO coupons (
                coupon_code, ticket_token, student_id, student_name, roll_no,
                party_id, party_title, meal_type, status, issue_date, checked_in_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .run(
            code,
            ticketToken,
            regRow.student_id,
            regRow.full_name,
            regRow.roll_no,
            regRow.party_id,
            regRow.party_title,
            regRow.meal_type,
            status,
            now
        );

    database
        .prepare("UPDATE registrations SET coupon_code = ?, food_status = ? WHERE student_id = ?")
        .run(code, status, regRow.student_id);

    return {
        alreadyIssued: false,
        coupon: database.prepare("SELECT * FROM coupons WHERE coupon_code = ?").get(code),
        registration: database.prepare("SELECT * FROM registrations WHERE student_id = ?").get(regRow.student_id)
    };
}

function issueCouponForRegistration(database, regRow, recordedBy) {
    if (!regRow) throw new BadRequest("Student registration not found");
    if (regRow.coupon_code || regRow.payment_status.toLowerCase() === "paid") {
        const ensured = ensureCouponRowForRegistration(database, regRow);
        if (ensured.registration.payment_status.toLowerCase() !== "paid") {
            database
                .prepare(
                    `UPDATE registrations
                     SET payment_status = 'Paid',
                         advance_paid = total_amount,
                         pending_balance = 0
                     WHERE student_id = ?`
                )
                .run(regRow.student_id);
        }
        return {
            alreadyIssued: true,
            coupon: ensured.coupon,
            registration: database.prepare("SELECT * FROM registrations WHERE student_id = ?").get(regRow.student_id)
        };
    }

    let code;
    const findCouponStmt = database.prepare("SELECT 1 FROM coupons WHERE coupon_code = ? COLLATE NOCASE");
    do {
        const num = 100 + Math.floor(Math.random() * 900);
        code = `PARTY-FD-2026-${num}`;
    } while (findCouponStmt.get(code));

    const txnId =
        regRow.txn_id && regRow.txn_id !== "-"
            ? regRow.txn_id
            : `TXN-ADM-${1000 + Math.floor(Math.random() * 9000)}`;
    const now = formatTimestamp();
    const ticketToken = generateTicketToken();
    const paidDelta = Math.max(0, regRow.total_amount - regRow.advance_paid);

    database
        .prepare(
            `UPDATE registrations
             SET payment_status = 'Paid',
                 advance_paid = total_amount,
                 pending_balance = 0,
                 txn_id = ?,
                 coupon_code = ?,
                 food_status = 'Unused'
             WHERE student_id = ?`
        )
        .run(txnId, code, regRow.student_id);

    database
        .prepare(
            `INSERT INTO coupons (
                coupon_code, ticket_token, student_id, student_name, roll_no,
                party_id, party_title, meal_type, status, issue_date, checked_in_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Unused', ?, NULL)`
        )
        .run(
            code,
            ticketToken,
            regRow.student_id,
            regRow.full_name,
            regRow.roll_no,
            regRow.party_id,
            regRow.party_title,
            regRow.meal_type,
            now
        );

    database
        .prepare(
            `INSERT INTO payment_history (
                student_id, event_type, amount, base_amount, discount_amount,
                extra_charges, total_amount, advance_paid, pending_balance,
                note, recorded_by, created_at
            ) VALUES (?, 'Payment Verified & Coupon Issued', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
        )
        .run(
            regRow.student_id,
            paidDelta,
            regRow.base_amount,
            regRow.discount_amount,
            regRow.extra_charges,
            regRow.total_amount,
            regRow.total_amount,
            `Coupon ${code} issued (${txnId})`,
            recordedBy || "System",
            now
        );

    const updatedReg = database.prepare("SELECT * FROM registrations WHERE student_id = ?").get(regRow.student_id);
    const createdCoupon = database.prepare("SELECT * FROM coupons WHERE coupon_code = ?").get(code);
    return { alreadyIssued: false, coupon: createdCoupon, registration: updatedReg };
}

const app = express();
app.set("trust proxy", 1);

app.use(express.urlencoded({ extended: false, limit: "256kb" }));
app.use(express.json({ limit: "3mb" }));
app.use("/api", verifySameOriginForMutations, attachUser);

/* ==========================================================================
   AUTHENTICATION & PROFILE API
   ========================================================================== */
app.get("/api/auth/me", (req, res) => {
    if (!req.userRow) {
        return res.status(401).json({ authenticated: false, message: "Not signed in" });
    }
    return res.json({ authenticated: true, user: mapUserPublic(req.userRow) });
});

app.post("/api/auth/login", (req, res) => {
    try {
        const role = requiredString(req.body, "role", 20).toLowerCase();
        if (!ALLOWED_ROLES.has(role)) throw new BadRequest("Invalid role");
        const identifier = requiredString(req.body, "identifier", 120);
        const password = typeof req.body?.password === "string" ? req.body.password : "";
        if (!password) throw new BadRequest("Password is required");

        const database = getDb();
        const parenMatch = identifier.match(/\(([^)]+)\)$/);
        const extractedRoll = parenMatch ? parenMatch[1].trim() : identifier;

        const candidates = database
            .prepare(
                `SELECT * FROM users
                 WHERE role = ?
                   AND (
                       identifier = ? COLLATE NOCASE
                       OR roll_no = ? COLLATE NOCASE
                       OR email = ? COLLATE NOCASE
                       OR full_name = ? COLLATE NOCASE
                       OR roll_no = ? COLLATE NOCASE
                       OR (? = 'admin' AND LOWER(?) IN ('admin (party coordinator)', 'party coordinator'))
                   )
                 ORDER BY id ASC`
            )
            .all(role, identifier, identifier, identifier, identifier, extractedRoll, role, identifier);

        const userRow = candidates.find((row) => verifyPassword(password, row.password_hash));
        if (!userRow) {
            const otherRoleCandidates = database
                .prepare(
                    `SELECT * FROM users
                     WHERE role != ?
                       AND (
                           identifier = ? COLLATE NOCASE
                           OR roll_no = ? COLLATE NOCASE
                           OR email = ? COLLATE NOCASE
                           OR full_name = ? COLLATE NOCASE
                           OR roll_no = ? COLLATE NOCASE
                           OR LOWER(?) IN ('admin (party coordinator)', 'party coordinator')
                       )
                     ORDER BY id ASC`
                )
                .all(role, identifier, identifier, identifier, identifier, extractedRoll, identifier);
            const otherRoleMatch = otherRoleCandidates.find((row) => verifyPassword(password, row.password_hash));
            if (otherRoleMatch) {
                const targetRoleLabel = otherRoleMatch.role === "admin" ? "Admin" : "Student";
                return res.status(401).json({
                    success: false,
                    message: `This account is registered as ${targetRoleLabel}. Please switch Login Role to ${targetRoleLabel}.`
                });
            }
            return res.status(401).json({ success: false, message: "Invalid credentials for selected role" });
        }

        const token = signSessionToken(userRow.id, userRow.role);
        setSessionCookie(req, res, token);
        return res.json({ success: true, user: mapUserPublic(userRow), sessionToken: token });
    } catch (err) {
        if (err instanceof BadRequest) {
            return res.status(400).json({ success: false, message: err.message });
        }
        return res.status(500).json({ success: false, message: "Could not sign in" });
    }
});

app.post("/api/auth/register", (req, res) => {
    try {
        const fullName = requiredString(req.body, "fullName", 100);
        const rollNo = requiredString(req.body, "rollNo", 40);
        const department = requiredString(req.body, "department", 80);
        const semester = requiredString(req.body, "semester", 40);
        const phone = requiredString(req.body, "phone", 25);
        const phoneDigits = (phone.match(/\d/g) || []).length;
        if (!/^[+0-9 ()-]{7,25}$/.test(phone) || phoneDigits < 7) {
            throw new BadRequest("Phone must contain at least 7 digits");
        }
        const email = requiredString(req.body, "email", 254);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new BadRequest("Email address is invalid");
        }
        const password = typeof req.body?.password === "string" ? req.body.password : "";
        if (password.length < 6 || password.length > 128) {
            throw new BadRequest("Password must be between 6 and 128 characters");
        }

        const database = getDb();
        const existing = database
            .prepare("SELECT id FROM users WHERE identifier = ? COLLATE NOCASE OR roll_no = ? COLLATE NOCASE OR email = ? COLLATE NOCASE")
            .get(rollNo, rollNo, email);
        if (existing) {
            return res.status(409).json({ success: false, message: "An account with this roll number or email already exists" });
        }

        const now = formatTimestamp();
        const result = database
            .prepare(
                `INSERT INTO users (
                    role, identifier, full_name, roll_no, department, semester,
                    phone, email, photo_data, password_hash, created_at, updated_at
                ) VALUES ('student', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
            )
            .run(rollNo, fullName, rollNo, department, semester, phone, email, hashPassword(password), now, now);

        const userRow = database.prepare("SELECT * FROM users WHERE id = ?").get(result.lastInsertRowid);
        const token = signSessionToken(userRow.id, userRow.role);
        setSessionCookie(req, res, token);
        return res.status(201).json({ success: true, user: mapUserPublic(userRow), sessionToken: token });
    } catch (err) {
        if (err instanceof BadRequest) {
            return res.status(400).json({ success: false, message: err.message });
        }
        return res.status(500).json({ success: false, message: "Could not register account" });
    }
});

app.post("/api/auth/demo", (req, res) => {
    try {
        const role = requiredString(req.body, "role", 20).toLowerCase();
        if (!ALLOWED_ROLES.has(role)) throw new BadRequest("Invalid role");
        const database = getDb();
        const userRow = database
            .prepare("SELECT * FROM users WHERE role = ? ORDER BY id ASC LIMIT 1")
            .get(role);
        if (!userRow) {
            return res.status(404).json({ success: false, message: "Demo account unavailable" });
        }
        const token = signSessionToken(userRow.id, userRow.role);
        setSessionCookie(req, res, token);
        return res.json({ success: true, user: mapUserPublic(userRow), sessionToken: token });
    } catch (err) {
        if (err instanceof BadRequest) {
            return res.status(400).json({ success: false, message: err.message });
        }
        return res.status(500).json({ success: false, message: "Could not start demo session" });
    }
});

app.post("/api/auth/logout", (req, res) => {
    clearSessionCookie(req, res);
    return res.json({ success: true });
});

app.get("/api/profile", requireAuth, (req, res) => {
    return res.json({ success: true, user: mapUserPublic(req.userRow) });
});

app.put("/api/profile", requireAuth, (req, res) => {
    try {
        const fullName = requiredString(req.body, "fullName", 100);
        const rollNo = requiredString(req.body, "rollNo", 40);
        const department = requiredString(req.body, "department", 80);
        const semester = requiredString(req.body, "semester", 40);
        const phone = requiredString(req.body, "phone", 25);
        const phoneDigits = (phone.match(/\d/g) || []).length;
        if (!/^[+0-9 ()-]{7,25}$/.test(phone) || phoneDigits < 7) {
            throw new BadRequest("Phone must contain at least 7 digits");
        }
        const email = requiredString(req.body, "email", 254);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new BadRequest("Email address is invalid");
        }

        const now = formatTimestamp();
        const database = getDb();

        const conflict = database
            .prepare("SELECT id FROM users WHERE id != ? AND (email = ? COLLATE NOCASE)")
            .get(req.userRow.id, email);
        if (conflict) {
            return res.status(409).json({ success: false, message: "Email is already used by another account" });
        }

        database
            .prepare(
                `UPDATE users
                 SET full_name = ?, roll_no = ?, department = ?, semester = ?, phone = ?, email = ?, updated_at = ?
                 WHERE id = ?`
            )
            .run(fullName, rollNo, department, semester, phone, email, now, req.userRow.id);

        const updated = database.prepare("SELECT * FROM users WHERE id = ?").get(req.userRow.id);
        return res.json({ success: true, message: "Profile details saved permanently", user: mapUserPublic(updated) });
    } catch (err) {
        if (err instanceof BadRequest) {
            return res.status(400).json({ success: false, message: err.message });
        }
        return res.status(500).json({ success: false, message: "Could not update profile" });
    }
});

app.put("/api/profile/photo", requireAuth, (req, res) => {
    try {
        const photoData = req.body?.photoData;
        if (typeof photoData !== "string") {
            throw new BadRequest("photoData is required");
        }
        const match = photoData.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
        if (!match) {
            throw new BadRequest("Photo must be a valid PNG, JPEG, WebP, or GIF image");
        }
        const byteLength = Buffer.from(match[2], "base64").length;
        if (byteLength === 0 || byteLength > 2 * 1024 * 1024) {
            throw new BadRequest("Photo size must be under 2 MB");
        }

        const now = formatTimestamp();
        const database = getDb();
        database
            .prepare("UPDATE users SET photo_data = ?, updated_at = ? WHERE id = ?")
            .run(photoData, now, req.userRow.id);
        const updated = database.prepare("SELECT * FROM users WHERE id = ?").get(req.userRow.id);
        return res.json({ success: true, message: "Profile photo saved permanently", user: mapUserPublic(updated) });
    } catch (err) {
        if (err instanceof BadRequest) {
            return res.status(400).json({ success: false, message: err.message });
        }
        return res.status(500).json({ success: false, message: "Could not save profile photo" });
    }
});

app.delete("/api/profile/photo", requireAuth, (req, res) => {
    const now = formatTimestamp();
    const database = getDb();
    database
        .prepare("UPDATE users SET photo_data = NULL, updated_at = ? WHERE id = ?")
        .run(now, req.userRow.id);
    const updated = database.prepare("SELECT * FROM users WHERE id = ?").get(req.userRow.id);
    return res.json({ success: true, message: "Profile photo removed", user: mapUserPublic(updated) });
});

app.put("/api/profile/password", requireAuth, (req, res) => {
    try {
        const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
        const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
        const confirmPassword = typeof req.body?.confirmPassword === "string" ? req.body.confirmPassword : "";

        if (!currentPassword) throw new BadRequest("Current password is required");
        if (newPassword.length < 6 || newPassword.length > 128) {
            throw new BadRequest("New password must be between 6 and 128 characters");
        }
        if (newPassword !== confirmPassword) {
            throw new BadRequest("New password and confirmation do not match");
        }
        if (!verifyPassword(currentPassword, req.userRow.password_hash)) {
            return res.status(400).json({ success: false, message: "Current password is incorrect" });
        }

        const now = formatTimestamp();
        const database = getDb();
        database
            .prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
            .run(hashPassword(newPassword), now, req.userRow.id);
        return res.json({ success: true, message: "Password updated permanently" });
    } catch (err) {
        if (err instanceof BadRequest) {
            return res.status(400).json({ success: false, message: err.message });
        }
        return res.status(500).json({ success: false, message: "Could not update password" });
    }
});

/* ==========================================================================
   PARTIES API
   ========================================================================== */
app.get("/api/parties", (_req, res) => {
    const rows = getDb().prepare("SELECT * FROM parties ORDER BY id ASC").all();
    return res.json(rows.map(mapParty));
});

app.post("/api/parties", requireAdmin, (req, res) => {
    try {
        const title = requiredString(req.body, "title", 120);
        const venue = requiredString(req.body, "venue", 160);
        const date = requiredString(req.body, "date", 10);
        if (!isValidIsoDate(date)) {
            throw new BadRequest("date must use YYYY-MM-DD");
        }
        const menu = requiredString(req.body, "menu", 500);
        const fee = requiredInt(req.body, "fee", 0, 1_000_000);

        const database = getDb();
        const maxRow = database.prepare("SELECT COALESCE(MAX(id), 0) AS maxId FROM parties").get();
        const nextId = maxRow.maxId + 1;
        const banner = "linear-gradient(135deg, #1e1b4b, #4f46e5)";
        const icon = "bi-balloon-heart-fill";

        database
            .prepare(
                "INSERT INTO parties (id, title, venue, event_date, fee, menu, banner, icon) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
            )
            .run(nextId, title, venue, date, fee, menu, banner, icon);

        const party = mapParty(database.prepare("SELECT * FROM parties WHERE id = ?").get(nextId));
        return res.status(201).json({
            success: true,
            message: "Party published successfully",
            party
        });
    } catch (err) {
        if (err instanceof BadRequest) {
            return res.status(400).json({ success: false, message: err.message });
        }
        return res.status(500).json({ success: false, message: "The request could not be completed" });
    }
});

/* ==========================================================================
   REGISTRATIONS, AMOUNT EDITING & PAYMENT HISTORY API
   ========================================================================== */
app.get("/api/registrations", requireAuth, (req, res) => {
    const q = typeof req.query.query === "string" ? req.query.query.trim().toLowerCase() : "";
    const database = getDb();
    let rows;
    if (req.userRow.role === "admin") {
        rows = database.prepare("SELECT * FROM registrations ORDER BY rowid DESC").all();
    } else {
        rows = database
            .prepare(
                "SELECT * FROM registrations WHERE roll_no = ? COLLATE NOCASE OR email = ? COLLATE NOCASE ORDER BY rowid DESC"
            )
            .all(req.userRow.roll_no, req.userRow.email);
    }

    let mapped = rows.map(mapRegistration);
    if (q) {
        mapped = mapped.filter(
            (r) =>
                (r.fullName && r.fullName.toLowerCase().includes(q)) ||
                (r.rollNo && r.rollNo.toLowerCase().includes(q)) ||
                (r.department && r.department.toLowerCase().includes(q)) ||
                (r.couponCode && r.couponCode.toLowerCase().includes(q))
        );
    }
    return res.json(mapped);
});

app.post("/api/registrations", requireAuth, (req, res) => {
    try {
        const fullName = requiredString(req.body, "fullName", 100);
        const rollNo = requiredString(req.body, "rollNo", 40);
        const department = requiredString(req.body, "department", 80);
        const semester = requiredString(req.body, "semester", 40);
        const phone = requiredString(req.body, "phone", 25);
        const phoneDigits = (phone.match(/\d/g) || []).length;
        if (!/^[+0-9 ()-]{7,25}$/.test(phone) || phoneDigits < 7) {
            throw new BadRequest("phone must contain at least 7 digits and only phone punctuation");
        }
        const email = requiredString(req.body, "email", 254);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new BadRequest("email address is invalid");
        }
        const partyId = requiredInt(req.body, "partyId", 1, 2_147_483_647);
        const mealPreference = requiredString(req.body, "mealPreference", 40);
        if (!ALLOWED_MEALS.has(mealPreference)) {
            throw new BadRequest("mealPreference is not supported");
        }
        const source = optionalString(req.body?.source, "Web Portal", 80);

        const created = withTransaction((database) => {
            const party = database.prepare("SELECT * FROM parties WHERE id = ?").get(partyId);
            if (!party) {
                throw new BadRequest("partyId does not identify an available party");
            }
            const dup = database
                .prepare("SELECT student_id FROM registrations WHERE roll_no = ? COLLATE NOCASE AND party_id = ?")
                .get(rollNo, partyId);
            if (dup) {
                throw new BadRequest("this roll number is already registered for that party");
            }

            const studentId = generateNextStudentId(database);
            const now = formatTimestamp();
            const fee = party.fee;

            database
                .prepare(
                    `INSERT INTO registrations (
                        student_id, timestamp, full_name, roll_no, department, semester,
                        phone, email, source, party_id, party_title, venue, event_date,
                        menu, meal_type, fee, base_amount, discount_amount, extra_charges,
                        total_amount, advance_paid, pending_balance, payment_status,
                        txn_id, coupon_code, food_status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 0, ?, 'Pending', '-', NULL, 'Locked')`
                )
                .run(
                    studentId, now, fullName, rollNo, department, semester,
                    phone, email, source, party.id, party.title, party.venue, party.event_date,
                    party.menu, mealPreference, fee, fee, fee, fee
                );

            database
                .prepare(
                    `INSERT INTO payment_history (
                        student_id, event_type, amount, base_amount, discount_amount,
                        extra_charges, total_amount, advance_paid, pending_balance,
                        note, recorded_by, created_at
                    ) VALUES (?, 'Registration Created', 0, ?, 0, 0, ?, 0, ?, ?, ?, ?)`
                )
                .run(
                    studentId,
                    fee,
                    fee,
                    fee,
                    `Registered for ${party.title} via ${source}`,
                    req.userRow.full_name,
                    now
                );

            return database.prepare("SELECT * FROM registrations WHERE student_id = ?").get(studentId);
        });

        return res.status(201).json({
            success: true,
            message: "Student registered successfully; awaiting admin verification",
            registration: mapRegistration(created)
        });
    } catch (err) {
        if (err instanceof BadRequest) {
            return res.status(400).json({ success: false, message: err.message });
        }
        return res.status(500).json({ success: false, message: "The request could not be completed" });
    }
});

app.get("/api/registrations/:studentId/payments", requireAuth, (req, res) => {
    const studentId = req.params.studentId;
    const database = getDb();
    const regRow = database
        .prepare("SELECT * FROM registrations WHERE student_id = ? COLLATE NOCASE")
        .get(studentId);
    if (!regRow) {
        return res.status(404).json({ success: false, message: "Student registration not found" });
    }
    if (
        req.userRow.role !== "admin" &&
        regRow.roll_no.toLowerCase() !== req.userRow.roll_no.toLowerCase() &&
        regRow.email.toLowerCase() !== req.userRow.email.toLowerCase()
    ) {
        return res.status(403).json({ success: false, message: "Access denied" });
    }

    const historyRows = database
        .prepare("SELECT * FROM payment_history WHERE student_id = ? COLLATE NOCASE ORDER BY id DESC")
        .all(regRow.student_id);

    return res.json({
        success: true,
        registration: mapRegistration(regRow),
        history: historyRows.map(mapPaymentHistory)
    });
});

app.put("/api/registrations/:studentId/billing", requireAdmin, (req, res) => {
    try {
        const studentId = req.params.studentId;
        const baseAmount = requiredInt(req.body, "baseAmount", 0, 10_000_000);
        const discountAmount = optionalInt(req.body, "discountAmount", 0, 0, 10_000_000);
        const extraCharges = optionalInt(req.body, "extraCharges", 0, 0, 10_000_000);
        const advancePaid = optionalInt(req.body, "advancePaid", 0, 0, 10_000_000);
        const addPayment = optionalInt(req.body, "addPayment", 0, 0, 10_000_000);
        const note = optionalString(req.body?.note, "Admin billing update", 240);

        const totalAmount = Math.max(0, baseAmount - discountAmount + extraCharges);
        const newAdvancePaid = advancePaid + addPayment;
        if (newAdvancePaid > totalAmount) {
            throw new BadRequest(
                `Paid amount (₹${newAdvancePaid}) cannot exceed recalculated total (₹${totalAmount})`
            );
        }
        const pendingBalance = Math.max(0, totalAmount - newAdvancePaid);

        const result = withTransaction((database) => {
            const regRow = database
                .prepare("SELECT * FROM registrations WHERE student_id = ? COLLATE NOCASE")
                .get(studentId);
            if (!regRow) {
                return null;
            }

            const paymentStatus =
                pendingBalance === 0 && (newAdvancePaid > 0 || totalAmount === 0)
                    ? "Paid"
                    : newAdvancePaid > 0
                        ? "Partial"
                        : "Pending";

            const deltaPaid = newAdvancePaid - regRow.advance_paid;
            const eventType = addPayment > 0 || deltaPaid > 0 ? "Payment Recorded" : "Amount Adjusted";
            const now = formatTimestamp();
            let nextTxnId = regRow.txn_id;
            if (newAdvancePaid > 0 && (!nextTxnId || nextTxnId === "-")) {
                nextTxnId = `TXN-ADJ-${1000 + Math.floor(Math.random() * 9000)}`;
            }

            database
                .prepare(
                    `UPDATE registrations
                     SET fee = ?,
                         base_amount = ?,
                         discount_amount = ?,
                         extra_charges = ?,
                         total_amount = ?,
                         advance_paid = ?,
                         pending_balance = ?,
                         payment_status = ?,
                         txn_id = ?
                     WHERE student_id = ?`
                )
                .run(
                    totalAmount,
                    baseAmount,
                    discountAmount,
                    extraCharges,
                    totalAmount,
                    newAdvancePaid,
                    pendingBalance,
                    paymentStatus,
                    nextTxnId,
                    regRow.student_id
                );

            database
                .prepare(
                    `INSERT INTO payment_history (
                        student_id, event_type, amount, base_amount, discount_amount,
                        extra_charges, total_amount, advance_paid, pending_balance,
                        note, recorded_by, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                    regRow.student_id,
                    eventType,
                    addPayment > 0 ? addPayment : deltaPaid,
                    baseAmount,
                    discountAmount,
                    extraCharges,
                    totalAmount,
                    newAdvancePaid,
                    pendingBalance,
                    note,
                    req.userRow.full_name,
                    now
                );

            let updatedReg = database
                .prepare("SELECT * FROM registrations WHERE student_id = ?")
                .get(regRow.student_id);

            if (paymentStatus === "Paid" && !updatedReg.coupon_code) {
                const issued = issueCouponForRegistration(database, updatedReg, req.userRow.full_name);
                updatedReg = issued.registration;
            }

            const historyRows = database
                .prepare("SELECT * FROM payment_history WHERE student_id = ? ORDER BY id DESC")
                .all(regRow.student_id);

            return {
                registration: mapRegistration(updatedReg),
                history: historyRows.map(mapPaymentHistory)
            };
        });

        if (!result) {
            return res.status(404).json({ success: false, message: "Student registration not found" });
        }

        return res.json({
            success: true,
            message: "Booking amounts recalculated and payment history updated",
            registration: result.registration,
            history: result.history
        });
    } catch (err) {
        if (err instanceof BadRequest) {
            return res.status(400).json({ success: false, message: err.message });
        }
        return res.status(500).json({ success: false, message: "Could not update booking billing" });
    }
});

/* ==========================================================================
   COUPONS, QR TICKET GENERATION, SCANNING & ATTENDANCE API
   ========================================================================== */
app.post("/api/coupons/issue", requireAuth, (req, res) => {
    try {
        const studentId = requiredString(req.body, "studentId", 40);
        const result = withTransaction((database) => {
            const regRow = database
                .prepare("SELECT * FROM registrations WHERE student_id = ? COLLATE NOCASE")
                .get(studentId);
            if (!regRow) return { status: 404, body: { success: false, message: "Student registration not found" } };

            if (
                req.userRow.role !== "admin" &&
                regRow.roll_no.toLowerCase() !== req.userRow.roll_no.toLowerCase() &&
                regRow.email.toLowerCase() !== req.userRow.email.toLowerCase()
            ) {
                return { status: 403, body: { success: false, message: "Access denied for this registration" } };
            }

            const issued = issueCouponForRegistration(database, regRow, req.userRow.full_name);
            return {
                status: 200,
                body: {
                    success: true,
                    alreadyIssued: Boolean(issued.alreadyIssued),
                    message: issued.alreadyIssued
                        ? `QR coupon ${issued.coupon.coupon_code} is ready`
                        : "Payment verified and QR coupon issued",
                    couponCode: issued.coupon.coupon_code,
                    coupon: mapCoupon(issued.coupon),
                    registration: mapRegistration(issued.registration)
                }
            };
        });

        return res.status(result.status).json(result.body);
    } catch (err) {
        if (err instanceof BadRequest) {
            return res.status(400).json({ success: false, message: err.message });
        }
        return res.status(500).json({ success: false, message: "The request could not be completed" });
    }
});

app.get("/api/tickets/:couponCode/qr", requireAuth, async (req, res) => {
    try {
        const lookup = String(req.params.couponCode || "").trim();
        if (!lookup) {
            return res.status(400).json({ success: false, message: "Ticket code is required" });
        }

        const resolved = withTransaction((database) => {
            let couponRow = database
                .prepare("SELECT * FROM coupons WHERE coupon_code = ? COLLATE NOCASE OR student_id = ? COLLATE NOCASE")
                .get(lookup, lookup);

            let regRow = couponRow
                ? database.prepare("SELECT * FROM registrations WHERE student_id = ? COLLATE NOCASE").get(couponRow.student_id)
                : database.prepare("SELECT * FROM registrations WHERE coupon_code = ? COLLATE NOCASE OR student_id = ? COLLATE NOCASE").get(lookup, lookup);

            if (!couponRow && regRow && (regRow.payment_status.toLowerCase() === "paid" || regRow.coupon_code)) {
                const ensured = ensureCouponRowForRegistration(database, regRow);
                couponRow = ensured.coupon;
                regRow = ensured.registration;
            }

            return { couponRow, regRow };
        });

        const { couponRow, regRow } = resolved;
        if (!couponRow) {
            return res.status(404).json({ success: false, message: "Ticket not found or payment still pending" });
        }

        const userRoll = (req.userRow.roll_no || "").toLowerCase();
        const userEmail = (req.userRow.email || "").toLowerCase();
        const ownsTicket =
            req.userRow.role === "admin" ||
            couponRow.roll_no.toLowerCase() === userRoll ||
            (regRow && (regRow.roll_no.toLowerCase() === userRoll || regRow.email.toLowerCase() === userEmail));

        if (!ownsTicket) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const mapped = mapCoupon(couponRow);
        const qrOptions = {
            width: 320,
            margin: 2,
            errorCorrectionLevel: "M",
            color: { dark: "#0f172a", light: "#ffffff" }
        };
        const [qrDataUrl, qrSvg] = await Promise.all([
            QRCode.toDataURL(mapped.qrPayload, qrOptions),
            QRCode.toString(mapped.qrPayload, { ...qrOptions, type: "svg" })
        ]);

        return res.json({
            success: true,
            coupon: mapped,
            registration: regRow ? mapRegistration(regRow) : null,
            qrDataUrl,
            qrSvg
        });
    } catch {
        return res.status(500).json({ success: false, message: "Could not generate QR ticket" });
    }
});

function handleTicketVerification(req, res) {
    try {
        const rawInput =
            typeof req.body?.qrPayload === "string" && req.body.qrPayload.trim()
                ? requiredString(req.body, "qrPayload", 240)
                : requiredString(req.body, "couponCode", 120);
        const mode = req.body?.mode === "preview" ? "preview" : "admit";

        let lookupCode = rawInput.trim();
        let providedToken = null;

        if (lookupCode.toUpperCase().startsWith("CAMPUSPARTY|")) {
            const parts = lookupCode.split("|");
            if (parts.length !== 3 || !parts[1] || !parts[2]) {
                throw new BadRequest("QR payload format is invalid");
            }
            lookupCode = parts[1].trim();
            providedToken = parts[2].trim();
        }

        const result = withTransaction((database) => {
            const now = formatTimestamp();
            const couponRow = database
                .prepare("SELECT * FROM coupons WHERE coupon_code = ? COLLATE NOCASE OR student_id = ? COLLATE NOCASE")
                .get(lookupCode, lookupCode);

            if (!couponRow || (providedToken && couponRow.ticket_token.toUpperCase() !== providedToken.toUpperCase())) {
                if (mode === "admit") {
                    database
                        .prepare(
                            `INSERT INTO entry_logs (
                                coupon_code, student_id, student_name, roll_no, party_id,
                                party_title, meal_type, scan_result, scanned_by, scanned_at
                            ) VALUES (?, '-', 'Unknown Guest', '-', 0, 'Unverified Ticket', '-', 'INVALID', ?, ?)`
                        )
                        .run(lookupCode, req.userRow.full_name, now);
                }

                return {
                    status: 404,
                    body: { success: false, message: "Coupon or QR ticket is invalid" }
                };
            }

            const guestUser = database
                .prepare("SELECT photo_data FROM users WHERE roll_no = ? COLLATE NOCASE LIMIT 1")
                .get(couponRow.roll_no);
            const regRow = database
                .prepare("SELECT * FROM registrations WHERE student_id = ? COLLATE NOCASE")
                .get(couponRow.student_id);

            if (couponRow.status.toLowerCase() === "redeemed") {
                if (mode === "admit") {
                    database
                        .prepare(
                            `INSERT INTO entry_logs (
                                coupon_code, student_id, student_name, roll_no, party_id,
                                party_title, meal_type, scan_result, scanned_by, scanned_at
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'DUPLICATE_BLOCKED', ?, ?)`
                        )
                        .run(
                            couponRow.coupon_code,
                            couponRow.student_id,
                            couponRow.student_name,
                            couponRow.roll_no,
                            couponRow.party_id,
                            couponRow.party_title,
                            couponRow.meal_type,
                            req.userRow.full_name,
                            now
                        );
                }

                return {
                    status: 409,
                    body: {
                        success: false,
                        alreadyRedeemed: true,
                        message: couponRow.checked_in_at
                            ? `Duplicate entry blocked — already checked in at ${couponRow.checked_in_at}`
                            : "Duplicate entry blocked — coupon was already redeemed",
                        checkedInAt: couponRow.checked_in_at,
                        guestPhoto: guestUser?.photo_data || null,
                        coupon: mapCoupon(couponRow),
                        registration: regRow ? mapRegistration(regRow) : null
                    }
                };
            }

            if (mode === "preview") {
                return {
                    status: 200,
                    body: {
                        success: true,
                        previewOnly: true,
                        message: `Valid pass ready to admit: ${couponRow.student_name} (${couponRow.meal_type})`,
                        mealType: couponRow.meal_type,
                        studentName: couponRow.student_name,
                        guestPhoto: guestUser?.photo_data || null,
                        coupon: mapCoupon(couponRow),
                        registration: regRow ? mapRegistration(regRow) : null
                    }
                };
            }

            database
                .prepare("UPDATE coupons SET status = 'Redeemed', checked_in_at = ? WHERE coupon_code = ?")
                .run(now, couponRow.coupon_code);

            database
                .prepare(
                    "UPDATE registrations SET food_status = 'Redeemed' WHERE coupon_code = ? COLLATE NOCASE OR student_id = ?"
                )
                .run(couponRow.coupon_code, couponRow.student_id);

            database
                .prepare(
                    `INSERT INTO entry_logs (
                        coupon_code, student_id, student_name, roll_no, party_id,
                        party_title, meal_type, scan_result, scanned_by, scanned_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ADMITTED', ?, ?)`
                )
                .run(
                    couponRow.coupon_code,
                    couponRow.student_id,
                    couponRow.student_name,
                    couponRow.roll_no,
                    couponRow.party_id,
                    couponRow.party_title,
                    couponRow.meal_type,
                    req.userRow.full_name,
                    now
                );

            const updatedCoupon = database
                .prepare("SELECT * FROM coupons WHERE coupon_code = ?")
                .get(couponRow.coupon_code);
            const updatedReg = database
                .prepare("SELECT * FROM registrations WHERE student_id = ? COLLATE NOCASE")
                .get(couponRow.student_id);

            return {
                status: 200,
                body: {
                    success: true,
                    message: `Entry verified & admitted: ${updatedCoupon.student_name} (${updatedCoupon.meal_type})`,
                    mealType: updatedCoupon.meal_type,
                    studentName: updatedCoupon.student_name,
                    guestPhoto: guestUser?.photo_data || null,
                    coupon: mapCoupon(updatedCoupon),
                    registration: updatedReg ? mapRegistration(updatedReg) : null
                }
            };
        });

        return res.status(result.status).json(result.body);
    } catch (err) {
        if (err instanceof BadRequest) {
            return res.status(400).json({ success: false, message: err.message });
        }
        return res.status(500).json({ success: false, message: "The request could not be completed" });
    }
}

app.post("/api/coupons/redeem", requireAdmin, handleTicketVerification);
app.post("/api/tickets/verify", requireAdmin, handleTicketVerification);

app.get("/api/attendance", requireAdmin, (_req, res) => {
    const database = getDb();
    const totalIssued = database.prepare("SELECT COUNT(*) AS cnt FROM coupons").get().cnt;
    const checkedInCount = database
        .prepare("SELECT COUNT(*) AS cnt FROM coupons WHERE status = 'Redeemed'")
        .get().cnt;
    const duplicateAttemptsBlocked = database
        .prepare("SELECT COUNT(*) AS cnt FROM entry_logs WHERE scan_result = 'DUPLICATE_BLOCKED'")
        .get().cnt;

    const byParty = database
        .prepare(
            `SELECT p.id AS partyId, p.title AS partyTitle, p.event_date AS eventDate,
                    COUNT(c.coupon_code) AS totalTickets,
                    SUM(CASE WHEN c.status = 'Redeemed' THEN 1 ELSE 0 END) AS checkedIn
             FROM parties p
             LEFT JOIN coupons c ON c.party_id = p.id
             GROUP BY p.id
             ORDER BY p.id ASC`
        )
        .all();

    const logs = database
        .prepare("SELECT * FROM entry_logs ORDER BY id DESC LIMIT 30")
        .all()
        .map(mapEntryLog);

    return res.json({
        success: true,
        summary: {
            totalIssued,
            checkedInCount,
            pendingArrivalCount: Math.max(0, totalIssued - checkedInCount),
            duplicateAttemptsBlocked
        },
        byParty,
        logs
    });
});

/* ==========================================================================
   STATIC FRONTEND & VENDOR ASSETS
   ========================================================================== */
const STATIC_HTML_PAGES = new Set([
    "/index.html",
    "/student_dashboard.html",
    "/admin_dashboard.html",
    "/how-it-works.html"
]);

app.get("/vendor/jsqr.js", (_req, res) => {
    res.sendFile(path.join(__dirname, "node_modules", "jsqr", "dist", "jsQR.js"));
});

app.use("/css", express.static(path.join(__dirname, "css")));
app.use("/js", express.static(path.join(__dirname, "js")));

app.get("/", (_req, res) => {
    res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/:page", (req, res, next) => {
    const pagePath = `/${req.params.page}`;
    if (STATIC_HTML_PAGES.has(pagePath)) {
        return res.sendFile(path.join(__dirname, req.params.page));
    }
    next();
});

app.use((_req, res) => {
    res.status(404).type("text/plain").send("File not found");
});

app.listen(PORT, HOST, () => {
    console.log(`CampusParty server running at http://${HOST}:${PORT}/`);
});
