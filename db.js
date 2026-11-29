import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const DATA_DIR = path.resolve(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "party-management.db");

let db;

export function formatTimestamp(date = new Date()) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    let hours = date.getHours();
    const ampm = hours >= 12 ? "PM" : "AM";
    hours = hours % 12 || 12;
    const hh = String(hours).padStart(2, "0");
    const min = String(date.getMinutes()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd} ${hh}:${min} ${ampm}`;
}

export function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString("hex");
    const derived = crypto.scryptSync(password, salt, 64).toString("hex");
    return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
    if (typeof password !== "string" || typeof storedHash !== "string") return false;
    const parts = storedHash.split(":");
    if (parts.length !== 2) return false;
    const [salt, originalHex] = parts;
    try {
        const derived = crypto.scryptSync(password, salt, 64);
        const original = Buffer.from(originalHex, "hex");
        if (derived.length !== original.length) return false;
        return crypto.timingSafeEqual(derived, original);
    } catch {
        return false;
    }
}

export function generateTicketToken() {
    return crypto.randomBytes(8).toString("hex").toUpperCase();
}

export function getDb() {
    if (db) return db;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    db = new DatabaseSync(DB_PATH);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");

    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            role TEXT NOT NULL CHECK(role IN ('student', 'admin')),
            identifier TEXT NOT NULL UNIQUE COLLATE NOCASE,
            full_name TEXT NOT NULL,
            roll_no TEXT NOT NULL,
            department TEXT NOT NULL,
            semester TEXT NOT NULL,
            phone TEXT NOT NULL,
            email TEXT NOT NULL,
            photo_data TEXT,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS parties (
            id INTEGER PRIMARY KEY,
            title TEXT NOT NULL,
            venue TEXT NOT NULL,
            event_date TEXT NOT NULL,
            fee INTEGER NOT NULL CHECK(fee >= 0),
            menu TEXT NOT NULL,
            banner TEXT NOT NULL,
            icon TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS registrations (
            student_id TEXT PRIMARY KEY,
            timestamp TEXT NOT NULL,
            full_name TEXT NOT NULL,
            roll_no TEXT NOT NULL,
            department TEXT NOT NULL,
            semester TEXT NOT NULL,
            phone TEXT NOT NULL,
            email TEXT NOT NULL,
            source TEXT NOT NULL,
            party_id INTEGER NOT NULL,
            party_title TEXT NOT NULL,
            venue TEXT NOT NULL,
            event_date TEXT NOT NULL,
            menu TEXT NOT NULL,
            meal_type TEXT NOT NULL,
            fee INTEGER NOT NULL CHECK(fee >= 0),
            base_amount INTEGER NOT NULL DEFAULT 0,
            discount_amount INTEGER NOT NULL DEFAULT 0,
            extra_charges INTEGER NOT NULL DEFAULT 0,
            total_amount INTEGER NOT NULL DEFAULT 0,
            advance_paid INTEGER NOT NULL DEFAULT 0,
            pending_balance INTEGER NOT NULL DEFAULT 0,
            payment_status TEXT NOT NULL,
            txn_id TEXT NOT NULL,
            coupon_code TEXT,
            food_status TEXT NOT NULL,
            UNIQUE(roll_no COLLATE NOCASE, party_id)
        );

        CREATE TABLE IF NOT EXISTS coupons (
            coupon_code TEXT PRIMARY KEY COLLATE NOCASE,
            ticket_token TEXT NOT NULL UNIQUE,
            student_id TEXT NOT NULL,
            student_name TEXT NOT NULL,
            roll_no TEXT NOT NULL,
            party_id INTEGER NOT NULL DEFAULT 1,
            party_title TEXT NOT NULL,
            meal_type TEXT NOT NULL,
            status TEXT NOT NULL,
            issue_date TEXT NOT NULL,
            checked_in_at TEXT
        );

        CREATE TABLE IF NOT EXISTS payment_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            amount INTEGER NOT NULL DEFAULT 0,
            base_amount INTEGER NOT NULL DEFAULT 0,
            discount_amount INTEGER NOT NULL DEFAULT 0,
            extra_charges INTEGER NOT NULL DEFAULT 0,
            total_amount INTEGER NOT NULL DEFAULT 0,
            advance_paid INTEGER NOT NULL DEFAULT 0,
            pending_balance INTEGER NOT NULL DEFAULT 0,
            note TEXT NOT NULL,
            recorded_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS entry_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            coupon_code TEXT NOT NULL,
            student_id TEXT NOT NULL,
            student_name TEXT NOT NULL,
            roll_no TEXT NOT NULL,
            party_id INTEGER NOT NULL DEFAULT 0,
            party_title TEXT NOT NULL,
            meal_type TEXT NOT NULL,
            scan_result TEXT NOT NULL,
            scanned_by TEXT NOT NULL,
            scanned_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_registrations_roll ON registrations(roll_no);
        CREATE INDEX IF NOT EXISTS idx_registrations_party ON registrations(party_id);
        CREATE INDEX IF NOT EXISTS idx_payment_history_student ON payment_history(student_id);
        CREATE INDEX IF NOT EXISTS idx_entry_logs_code ON entry_logs(coupon_code);
    `);

    seedInitialData(db);
    return db;
}

function seedInitialData(database) {
    const now = formatTimestamp();

    const userCount = database.prepare("SELECT COUNT(*) AS cnt FROM users").get().cnt;
    if (userCount === 0) {
        const insertUser = database.prepare(`
            INSERT INTO users (role, identifier, full_name, roll_no, department, semester, phone, email, photo_data, password_hash, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
        `);
        const defaultHash = hashPassword("party2026");
        insertUser.run(
            "student",
            "CSE-2023-042",
            "Aarav Sen",
            "CSE-2023-042",
            "CSE",
            "5th Sem",
            "9830123456",
            "aarav.sen@college.edu",
            defaultHash,
            now,
            now
        );
        insertUser.run(
            "student",
            "ECE-2023-018",
            "Sneha Roy",
            "ECE-2023-018",
            "ECE",
            "5th Sem",
            "9831987654",
            "sneha.roy@college.edu",
            defaultHash,
            now,
            now
        );
        insertUser.run(
            "admin",
            "admin",
            "Anirban Mukherjee",
            "ADMIN-COORD-01",
            "Event Committee",
            "Coordinator",
            "9830001122",
            "admin@campusparty.edu",
            defaultHash,
            now,
            now
        );
    } else {
        const snehaExists = database.prepare("SELECT id FROM users WHERE roll_no = 'ECE-2023-018' COLLATE NOCASE").get();
        if (!snehaExists) {
            database.prepare(`
                INSERT OR IGNORE INTO users (role, identifier, full_name, roll_no, department, semester, phone, email, photo_data, password_hash, created_at, updated_at)
                VALUES ('student', 'ECE-2023-018', 'Sneha Roy', 'ECE-2023-018', 'ECE', '5th Sem', '9831987654', 'sneha.roy@college.edu', NULL, ?, ?, ?)
            `).run(hashPassword("party2026"), now, now);
        }
    }

    const partyCount = database.prepare("SELECT COUNT(*) AS cnt FROM parties").get().cnt;
    if (partyCount === 0) {
        const insertParty = database.prepare(`
            INSERT INTO parties (id, title, venue, event_date, fee, menu, banner, icon)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        insertParty.run(
            1,
            "Annual Freshers Welcome Party 2026",
            "Vivekananda Main Auditorium",
            "2026-12-05",
            300,
            "Welcome Drink, Gala Dinner Buffet (Veg/Non-Veg/Jain) & Dessert",
            "linear-gradient(135deg, #1e1b4b, #4f46e5)",
            "bi-balloon-heart-fill"
        );
        insertParty.run(
            2,
            "TechFest DJ & Cultural Gala Night",
            "Open Air Amphitheatre",
            "2026-12-15",
            350,
            "Street Food Chaat Counter + Special Biryani Dinner Box",
            "linear-gradient(135deg, #b45309, #f59e0b)",
            "bi-music-note-beamed"
        );
        insertParty.run(
            3,
            "Senior Farewell Banquet 2026",
            "College Banquet & Seminar Hall",
            "2026-12-22",
            400,
            "3-Course Royal Dinner + Mocktail & Pastry Coupon",
            "linear-gradient(135deg, #0f766e, #14b8a6)",
            "bi-stars"
        );
    }

    const regCount = database.prepare("SELECT COUNT(*) AS cnt FROM registrations").get().cnt;
    if (regCount === 0) {
        const insertReg = database.prepare(`
            INSERT INTO registrations (
                student_id, timestamp, full_name, roll_no, department, semester,
                phone, email, source, party_id, party_title, venue, event_date,
                menu, meal_type, fee, base_amount, discount_amount, extra_charges,
                total_amount, advance_paid, pending_balance, payment_status,
                txn_id, coupon_code, food_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        insertReg.run(
            "STU-101", "2026-11-15 10:15 AM", "Aarav Sen", "CSE-2023-042", "CSE", "5th Sem",
            "9830123456", "aarav.sen@college.edu", "Google Form", 1,
            "Annual Freshers Welcome Party 2026", "Vivekananda Main Auditorium", "2026-12-05",
            "Welcome Drink, Gala Dinner Buffet (Veg/Non-Veg/Jain) & Dessert", "Veg Meal",
            300, 300, 0, 0, 300, 300, 0, "Paid", "TXN-908412", "PARTY-FD-2026-841", "Unused"
        );
        insertReg.run(
            "STU-102", "2026-11-15 11:02 AM", "Aarav Sen", "CSE-2023-042", "CSE", "5th Sem",
            "9830123456", "aarav.sen@college.edu", "Web Portal", 2,
            "TechFest DJ & Cultural Gala Night", "Open Air Amphitheatre", "2026-12-15",
            "Street Food Chaat Counter + Special Biryani Dinner Box", "Non-Veg Meal",
            350, 350, 0, 0, 350, 0, 350, "Pending", "-", null, "Locked"
        );
        insertReg.run(
            "STU-103", "2026-11-15 11:40 AM", "Sneha Roy", "ECE-2023-018", "ECE", "5th Sem",
            "9831987654", "sneha.roy@college.edu", "Google Form", 1,
            "Annual Freshers Welcome Party 2026", "Vivekananda Main Auditorium", "2026-12-05",
            "Welcome Drink, Gala Dinner Buffet (Veg/Non-Veg/Jain) & Dessert", "Jain Meal",
            300, 300, 0, 0, 300, 300, 0, "Paid", "TXN-908599", "PARTY-FD-2026-519", "Redeemed"
        );

        const insertHistory = database.prepare(`
            INSERT INTO payment_history (
                student_id, event_type, amount, base_amount, discount_amount,
                extra_charges, total_amount, advance_paid, pending_balance,
                note, recorded_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        insertHistory.run(
            "STU-101", "Payment Verified & Coupon Issued", 300, 300, 0, 0, 300, 300, 0,
            "Initial full payment verified (TXN-908412)", "System Seed", "2026-11-15 10:15 AM"
        );
        insertHistory.run(
            "STU-102", "Registration Created", 0, 350, 0, 0, 350, 0, 350,
            "Awaiting payment for TechFest DJ & Cultural Gala Night", "System Seed", "2026-11-15 11:02 AM"
        );
        insertHistory.run(
            "STU-103", "Payment Verified & Coupon Issued", 300, 300, 0, 0, 300, 300, 0,
            "Initial full payment verified (TXN-908599)", "System Seed", "2026-11-15 11:40 AM"
        );
    }

    const couponCount = database.prepare("SELECT COUNT(*) AS cnt FROM coupons").get().cnt;
    if (couponCount === 0) {
        const insertCoupon = database.prepare(`
            INSERT INTO coupons (
                coupon_code, ticket_token, student_id, student_name, roll_no,
                party_id, party_title, meal_type, status, issue_date, checked_in_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        insertCoupon.run(
            "PARTY-FD-2026-841", "TKN841A9C2E1", "STU-101", "Aarav Sen", "CSE-2023-042",
            1, "Annual Freshers Welcome Party 2026", "Veg Meal", "Unused", "2026-11-15 10:15 AM", null
        );
        insertCoupon.run(
            "PARTY-FD-2026-519", "TKN519B7D4F3", "STU-103", "Sneha Roy", "ECE-2023-018",
            1, "Annual Freshers Welcome Party 2026", "Jain Meal", "Redeemed", "2026-11-15 11:40 AM", "2026-11-15 07:35 PM"
        );

        database.prepare(`
            INSERT INTO entry_logs (
                coupon_code, student_id, student_name, roll_no, party_id, party_title,
                meal_type, scan_result, scanned_by, scanned_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            "PARTY-FD-2026-519", "STU-103", "Sneha Roy", "ECE-2023-018", 1,
            "Annual Freshers Welcome Party 2026", "Jain Meal", "ADMITTED", "Gate Counter 1", "2026-11-15 07:35 PM"
        );
    }
}

export function withTransaction(fn) {
    const database = getDb();
    database.exec("BEGIN IMMEDIATE;");
    try {
        const result = fn(database);
        database.exec("COMMIT;");
        return result;
    } catch (err) {
        try {
            database.exec("ROLLBACK;");
        } catch {
            // ignore rollback error
        }
        throw err;
    }
}

export function mapUserPublic(row) {
    if (!row) return null;
    return {
        id: row.id,
        role: row.role,
        identifier: row.identifier,
        fullName: row.full_name,
        rollNo: row.roll_no,
        department: row.department,
        semester: row.semester,
        phone: row.phone,
        email: row.email,
        photoData: row.photo_data || null,
        updatedAt: row.updated_at
    };
}

export function mapParty(row) {
    return {
        id: row.id,
        title: row.title,
        venue: row.venue,
        date: row.event_date,
        fee: row.fee,
        menu: row.menu,
        banner: row.banner,
        icon: row.icon
    };
}

export function mapRegistration(row) {
    return {
        timestamp: row.timestamp,
        studentId: row.student_id,
        fullName: row.full_name,
        rollNo: row.roll_no,
        department: row.department,
        semester: row.semester,
        phone: row.phone,
        email: row.email,
        source: row.source,
        partyId: row.party_id,
        partyTitle: row.party_title,
        venue: row.venue,
        date: row.event_date,
        menu: row.menu,
        mealType: row.meal_type,
        fee: row.fee,
        baseAmount: row.base_amount,
        discountAmount: row.discount_amount,
        extraCharges: row.extra_charges,
        totalAmount: row.total_amount,
        advancePaid: row.advance_paid,
        pendingBalance: row.pending_balance,
        paymentStatus: row.payment_status,
        txnId: row.txn_id,
        couponCode: row.coupon_code || null,
        foodStatus: row.food_status
    };
}

export function mapCoupon(row) {
    if (!row) return null;
    return {
        couponCode: row.coupon_code,
        ticketToken: row.ticket_token,
        qrPayload: `CAMPUSPARTY|${row.coupon_code}|${row.ticket_token}`,
        studentId: row.student_id,
        studentName: row.student_name,
        rollNo: row.roll_no,
        partyId: row.party_id,
        partyTitle: row.party_title,
        mealType: row.meal_type,
        status: row.status,
        issueDate: row.issue_date,
        checkedInAt: row.checked_in_at || null
    };
}

export function mapPaymentHistory(row) {
    return {
        id: row.id,
        studentId: row.student_id,
        eventType: row.event_type,
        amount: row.amount,
        baseAmount: row.base_amount,
        discountAmount: row.discount_amount,
        extraCharges: row.extra_charges,
        totalAmount: row.total_amount,
        advancePaid: row.advance_paid,
        pendingBalance: row.pending_balance,
        note: row.note,
        recordedBy: row.recorded_by,
        createdAt: row.created_at
    };
}

export function mapEntryLog(row) {
    return {
        id: row.id,
        couponCode: row.coupon_code,
        studentId: row.student_id,
        studentName: row.student_name,
        rollNo: row.roll_no,
        partyId: row.party_id,
        partyTitle: row.party_title,
        mealType: row.meal_type,
        scanResult: row.scan_result,
        scannedBy: row.scanned_by,
        scannedAt: row.scanned_at
    };
}
