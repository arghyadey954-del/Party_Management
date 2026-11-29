/* ==========================================================================
   SHARED DATA STORE, AUTH & API UTILITIES
   ========================================================================== */
const API_BASE = "/api";

let appState = {
    currentUser: null,
    parties: [],
    registrations: [],
    attendance: null
};

function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function getInitials(name) {
    if (!name || typeof name !== "string") return "CP";
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function renderAvatarElement(el, user) {
    if (!el) return;
    const photo = user?.photoData;
    if (typeof photo === "string" && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(photo)) {
        const img = document.createElement("img");
        img.src = photo;
        img.alt = user?.fullName ? `${user.fullName} profile photo` : "Profile photo";
        el.replaceChildren(img);
    } else {
        el.textContent = getInitials(user?.fullName || "User");
    }
}

function togglePasswordVisibility(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isHidden = input.type === "password";
    input.type = isHidden ? "text" : "password";
    const icon = btn?.querySelector("i");
    if (icon) {
        icon.className = isHidden ? "bi bi-eye-slash" : "bi bi-eye";
    }
}

async function resizeImageFileToDataUrl(file, maxDim = 320) {
    if (!file || !file.type || !file.type.startsWith("image/")) {
        throw new Error("Please select a valid image file (PNG, JPEG, WebP, or GIF).");
    }
    if (file.size > 5 * 1024 * 1024) {
        throw new Error("Please choose an image smaller than 5 MB.");
    }

    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Could not read image file."));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error("Invalid image file."));
            img.onload = () => {
                let { width, height } = img;
                if (width > maxDim || height > maxDim) {
                    if (width >= height) {
                        height = Math.round((height * maxDim) / width);
                        width = maxDim;
                    } else {
                        width = Math.round((width * maxDim) / height);
                        height = maxDim;
                    }
                }
                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, width, height);
                const outputType = file.type === "image/png" ? "image/png" : "image/jpeg";
                const dataUrl = canvas.toDataURL(outputType, 0.88);
                resolve(dataUrl);
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

/* ==========================================================================
   AUTH & PROFILE API
   ========================================================================== */
const SESSION_STORAGE_KEY = "cp_session_token";

function getStoredSessionToken() {
    try {
        return sessionStorage.getItem(SESSION_STORAGE_KEY) || "";
    } catch {
        return "";
    }
}

function setStoredSessionToken(token) {
    try {
        if (token) {
            sessionStorage.setItem(SESSION_STORAGE_KEY, token);
        } else {
            sessionStorage.removeItem(SESSION_STORAGE_KEY);
        }
    } catch {
        // ignore storage errors
    }
}

async function apiFetch(url, options = {}) {
    const headers = new Headers(options.headers || {});
    const token = getStoredSessionToken();
    if (token && !headers.has("Authorization")) {
        headers.set("Authorization", `Bearer ${token}`);
    }
    return fetch(url, {
        ...options,
        credentials: "same-origin",
        headers
    });
}

async function fetchCurrentUser() {
    const response = await apiFetch(`${API_BASE}/auth/me`);
    if (response.status === 401) return null;
    const data = await response.json();
    if (data.authenticated && data.user) {
        appState.currentUser = data.user;
        return data.user;
    }
    return null;
}

async function loginWithCredentials(role, identifier, password) {
    const response = await apiFetch(`${API_BASE}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, identifier, password })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || "Invalid credentials");
    }
    if (data.sessionToken) setStoredSessionToken(data.sessionToken);
    appState.currentUser = data.user;
    return data.user;
}

async function registerStudentAccount(payload) {
    const response = await apiFetch(`${API_BASE}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || "Registration failed");
    }
    if (data.sessionToken) setStoredSessionToken(data.sessionToken);
    appState.currentUser = data.user;
    return data.user;
}

async function startDemoSession(role) {
    const response = await apiFetch(`${API_BASE}/auth/demo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not start demo session");
    }
    if (data.sessionToken) setStoredSessionToken(data.sessionToken);
    appState.currentUser = data.user;
    return data.user;
}

async function switchPortalRole(role) {
    try {
        await startDemoSession(role);
        window.location.href = role === "admin" ? "admin_dashboard.html" : "student_dashboard.html";
    } catch (err) {
        showToast(err.message, "danger");
    }
}

async function logoutPortal() {
    try {
        await apiFetch(`${API_BASE}/auth/logout`, {
            method: "POST"
        });
    } finally {
        setStoredSessionToken("");
        appState.currentUser = null;
        window.location.href = "index.html";
    }
}

async function saveProfileInfo(profileData) {
    const response = await apiFetch(`${API_BASE}/profile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profileData)
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not save profile");
    }
    appState.currentUser = data.user;
    return data;
}

async function saveProfilePhoto(photoData) {
    const response = await apiFetch(`${API_BASE}/profile/photo`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photoData })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not upload profile photo");
    }
    appState.currentUser = data.user;
    return data;
}

async function removeProfilePhotoApi() {
    const response = await apiFetch(`${API_BASE}/profile/photo`, {
        method: "DELETE"
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not remove profile photo");
    }
    appState.currentUser = data.user;
    return data;
}

async function updateAccountPassword(currentPassword, newPassword, confirmPassword) {
    const response = await apiFetch(`${API_BASE}/profile/password`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not update password");
    }
    return data;
}

/* ==========================================================================
   PARTIES, REGISTRATIONS, BILLING & QR TICKETS API
   ========================================================================== */
async function fetchPartiesFromBackend() {
    const response = await apiFetch(`${API_BASE}/parties`);
    if (!response.ok) throw new Error("Could not load parties");
    const parties = await response.json();
    if (Array.isArray(parties)) {
        appState.parties = parties;
    }
    return appState.parties;
}

async function addPartyToBackend(partyData) {
    const response = await apiFetch(`${API_BASE}/parties`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(partyData)
    });
    return await response.json();
}

async function fetchRegistrationsFromBackend(query = "") {
    const url = query
        ? `${API_BASE}/registrations?query=${encodeURIComponent(query)}`
        : `${API_BASE}/registrations`;
    const response = await apiFetch(url);
    if (!response.ok) throw new Error("Could not load registrations");
    const registrations = await response.json();
    if (Array.isArray(registrations)) {
        appState.registrations = registrations;
    }
    return appState.registrations;
}

async function registerStudentInBackend(regData) {
    const response = await apiFetch(`${API_BASE}/registrations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(regData)
    });
    return await response.json();
}

async function fetchRegistrationPayments(studentId) {
    const response = await apiFetch(`${API_BASE}/registrations/${encodeURIComponent(studentId)}/payments`);
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not load payment history");
    }
    return data;
}

async function updateRegistrationBilling(studentId, billingPayload) {
    const response = await apiFetch(`${API_BASE}/registrations/${encodeURIComponent(studentId)}/billing`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(billingPayload)
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not update billing");
    }
    return data;
}

async function issueCouponInBackend(studentId) {
    const response = await apiFetch(`${API_BASE}/coupons/issue`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId })
    });
    return await response.json();
}

async function fetchQrTicketData(couponCode) {
    const response = await apiFetch(`${API_BASE}/tickets/${encodeURIComponent(couponCode)}/qr`);
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not generate QR ticket");
    }
    return data;
}

async function verifyTicketInBackend(payloadOrCode, mode = "admit") {
    const trimmed = String(payloadOrCode || "").trim();
    const body = trimmed.toUpperCase().startsWith("CAMPUSPARTY|")
        ? { qrPayload: trimmed, mode }
        : { couponCode: trimmed, mode };
    const response = await apiFetch(`${API_BASE}/tickets/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
    });
    return await response.json();
}

async function fetchAttendanceFromBackend() {
    const response = await apiFetch(`${API_BASE}/attendance`);
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not load attendance");
    }
    appState.attendance = data;
    return data;
}

/* ==========================================================================
   TOASTS, SIDEBAR & FORM SYNC HELPERS
   ========================================================================== */
function showToast(message, type = "primary") {
    const container = document.getElementById("toastContainer");
    if (!container) return;

    const toastEl = document.createElement("div");
    const bgMap = {
        success: "bg-success text-white",
        danger: "bg-danger text-white",
        warning: "bg-warning text-dark",
        primary: "bg-dark text-white"
    };
    toastEl.className = `toast align-items-center ${bgMap[type] || bgMap.primary} border-0 shadow-lg rounded-3 mb-2`;
    toastEl.setAttribute("role", "alert");
    toastEl.innerHTML = `
        <div class="d-flex">
            <div class="toast-body fw-medium">${escapeHtml(message)}</div>
            <button type="button" class="btn-close ${type === "warning" ? "" : "btn-close-white"} me-2 m-auto" data-bs-dismiss="toast"></button>
        </div>
    `;
    container.appendChild(toastEl);
    const toast = new bootstrap.Toast(toastEl, { delay: 3400 });
    toast.show();
    toastEl.addEventListener("hidden.bs.toast", () => toastEl.remove());
}

function toggleSidebar(sidebarId) {
    const sidebar = document.getElementById(sidebarId);
    if (!sidebar) return;
    sidebar.classList.toggle("show");
    if (sidebar.previousElementSibling) {
        sidebar.previousElementSibling.classList.toggle("show");
    }
}

async function simulateGoogleFormSync(initiatedFrom) {
    const sampleNames = [
        { name: "Rohan Das", roll: `IT-2026-${Math.floor(100 + Math.random() * 899)}`, dept: "IT", phone: "9830554433", email: `rohan.${Math.floor(100 + Math.random() * 899)}@college.edu`, meal: "Non-Veg Meal" },
        { name: "Ananya Bose", roll: `ECE-2026-${Math.floor(100 + Math.random() * 899)}`, dept: "ECE", phone: "9830667788", email: `ananya.${Math.floor(100 + Math.random() * 899)}@college.edu`, meal: "Veg Meal" },
        { name: "Karan Sharma", roll: `ME-2026-${Math.floor(100 + Math.random() * 899)}`, dept: "Mechanical", phone: "9830991122", email: `karan.${Math.floor(100 + Math.random() * 899)}@college.edu`, meal: "Jain Meal" }
    ];
    const u = appState.currentUser;
    const pick = initiatedFrom === "student" && u
        ? {
            name: u.fullName,
            roll: u.rollNo,
            dept: u.department,
            phone: u.phone,
            email: u.email,
            meal: "Veg Meal"
        }
        : sampleNames[Math.floor(Math.random() * sampleNames.length)];

    const party = appState.parties[0] || { id: 1 };

    try {
        const result = await registerStudentInBackend({
            fullName: pick.name,
            rollNo: pick.roll,
            department: pick.dept,
            semester: "5th Sem",
            phone: pick.phone,
            email: pick.email,
            source: "Google Form",
            partyId: party.id,
            mealPreference: pick.meal
        });

        if (!result.success) {
            showToast(result.message || "Could not sync Google Form entry", "warning");
            return;
        }

        await fetchRegistrationsFromBackend();

        if (initiatedFrom === "student" && typeof renderStudentCouponsTable === "function") {
            renderStudentCouponsTable();
            switchStudentTab("studentCouponsTab", document.querySelectorAll("#studentSidebar .nav-link")[2]);
            showToast("Google Form entry saved to database! Awaiting payment.", "success");
        } else if (typeof renderAdminDashboard === "function") {
            renderAdminDashboard();
            showToast(`New Google Form entry (${pick.name}) saved to database!`, "success");
        }
    } catch (err) {
        showToast("Error saving entry: " + err.message, "danger");
    }
}

/* ==========================================================================
   SHARED QR TICKET MODAL LOADER (STUDENT & ADMIN)
   ========================================================================== */
async function openQrPassModalForBooking(modalId, prefix, studentIdOrCode) {
    const modalEl = document.getElementById(modalId);
    if (!modalEl) return;

    let reg = appState.registrations.find(
        (r) =>
            (r.studentId && r.studentId.toLowerCase() === String(studentIdOrCode).toLowerCase()) ||
            (r.couponCode && r.couponCode.toLowerCase() === String(studentIdOrCode).toLowerCase())
    );

    if (!reg) {
        try {
            await fetchRegistrationsFromBackend();
            reg = appState.registrations.find(
                (r) =>
                    (r.studentId && r.studentId.toLowerCase() === String(studentIdOrCode).toLowerCase()) ||
                    (r.couponCode && r.couponCode.toLowerCase() === String(studentIdOrCode).toLowerCase())
            );
        } catch {
            // fallback to direct ticket lookup
        }
    }

    const partyEl = document.getElementById(`${prefix}PartyName`);
    const mealEl = document.getElementById(`${prefix}MealType`);
    const nameEl = document.getElementById(`${prefix}StudentName`);
    const rollEl = document.getElementById(`${prefix}RollDept`);
    const dateEl = document.getElementById(`${prefix}DateVenue`);
    const menuEl = document.getElementById(`${prefix}Menu`);
    const codeEl = document.getElementById(`${prefix}UniqueCode`);
    const txnEl = document.getElementById(`${prefix}TxnInfo`);
    const badgeEl = document.getElementById(`${prefix}PassValidityBadge`);

    const qrImg = document.getElementById(`${prefix}QrImage`);
    const qrSvgBox = document.getElementById(`${prefix}QrSvgBox`);
    const qrLoading = document.getElementById(`${prefix}QrLoading`);
    const qrError = document.getElementById(`${prefix}QrError`);
    const dlBtn = document.getElementById(`${prefix}DownloadQrBtn`);
    const retryBtn = document.getElementById(`${prefix}QrRetryBtn`);

    if (reg) {
        if (partyEl) partyEl.textContent = reg.partyTitle;
        if (mealEl) mealEl.textContent = reg.mealType;
        if (nameEl) nameEl.textContent = reg.fullName;
        if (rollEl) rollEl.textContent = `${reg.rollNo} (${reg.department})`;
        if (dateEl) dateEl.textContent = `${reg.date} · ${reg.venue}`;
        if (menuEl) menuEl.textContent = reg.menu;
        if (codeEl) codeEl.textContent = reg.couponCode || reg.studentId;
        if (txnEl) txnEl.textContent = `Paid ₹${reg.totalAmount ?? reg.fee} · Txn #${reg.txnId}`;
    }

    const applyStatusBadge = (status, checkedInAt) => {
        if (!badgeEl) return;
        if (String(status).toLowerCase() === "redeemed") {
            badgeEl.textContent = checkedInAt ? `CHECKED IN · ${checkedInAt}` : "CHECKED IN & MEAL REDEEMED";
            badgeEl.style.borderColor = "#64748b";
            badgeEl.style.color = "#475569";
            badgeEl.style.background = "#f1f5f9";
        } else {
            badgeEl.textContent = "VALID FOR ENTRY & 1 MEAL";
            badgeEl.style.borderColor = "#16a34a";
            badgeEl.style.color = "#15803d";
            badgeEl.style.background = "#f0fdf4";
        }
    };

    applyStatusBadge(reg?.foodStatus || "Unused", null);

    if (qrImg) {
        qrImg.classList.add("d-none");
        qrImg.removeAttribute("src");
    }
    if (qrSvgBox) {
        qrSvgBox.classList.add("d-none");
        qrSvgBox.innerHTML = "";
    }
    if (qrError) qrError.classList.add("d-none");
    if (qrLoading) qrLoading.classList.remove("d-none");
    if (dlBtn) {
        dlBtn.href = "#";
        dlBtn.classList.add("disabled");
    }
    if (retryBtn) {
        retryBtn.onclick = () => openQrPassModalForBooking(modalId, prefix, studentIdOrCode);
    }

    bootstrap.Modal.getOrCreateInstance(modalEl).show();

    try {
        const lookupKey = (reg && (reg.couponCode || reg.studentId)) || studentIdOrCode;
        const ticketData = await fetchQrTicketData(lookupKey);
        const coupon = ticketData.coupon || {};
        const fullReg = ticketData.registration || reg;

        if (fullReg) {
            if (partyEl) partyEl.textContent = fullReg.partyTitle;
            if (mealEl) mealEl.textContent = fullReg.mealType;
            if (nameEl) nameEl.textContent = fullReg.fullName;
            if (rollEl) rollEl.textContent = `${fullReg.rollNo} (${fullReg.department})`;
            if (dateEl) dateEl.textContent = `${fullReg.date} · ${fullReg.venue}`;
            if (menuEl) menuEl.textContent = fullReg.menu;
            if (txnEl) txnEl.textContent = `Paid ₹${fullReg.totalAmount ?? fullReg.fee} · Txn #${fullReg.txnId}`;
        }
        if (codeEl && coupon.couponCode) codeEl.textContent = coupon.couponCode;
        applyStatusBadge(coupon.status || fullReg?.foodStatus || "Unused", coupon.checkedInAt);

        if (qrLoading) qrLoading.classList.add("d-none");

        if (qrImg && ticketData.qrDataUrl) {
            qrImg.onerror = () => {
                qrImg.classList.add("d-none");
                if (qrSvgBox && ticketData.qrSvg) {
                    qrSvgBox.innerHTML = ticketData.qrSvg;
                    qrSvgBox.classList.remove("d-none");
                }
            };
            qrImg.src = ticketData.qrDataUrl;
            qrImg.classList.remove("d-none");
        } else if (qrSvgBox && ticketData.qrSvg) {
            qrSvgBox.innerHTML = ticketData.qrSvg;
            qrSvgBox.classList.remove("d-none");
        }

        if (dlBtn && ticketData.qrDataUrl) {
            dlBtn.href = ticketData.qrDataUrl;
            dlBtn.download = `${coupon.couponCode || "campusparty-qr-pass"}.png`;
            dlBtn.classList.remove("disabled");
        }
    } catch (err) {
        if (qrLoading) qrLoading.classList.add("d-none");
        if (qrError) {
            qrError.classList.remove("d-none");
            const msgEl = qrError.querySelector(".qr-error-msg");
            if (msgEl) msgEl.textContent = err.message || "Could not load QR ticket";
        }
        showToast("Could not load QR ticket image: " + err.message, "warning");
    }
}