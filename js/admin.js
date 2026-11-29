/* ==========================================================================
   ADMIN OPERATIONS DASHBOARD LOGIC (admin_dashboard.html)
   ========================================================================== */
let adminPayFilterValue = "all";
let qrCameraStream = null;
let qrScanRafId = null;
let lastScannedPayload = "";
let lastScannedAtMs = 0;
let attendancePollTimer = null;
let qrScanMode = "admit";
let selectedCameraDeviceId = "";
let qrScanBusy = false;

document.addEventListener("DOMContentLoaded", async () => {
    await initAdminDashboard();
    refreshCameraPermissionBadge();
});

async function initAdminDashboard() {
    const user = await fetchCurrentUser();
    if (!user || user.role !== "admin") {
        document.getElementById("adminAuthGate").classList.remove("d-none");
        return;
    }
    document.getElementById("adminAuthGate").classList.add("d-none");
    syncAdminProfileUI();

    try {
        await Promise.all([
            fetchPartiesFromBackend(),
            fetchRegistrationsFromBackend(),
            fetchAttendanceFromBackend()
        ]);
        renderAdminDashboard();
        startAttendancePolling();
    } catch (err) {
        showToast("Error loading admin data: " + err.message, "danger");
    }
}

function startAttendancePolling() {
    if (attendancePollTimer) clearInterval(attendancePollTimer);
    attendancePollTimer = setInterval(async () => {
        if (document.hidden) return;
        try {
            await fetchAttendanceFromBackend();
            renderAttendanceUI();
            updateAdminKPIs();
        } catch {
            // silent background refresh failure
        }
    }, 5000);
}

async function handleInlinePortalLogin(e, role) {
    e.preventDefault();
    const errEl = document.getElementById("gateAdminErr");
    errEl.classList.add("d-none");
    try {
        await loginWithCredentials(
            role,
            document.getElementById("gateAdminId").value.trim(),
            document.getElementById("gateAdminPw").value
        );
        await initAdminDashboard();
    } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove("d-none");
    }
}

async function continueAsDemo(role) {
    try {
        await startDemoSession(role);
        await initAdminDashboard();
    } catch (err) {
        showToast(err.message, "danger");
    }
}

function syncAdminProfileUI() {
    const u = appState.currentUser;
    if (!u) return;

    document.querySelectorAll(".adminDisplayName").forEach((el) => {
        el.textContent = u.fullName;
    });
    renderAvatarElement(document.getElementById("adminTopAvatar"), u);
    renderAvatarElement(document.getElementById("adminProfilePhotoPreview"), u);

    const removeBtn = document.getElementById("adminRemovePhotoBtn");
    if (removeBtn) {
        removeBtn.disabled = !u.photoData;
    }

    document.getElementById("profAdmName").value = u.fullName;
    document.getElementById("profAdmRoll").value = u.rollNo;
    document.getElementById("profAdmDept").value = u.department;
    document.getElementById("profAdmSem").value = u.semester || "Coordinator";
    document.getElementById("profAdmPhone").value = u.phone;
    document.getElementById("profAdmEmail").value = u.email;
}

function switchAdminTab(tabId, navEl) {
    document.querySelectorAll(".admin-tab-pane").forEach((el) => el.classList.add("d-none"));
    document.getElementById(tabId).classList.remove("d-none");

    document.querySelectorAll("#adminSidebar .nav-link").forEach((link) => link.classList.remove("active"));
    if (navEl) navEl.classList.add("active");

    const titles = {
        adminExcelTab: "Registrations, Billing & Excel Export",
        adminCounterTab: "QR Entry Scanner & Live Attendance",
        adminEventsTab: "Party Events & Invitation Fees",
        adminProfileTab: "Profile & Security"
    };
    document.getElementById("adminHeaderTitle").textContent = titles[tabId] || "Admin Console";

    if (tabId !== "adminCounterTab") {
        stopQrCameraScanner();
    } else {
        refreshAttendanceDashboard();
    }

    document.getElementById("adminSidebar").classList.remove("show");
    document.querySelector("#adminDashboardView .sidebar-backdrop").classList.remove("show");
}

function renderAdminDashboard() {
    updateAdminKPIs();
    renderAdminExcelTable();
    renderIssuedCouponsQuickList();
    renderAdminPartiesGrid();
    renderAttendanceUI();
}

function updateAdminKPIs() {
    const regs = appState.registrations;
    const total = regs.length;
    const paidRegs = regs.filter((r) => r.paymentStatus === "Paid");
    const collected = regs.reduce((sum, r) => sum + (Number(r.advancePaid) || 0), 0);
    const pendingTotal = regs.reduce((sum, r) => sum + (Number(r.pendingBalance) || 0), 0);
    const openBalancesCount = regs.filter((r) => (Number(r.pendingBalance) || 0) > 0).length;

    const att = appState.attendance?.summary;
    const issuedCount = att ? att.totalIssued : paidRegs.length;
    const checkedIn = att ? att.checkedInCount : paidRegs.filter((r) => r.foodStatus === "Redeemed").length;

    document.getElementById("kpiTotalStudents").textContent = total;
    document.getElementById("kpiPaidSubtext").textContent = `${paidRegs.length} fully paid`;
    document.getElementById("kpiFeesCollected").textContent = `₹${collected.toLocaleString()}`;
    document.getElementById("kpiPendingBalances").textContent = `₹${pendingTotal.toLocaleString()}`;
    document.getElementById("kpiPendingCount").textContent = `${openBalancesCount} open balance${openBalancesCount === 1 ? "" : "s"}`;
    document.getElementById("kpiCouponsRatio").textContent = `${checkedIn} / ${issuedCount}`;
}

function setAdminPayFilter(val, btn) {
    adminPayFilterValue = val;
    document.querySelectorAll("#adminPayFilterGroup .seg-btn").forEach((b) => b.classList.remove("active"));
    if (btn) btn.classList.add("active");
    renderAdminExcelTable();
}

function renderAdminExcelTable() {
    const q = document.getElementById("adminSheetSearch").value.trim().toLowerCase();

    const filtered = appState.registrations.filter((r) => {
        const matchText =
            !q ||
            (r.fullName && r.fullName.toLowerCase().includes(q)) ||
            (r.rollNo && r.rollNo.toLowerCase().includes(q)) ||
            (r.department && r.department.toLowerCase().includes(q)) ||
            (r.couponCode && r.couponCode.toLowerCase().includes(q));
        const matchPay = adminPayFilterValue === "all" || r.paymentStatus === adminPayFilterValue;
        return matchText && matchPay;
    });

    const tbody = document.getElementById("adminExcelTableBody");
    if (!filtered.length) {
        tbody.innerHTML = `<tr><td colspan="11" class="text-center py-4 text-muted">No matching registrations found.</td></tr>`;
        return;
    }

    tbody.innerHTML = filtered
        .map((r) => {
            const isPaid = r.paymentStatus === "Paid";
            const isPartial = r.paymentStatus === "Partial";
            const base = r.baseAmount ?? r.fee;
            const disc = r.discountAmount ?? 0;
            const extra = r.extraCharges ?? 0;
            const total = r.totalAmount ?? r.fee;
            const paid = r.advancePaid ?? (isPaid ? total : 0);
            const balance = r.pendingBalance ?? Math.max(0, total - paid);

            const statusChip = isPaid
                ? `<span class="status-chip status-success"><i class="bi bi-check-circle-fill"></i> Paid</span>`
                : isPartial
                    ? `<span class="status-chip status-info"><i class="bi bi-pie-chart-fill"></i> Partial</span>`
                    : `<span class="status-chip status-warning"><i class="bi bi-hourglass-split"></i> Pending</span>`;

            const foodChip =
                r.foodStatus === "Redeemed"
                    ? `<span class="status-chip status-neutral"><i class="bi bi-check2-all"></i> Admitted</span>`
                    : r.couponCode
                        ? `<span class="status-chip status-success"><i class="bi bi-qr-code"></i> ${escapeHtml(r.couponCode)}</span>`
                        : `<span class="text-muted small">Locked</span>`;

            return `
            <tr>
                <td>
                    <div class="fw-bold font-mono-data">${escapeHtml(r.studentId)}</div>
                    <div class="small text-muted font-mono-data">${escapeHtml(r.timestamp)}</div>
                </td>
                <td>
                    <div class="fw-semibold">${escapeHtml(r.fullName)}</div>
                    <div class="small text-muted font-mono-data">${escapeHtml(r.rollNo)} &middot; ${escapeHtml(r.department)}</div>
                </td>
                <td>
                    <div class="fw-medium">${escapeHtml(r.partyTitle)}</div>
                    <div class="small text-muted">${escapeHtml(r.mealType)} &middot; ${escapeHtml(r.source)}</div>
                </td>
                <td class="text-end font-mono-data">₹${Number(base).toLocaleString()}</td>
                <td class="text-end font-mono-data small">
                    <span class="text-success">-₹${Number(disc)}</span> / <span class="text-danger">+₹${Number(extra)}</span>
                </td>
                <td class="text-end fw-bold font-mono-data">₹${Number(total).toLocaleString()}</td>
                <td class="text-end text-success fw-semibold font-mono-data">₹${Number(paid).toLocaleString()}</td>
                <td class="text-end ${balance > 0 ? "text-warning fw-bold" : "text-muted"} font-mono-data">₹${Number(balance).toLocaleString()}</td>
                <td>${statusChip}</td>
                <td>${foodChip}</td>
                <td>
                    <div class="d-flex flex-nowrap gap-1">
                        <button onclick="openBillingEditorModal('${escapeHtml(r.studentId)}')" class="btn btn-outline-primary btn-sm rounded-3 text-nowrap" title="Edit Amount & Payment History">
                            <i class="bi bi-sliders me-1"></i> Edit Amount
                        </button>
                        ${
                            isPaid
                                ? `<button onclick="openAdminQrPassModal('${escapeHtml(r.studentId)}')" class="btn btn-outline-success btn-sm rounded-3 text-nowrap" title="View, Download or Print QR Pass">
                                       <i class="bi bi-qr-code me-1"></i> QR Pass
                                   </button>`
                                : `<button onclick="adminVerifyStudentPayment('${escapeHtml(r.studentId)}')" class="btn btn-success btn-sm rounded-3 text-nowrap" title="Mark Full Paid & Issue QR">
                                       Verify &amp; Issue
                                   </button>`
                        }
                    </div>
                </td>
            </tr>
        `;
        })
        .join("");
}

/* ==========================================================================
   AMOUNT EDITING & PAYMENT HISTORY MODAL
   ========================================================================== */
async function openBillingEditorModal(studentId) {
    try {
        const data = await fetchRegistrationPayments(studentId);
        const reg = data.registration;

        document.getElementById("billEditStudentId").value = reg.studentId;
        document.getElementById("billEditSubtitle").textContent = `${reg.studentId} · ${reg.fullName} (${reg.rollNo}) · ${reg.partyTitle}`;
        document.getElementById("billBaseAmount").value = reg.baseAmount ?? reg.fee;
        document.getElementById("billDiscountAmount").value = reg.discountAmount ?? 0;
        document.getElementById("billExtraCharges").value = reg.extraCharges ?? 0;
        document.getElementById("billAdvancePaid").value = reg.advancePaid ?? 0;
        document.getElementById("billAddPayment").value = 0;
        document.getElementById("billNote").value = "";
        document.getElementById("billErrorBox").classList.add("d-none");

        recalculateBillingPreview();
        renderBillingHistoryList(data.history);

        bootstrap.Modal.getOrCreateInstance(document.getElementById("billingEditorModal")).show();
    } catch (err) {
        showToast(err.message, "danger");
    }
}

function recalculateBillingPreview() {
    const base = Math.max(0, parseInt(document.getElementById("billBaseAmount").value, 10) || 0);
    const discount = Math.max(0, parseInt(document.getElementById("billDiscountAmount").value, 10) || 0);
    const extra = Math.max(0, parseInt(document.getElementById("billExtraCharges").value, 10) || 0);
    const advance = Math.max(0, parseInt(document.getElementById("billAdvancePaid").value, 10) || 0);
    const addPayment = Math.max(0, parseInt(document.getElementById("billAddPayment").value, 10) || 0);

    const total = Math.max(0, base - discount + extra);
    const paid = advance + addPayment;
    const pending = Math.max(0, total - paid);

    document.getElementById("billPreviewTotal").textContent = `₹${total.toLocaleString()}`;
    document.getElementById("billPreviewPaid").textContent = `₹${paid.toLocaleString()}`;
    document.getElementById("billPreviewPending").textContent = `₹${pending.toLocaleString()}`;
}

function renderBillingHistoryList(history) {
    const container = document.getElementById("billHistoryTimeline");
    if (!history || !history.length) {
        container.innerHTML = `<div class="text-muted small">No billing adjustments recorded yet.</div>`;
        return;
    }
    container.innerHTML = history
        .map(
            (h) => `
        <div class="timeline-entry d-flex justify-content-between align-items-start gap-3">
            <div>
                <div class="fw-semibold small">${escapeHtml(h.eventType)}</div>
                <div class="small text-muted">${escapeHtml(h.note)}</div>
                <div class="small text-muted font-mono-data">${escapeHtml(h.createdAt)} &middot; ${escapeHtml(h.recordedBy)}</div>
            </div>
            <div class="text-end font-mono-data small text-nowrap">
                <div class="fw-bold ${h.amount > 0 ? "text-success" : "text-dark"}">
                    ${h.amount > 0 ? `+₹${Number(h.amount)} paid` : `Total ₹${Number(h.totalAmount)}`}
                </div>
                <div class="text-muted">Bal ₹${Number(h.pendingBalance)}</div>
            </div>
        </div>
    `
        )
        .join("");
}

async function handleBillingEditorSubmit(e) {
    e.preventDefault();
    const studentId = document.getElementById("billEditStudentId").value;
    const errBox = document.getElementById("billErrorBox");
    errBox.classList.add("d-none");

    const payload = {
        baseAmount: parseInt(document.getElementById("billBaseAmount").value, 10) || 0,
        discountAmount: parseInt(document.getElementById("billDiscountAmount").value, 10) || 0,
        extraCharges: parseInt(document.getElementById("billExtraCharges").value, 10) || 0,
        advancePaid: parseInt(document.getElementById("billAdvancePaid").value, 10) || 0,
        addPayment: parseInt(document.getElementById("billAddPayment").value, 10) || 0,
        note: document.getElementById("billNote").value.trim() || "Admin billing update"
    };

    try {
        const res = await updateRegistrationBilling(studentId, payload);
        await Promise.all([fetchRegistrationsFromBackend(), fetchAttendanceFromBackend()]);
        renderAdminDashboard();
        renderBillingHistoryList(res.history);

        document.getElementById("billAdvancePaid").value = res.registration.advancePaid;
        document.getElementById("billAddPayment").value = 0;
        document.getElementById("billNote").value = "";
        recalculateBillingPreview();

        showToast(res.message || "Billing recalculated and saved!", "success");
    } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("d-none");
    }
}

async function adminVerifyStudentPayment(studentId) {
    try {
        const result = await issueCouponInBackend(studentId);
        if (result.success) {
            await Promise.all([fetchRegistrationsFromBackend(), fetchAttendanceFromBackend()]);
            renderAdminDashboard();
            showToast(result.message || `QR Pass issued for ${studentId}`, "success");
            await openAdminQrPassModal(studentId);
        } else {
            showToast(result.message || "Failed to issue pass", "danger");
        }
    } catch (err) {
        showToast("Error issuing pass: " + err.message, "danger");
    }
}

async function openAdminQrPassModal(studentIdOrCode) {
    await openQrPassModalForBooking("adminFoodCouponModal", "admCp", studentIdOrCode);
}

/* Excel (.xlsx) Export */
function exportToExcelXLSX() {
    const rows = appState.registrations.map((r) => ({
        "Timestamp": r.timestamp,
        "Student ID": r.studentId,
        "Full Name": r.fullName,
        "University Roll No": r.rollNo,
        "Department": r.department,
        "Semester": r.semester,
        "Phone": r.phone,
        "Email": r.email,
        "Source": r.source,
        "Party Event": r.partyTitle,
        "Meal Preference": r.mealType,
        "Booking Amount (INR)": r.baseAmount ?? r.fee,
        "Discount (INR)": r.discountAmount ?? 0,
        "Extra Charges (INR)": r.extraCharges ?? 0,
        "Total Amount (INR)": r.totalAmount ?? r.fee,
        "Advance Paid (INR)": r.advancePaid ?? 0,
        "Pending Balance (INR)": r.pendingBalance ?? 0,
        "Payment Status": r.paymentStatus,
        "Transaction ID": r.txnId,
        "QR Pass Code": r.couponCode || "NOT_ISSUED",
        "Entry / Food Status": r.foodStatus
    }));

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Party_Registrations");
    XLSX.writeFile(workbook, "College_Party_Registrations_2026.xlsx");
    showToast("Downloaded College_Party_Registrations_2026.xlsx!", "success");
}

/* ==========================================================================
   QR ENTRY CAMERA SCANNER, VERIFICATION & LIVE ATTENDANCE
   ========================================================================== */
function setQrScanMode(mode, btn) {
    qrScanMode = mode === "preview" ? "preview" : "admit";
    document.querySelectorAll("#qrScanModeGroup .seg-btn").forEach((b) => b.classList.remove("active"));
    if (btn) btn.classList.add("active");
}

function updateCameraPermBadge(state, labelOverride) {
    const badge = document.getElementById("cameraPermBadge");
    if (!badge) return;
    badge.className = "status-chip";
    if (state === "granted") {
        badge.classList.add("status-success");
        badge.innerHTML = `<i class="bi bi-camera-video-fill"></i> ${escapeHtml(labelOverride || "Camera Permitted")}`;
    } else if (state === "denied") {
        badge.classList.add("status-warning");
        badge.innerHTML = `<i class="bi bi-camera-video-off"></i> ${escapeHtml(labelOverride || "Permission Needed")}`;
    } else {
        badge.classList.add("status-neutral");
        badge.innerHTML = `<i class="bi bi-camera-video"></i> ${escapeHtml(labelOverride || "Camera Ready")}`;
    }
}

async function refreshCameraPermissionBadge() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        updateCameraPermBadge("denied", "Use Photo / Image");
        return;
    }
    if (navigator.permissions && navigator.permissions.query) {
        try {
            const status = await navigator.permissions.query({ name: "camera" });
            updateCameraPermBadge(status.state, status.state === "granted" ? "Camera Permitted" : status.state === "denied" ? "Camera Blocked" : "Camera Ready");
            status.onchange = () => {
                updateCameraPermBadge(status.state, status.state === "granted" ? "Camera Permitted" : status.state === "denied" ? "Camera Blocked" : "Camera Ready");
                if (status.state === "granted") {
                    document.getElementById("cameraPermHelp")?.classList.add("d-none");
                }
            };
        } catch {
            // Permissions API for camera not supported in all browsers
        }
    }
}

async function populateCameraDeviceList() {
    const select = document.getElementById("cameraDeviceSelect");
    if (!select || !navigator.mediaDevices?.enumerateDevices) return;
    try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter((d) => d.kind === "videoinput");
        if (videoInputs.length <= 1) {
            select.classList.add("d-none");
            return;
        }
        select.innerHTML = videoInputs
            .map(
                (cam, idx) =>
                    `<option value="${escapeHtml(cam.deviceId)}">${escapeHtml(cam.label || `Camera ${idx + 1}`)}</option>`
            )
            .join("");
        if (selectedCameraDeviceId && videoInputs.some((c) => c.deviceId === selectedCameraDeviceId)) {
            select.value = selectedCameraDeviceId;
        } else if (qrCameraStream) {
            const activeTrack = qrCameraStream.getVideoTracks()[0];
            const activeId = activeTrack?.getSettings?.().deviceId;
            if (activeId) {
                selectedCameraDeviceId = activeId;
                select.value = activeId;
            }
        }
        select.classList.remove("d-none");
    } catch {
        select.classList.add("d-none");
    }
}

async function switchQrCameraDevice() {
    const select = document.getElementById("cameraDeviceSelect");
    selectedCameraDeviceId = select ? select.value : "";
    if (qrCameraStream) {
        stopQrCameraScanner();
        await startQrCameraScanner();
    }
}

function playScanTone(kind) {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = kind === "error" ? "sawtooth" : "sine";
        osc.frequency.value = kind === "success" ? 880 : kind === "warn" ? 520 : 260;
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
        osc.start();
        osc.stop(ctx.currentTime + 0.17);
        osc.onended = () => ctx.close().catch(() => {});
    } catch {
        // ignore audio errors
    }
}

async function openPreferredCameraStream() {
    if (selectedCameraDeviceId) {
        try {
            return await navigator.mediaDevices.getUserMedia({
                video: { deviceId: { exact: selectedCameraDeviceId } },
                audio: false
            });
        } catch {
            selectedCameraDeviceId = "";
        }
    }
    try {
        return await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: { ideal: "environment" },
                width: { ideal: 1280 },
                height: { ideal: 720 }
            },
            audio: false
        });
    } catch (firstErr) {
        if (firstErr?.name === "NotAllowedError" || firstErr?.name === "SecurityError") {
            throw firstErr;
        }
        return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }
}

async function startQrCameraScanner() {
    const video = document.getElementById("qrVideo");
    const reticle = document.getElementById("qrReticle");
    const placeholder = document.getElementById("qrScannerPlaceholder");
    const startBtn = document.getElementById("startCameraBtn");
    const stopBtn = document.getElementById("stopCameraBtn");
    const statusText = document.getElementById("qrScannerStatusText");
    const permHelp = document.getElementById("cameraPermHelp");
    const permHelpMsg = document.getElementById("cameraPermHelpMsg");

    permHelp?.classList.add("d-none");

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        updateCameraPermBadge("denied", "Camera Unavailable");
        if (permHelp && permHelpMsg) {
            permHelpMsg.textContent = "Live camera streaming requires HTTPS or a supported browser. Use Snap QR Photo or Upload QR Image below.";
            permHelp.classList.remove("d-none");
        }
        statusText.textContent = "Live camera unavailable — use photo or image upload";
        showToast("Live camera is unavailable here; you can snap a QR photo or upload an image.", "warning");
        return;
    }

    stopQrCameraScanner();

    try {
        statusText.textContent = "Requesting camera permission...";
        qrCameraStream = await openPreferredCameraStream();
        video.srcObject = qrCameraStream;
        video.setAttribute("playsinline", "true");
        await video.play();

        updateCameraPermBadge("granted", "Camera Live");
        await populateCameraDeviceList();

        video.classList.remove("d-none");
        reticle.classList.remove("d-none");
        placeholder.classList.add("d-none");
        startBtn.classList.add("d-none");
        stopBtn.classList.remove("d-none");
        statusText.textContent = "Camera live — hold QR pass steady inside frame";

        const nativeDetector =
            typeof window.BarcodeDetector === "function"
                ? new window.BarcodeDetector({ formats: ["qr_code"] })
                : null;
        let lastFrameCheck = 0;

        const scanFrame = async (ts) => {
            if (!qrCameraStream) return;
            if (!qrScanBusy && video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0 && ts - lastFrameCheck >= 140) {
                lastFrameCheck = ts;
                let detectedText = "";

                if (nativeDetector) {
                    try {
                        const codes = await nativeDetector.detect(video);
                        if (codes && codes.length && codes[0].rawValue) {
                            detectedText = codes[0].rawValue;
                        }
                    } catch {
                        // fall back to jsQR below
                    }
                }

                if (!detectedText && typeof window.jsQR === "function") {
                    const canvas = document.getElementById("qrScanCanvas");
                    const maxDim = 720;
                    let w = video.videoWidth;
                    let h = video.videoHeight;
                    if (w > maxDim || h > maxDim) {
                        const scale = maxDim / Math.max(w, h);
                        w = Math.round(w * scale);
                        h = Math.round(h * scale);
                    }
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext("2d", { willReadFrequently: true });
                    ctx.drawImage(video, 0, 0, w, h);
                    const imgData = ctx.getImageData(0, 0, w, h);
                    const decoded = window.jsQR(imgData.data, imgData.width, imgData.height, {
                        inversionAttempts: "attemptBoth"
                    });
                    if (decoded && decoded.data) {
                        detectedText = decoded.data;
                    }
                }

                if (detectedText) {
                    const now = Date.now();
                    if (detectedText !== lastScannedPayload || now - lastScannedAtMs > 2800) {
                        lastScannedPayload = detectedText;
                        lastScannedAtMs = now;
                        statusText.textContent = "QR detected — verifying ticket...";
                        qrScanBusy = true;
                        validateAndRedeemCoupon(detectedText, qrScanMode).finally(() => {
                            qrScanBusy = false;
                            if (qrCameraStream) {
                                statusText.textContent = "Camera live — ready for next guest";
                            }
                        });
                    }
                }
            }
            qrScanRafId = requestAnimationFrame(scanFrame);
        };
        qrScanRafId = requestAnimationFrame(scanFrame);
    } catch (err) {
        updateCameraPermBadge("denied", "Camera Blocked");
        const name = err?.name || "";
        let friendlyMsg = "Allow camera access in your browser site settings and click Retry, or use Snap QR Photo / Upload QR Image.";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
            friendlyMsg = "Camera permission was denied or blocked by browser/iframe settings. Click the camera icon in your browser address bar to allow access, or use Snap QR Photo below.";
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
            friendlyMsg = "No camera hardware was found on this device. Use Upload QR Image or manual code entry instead.";
        } else if (name === "NotReadableError" || name === "TrackStartError") {
            friendlyMsg = "Your camera is currently being used by another app. Close the other app and click Retry.";
        }
        if (permHelp && permHelpMsg) {
            permHelpMsg.textContent = friendlyMsg;
            permHelp.classList.remove("d-none");
        }
        statusText.textContent = "Camera unavailable — use photo or manual entry";
        showToast("Camera could not start: " + (err?.message || "permission denied"), "warning");
    }
}

function stopQrCameraScanner() {
    if (qrScanRafId) {
        cancelAnimationFrame(qrScanRafId);
        qrScanRafId = null;
    }
    if (qrCameraStream) {
        qrCameraStream.getTracks().forEach((t) => t.stop());
        qrCameraStream = null;
    }
    const video = document.getElementById("qrVideo");
    if (video) {
        video.srcObject = null;
        video.classList.add("d-none");
    }
    document.getElementById("qrReticle")?.classList.add("d-none");
    document.getElementById("qrScannerPlaceholder")?.classList.remove("d-none");
    document.getElementById("startCameraBtn")?.classList.remove("d-none");
    document.getElementById("stopCameraBtn")?.classList.add("d-none");
    refreshCameraPermissionBadge();
    const statusText = document.getElementById("qrScannerStatusText");
    if (statusText) statusText.textContent = "Scanner idle";
}

function decodeQrFromImageElement(img) {
    if (typeof window.jsQR !== "function") return null;
    const canvas = document.getElementById("qrScanCanvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const trySizes = [Math.max(img.width, img.height), 900, 520];
    for (const targetMax of trySizes) {
        const scale = Math.min(1, targetMax / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const pad = 20;
        canvas.width = w + pad * 2;
        canvas.height = h + pad * 2;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, pad, pad, w, h);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = window.jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: "attemptBoth"
        });
        if (decoded && decoded.data) return decoded.data;
    }
    return null;
}

function handleQrImageFileUpload(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;

    const statusText = document.getElementById("qrScannerStatusText");
    statusText.textContent = "Reading QR from image...";
    const reader = new FileReader();
    reader.onload = async () => {
        const img = new Image();
        img.onload = async () => {
            let decodedData = null;
            if (typeof window.BarcodeDetector === "function") {
                try {
                    const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
                    const found = await detector.detect(img);
                    if (found && found.length && found[0].rawValue) {
                        decodedData = found[0].rawValue;
                    }
                } catch {
                    // fall back to jsQR
                }
            }
            if (!decodedData) {
                decodedData = decodeQrFromImageElement(img);
            }
            if (!decodedData) {
                statusText.textContent = "No QR code found in image";
                playScanTone("error");
                showToast("Could not detect a QR code in that image. Try cropping closer to the QR square.", "warning");
                return;
            }
            statusText.textContent = "QR decoded from image";
            validateAndRedeemCoupon(decodedData, qrScanMode);
        };
        img.onerror = () => {
            statusText.textContent = "Invalid image file";
            showToast("Could not read that image file.", "danger");
        };
        img.src = reader.result;
    };
    reader.readAsDataURL(file);
}

function handleVerifyCouponCounter(e) {
    e.preventDefault();
    const code = document.getElementById("counterCouponInput").value.trim();
    if (!code) return;
    validateAndRedeemCoupon(code, qrScanMode);
}

function renderScannerResultCard(result, payloadOrCode) {
    const resultBox = document.getElementById("counterResultBox");
    resultBox.className = "p-3 rounded-3 border";

    const coupon = result.coupon;
    const avatarInner = result.guestPhoto
        ? `<img src="${escapeHtml(result.guestPhoto)}" alt="${escapeHtml(coupon?.studentName || "Guest")}">`
        : escapeHtml(getInitials(coupon?.studentName || "GP"));

    if (result.success && result.previewOnly && coupon) {
        resultBox.classList.add("border-primary", "bg-primary", "bg-opacity-10");
        resultBox.innerHTML = `
            <div class="d-flex align-items-center justify-content-between flex-wrap gap-3">
                <div class="d-flex align-items-center gap-3 min-w-0">
                    <div class="avatar-circle">${avatarInner}</div>
                    <div class="min-w-0">
                        <span class="status-chip status-info mb-1"><i class="bi bi-patch-check-fill"></i> Valid Pass (Preview)</span>
                        <div class="fw-bold text-dark text-truncate">${escapeHtml(coupon.studentName)} <span class="text-muted font-mono-data">(${escapeHtml(coupon.rollNo)})</span></div>
                        <div class="small text-muted">${escapeHtml(coupon.partyTitle)} &middot; <strong>${escapeHtml(coupon.mealType)}</strong></div>
                    </div>
                </div>
                <button type="button" onclick="validateAndRedeemCoupon('${escapeHtml(payloadOrCode)}', 'admit')" class="btn btn-success btn-sm px-3 fw-semibold rounded-3 text-nowrap">
                    <i class="bi bi-check2-circle me-1"></i> Admit Guest
                </button>
            </div>
        `;
        return;
    }

    if (result.success && coupon) {
        resultBox.classList.add("border-success", "bg-success", "bg-opacity-10");
        resultBox.innerHTML = `
            <div class="d-flex align-items-center gap-3">
                <div class="avatar-circle">${avatarInner}</div>
                <div class="min-w-0">
                    <span class="status-chip status-success mb-1"><i class="bi bi-check-circle-fill"></i> Admitted &amp; Checked In</span>
                    <div class="fw-bold text-dark text-truncate">${escapeHtml(coupon.studentName)} <span class="text-muted font-mono-data">(${escapeHtml(coupon.rollNo)})</span></div>
                    <div class="small text-muted">${escapeHtml(coupon.partyTitle)} &middot; <strong>${escapeHtml(coupon.mealType)}</strong> &middot; <code class="font-mono-data">${escapeHtml(coupon.couponCode)}</code></div>
                </div>
            </div>
        `;
        return;
    }

    if (result.alreadyRedeemed && coupon) {
        resultBox.classList.add("border-warning", "bg-warning", "bg-opacity-10");
        resultBox.innerHTML = `
            <div class="d-flex align-items-center gap-3">
                <div class="avatar-circle">${avatarInner}</div>
                <div class="min-w-0">
                    <span class="status-chip status-warning mb-1"><i class="bi bi-shield-exclamation"></i> Duplicate Entry Blocked</span>
                    <div class="fw-bold text-dark text-truncate">${escapeHtml(coupon.studentName)} <span class="text-muted font-mono-data">(${escapeHtml(coupon.rollNo)})</span></div>
                    <div class="small text-dark">${escapeHtml(result.message)}</div>
                </div>
            </div>
        `;
        return;
    }

    resultBox.classList.add("border-danger", "bg-danger", "bg-opacity-10");
    resultBox.innerHTML = `<strong class="text-danger"><i class="bi bi-x-octagon-fill me-1"></i>${escapeHtml(result.message || "Invalid QR ticket")}</strong>`;
}

async function validateAndRedeemCoupon(payloadOrCode, modeOverride) {
    const mode = modeOverride || "admit";
    const resultBox = document.getElementById("counterResultBox");
    resultBox.classList.remove("d-none");

    try {
        const result = await verifyTicketInBackend(payloadOrCode, mode);
        renderScannerResultCard(result, payloadOrCode);

        if (result.success) {
            playScanTone("success");
            if (!result.previewOnly) {
                document.getElementById("counterCouponInput").value = "";
                await Promise.all([fetchRegistrationsFromBackend(), fetchAttendanceFromBackend()]);
                renderAdminDashboard();
            }
            showToast(result.message, "success");
        } else if (result.alreadyRedeemed) {
            playScanTone("warn");
            await fetchAttendanceFromBackend();
            renderAttendanceUI();
            updateAdminKPIs();
            showToast(result.message, "warning");
        } else {
            playScanTone("error");
            await fetchAttendanceFromBackend();
            renderAttendanceUI();
            showToast(result.message || "Invalid QR ticket", "danger");
        }
    } catch (err) {
        playScanTone("error");
        resultBox.className = "p-3 rounded-3 border border-danger bg-danger bg-opacity-10";
        resultBox.innerHTML = `<strong class="text-danger">Verification Error: ${escapeHtml(err.message)}</strong>`;
        showToast("Error verifying ticket: " + err.message, "danger");
    }
}

async function refreshAttendanceDashboard() {
    try {
        await fetchAttendanceFromBackend();
        renderAttendanceUI();
        updateAdminKPIs();
    } catch (err) {
        showToast(err.message, "danger");
    }
}

function renderAttendanceUI() {
    const att = appState.attendance;
    if (!att) return;

    const { totalIssued, checkedInCount, pendingArrivalCount, duplicateAttemptsBlocked } = att.summary;
    const pct = totalIssued > 0 ? Math.round((checkedInCount / totalIssued) * 100) : 0;

    document.getElementById("attCheckedInCount").textContent = checkedInCount;
    document.getElementById("attPendingCount").textContent = pendingArrivalCount;
    document.getElementById("attBlockedCount").textContent = duplicateAttemptsBlocked;
    document.getElementById("attProgressBar").style.width = `${pct}%`;
    document.getElementById("attProgressPct").textContent = `${pct}% (${checkedInCount}/${totalIssued})`;

    document.getElementById("attPartyBreakdown").innerHTML = (att.byParty || [])
        .map(
            (p) => `
        <div class="d-flex justify-content-between align-items-center p-2 bg-light border rounded-3 small">
            <span class="fw-medium text-truncate me-2">${escapeHtml(p.partyTitle)}</span>
            <span class="font-mono-data fw-bold text-nowrap">${Number(p.checkedIn || 0)} / ${Number(p.totalTickets || 0)}</span>
        </div>
    `
        )
        .join("");

    const feed = document.getElementById("entryLogsFeed");
    const logs = att.logs || [];
    if (!logs.length) {
        feed.innerHTML = `<div class="text-muted small">No gate scans logged yet.</div>`;
        return;
    }

    feed.innerHTML = logs
        .map((log) => {
            const chip =
                log.scanResult === "ADMITTED"
                    ? `<span class="status-chip status-success"><i class="bi bi-check-circle-fill"></i> Admitted</span>`
                    : log.scanResult === "DUPLICATE_BLOCKED"
                        ? `<span class="status-chip status-warning"><i class="bi bi-shield-exclamation"></i> Duplicate</span>`
                        : `<span class="status-chip status-danger"><i class="bi bi-x-circle-fill"></i> Invalid</span>`;

            return `
            <div class="timeline-entry d-flex justify-content-between align-items-center gap-2">
                <div class="min-w-0">
                    <div class="fw-semibold small text-truncate">${escapeHtml(log.studentName)} <span class="text-muted font-mono-data">(${escapeHtml(log.couponCode)})</span></div>
                    <div class="small text-muted font-mono-data">${escapeHtml(log.scannedAt)} &middot; ${escapeHtml(log.mealType)}</div>
                </div>
                ${chip}
            </div>
        `;
        })
        .join("");
}

function renderIssuedCouponsQuickList() {
    const list = document.getElementById("issuedCouponsQuickList");
    const paidRegs = appState.registrations.filter((r) => r.paymentStatus === "Paid" && r.couponCode);
    if (!paidRegs.length) {
        list.innerHTML = `<div class="text-muted small">No QR passes issued yet.</div>`;
        return;
    }
    list.innerHTML = paidRegs
        .map(
            (r) => `
        <div class="list-group-item d-flex justify-content-between align-items-center gap-2 px-0">
            <div class="min-w-0">
                <code class="fw-bold text-primary font-mono-data">${escapeHtml(r.couponCode)}</code>
                <div class="small text-muted text-truncate">${escapeHtml(r.fullName)} (${escapeHtml(r.rollNo)}) &middot; ${escapeHtml(r.mealType)}</div>
            </div>
            <div class="d-flex flex-nowrap gap-1">
                <button onclick="openAdminQrPassModal('${escapeHtml(r.studentId)}')" class="btn btn-sm btn-outline-primary rounded-3 text-nowrap" title="View & Download QR Ticket">
                    <i class="bi bi-qr-code"></i>
                </button>
                <button onclick="validateAndRedeemCoupon('${escapeHtml(r.couponCode)}', 'admit')" class="btn btn-sm ${r.foodStatus === "Redeemed" ? "btn-outline-secondary" : "btn-outline-success"} rounded-3 text-nowrap">
                    ${r.foodStatus === "Redeemed" ? "Test Duplicate" : "Admit"}
                </button>
            </div>
        </div>
    `
        )
        .join("");
}

/* Parties Management */
function renderAdminPartiesGrid() {
    document.getElementById("adminPartiesGrid").innerHTML = appState.parties
        .map(
            (p) => `
        <div class="col-md-4">
            <div class="saas-card p-4 h-100 d-flex flex-column">
                <div class="d-flex justify-content-between align-items-center mb-2">
                    <span class="small text-muted font-mono-data">${escapeHtml(p.date)}</span>
                    <h5 class="fw-bold text-primary mb-0 font-mono-data">₹${Number(p.fee)}</h5>
                </div>
                <h6 class="fw-bold mt-1">${escapeHtml(p.title)}</h6>
                <p class="text-muted small mb-2"><i class="bi bi-geo-alt me-1"></i>${escapeHtml(p.venue)}</p>
                <p class="small text-muted mb-0 mt-auto"><strong>Menu:</strong> ${escapeHtml(p.menu)}</p>
            </div>
        </div>
    `
        )
        .join("");
}

async function handleAddPartyEvent(e) {
    e.preventDefault();
    const title = document.getElementById("newPartyTitle").value.trim();
    const venue = document.getElementById("newPartyVenue").value.trim();
    const date = document.getElementById("newPartyDate").value;
    const menu = document.getElementById("newPartyMenu").value.trim();
    const fee = parseInt(document.getElementById("newPartyFee").value, 10);

    try {
        const result = await addPartyToBackend({ title, venue, date, menu, fee });
        if (result.success) {
            e.target.reset();
            bootstrap.Modal.getInstance(document.getElementById("addPartyEventModal")).hide();
            await Promise.all([fetchPartiesFromBackend(), fetchAttendanceFromBackend()]);
            renderAdminDashboard();
            showToast(result.message || "New college party event published!", "success");
        } else {
            showToast(result.message || "Failed to publish party event", "danger");
        }
    } catch (err) {
        showToast("Error publishing event: " + err.message, "danger");
    }
}

/* Admin Profile Photo, Personal Details & Password Management */
async function handleProfilePhotoFileSelect(event, _role) {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;

    try {
        const dataUrl = await resizeImageFileToDataUrl(file, 320);
        const res = await saveProfilePhoto(dataUrl);
        syncAdminProfileUI();
        showToast(res.message || "Profile photo saved permanently", "success");
    } catch (err) {
        showToast(err.message, "danger");
    }
}

async function handleRemoveProfilePhoto(_role) {
    try {
        const res = await removeProfilePhotoApi();
        syncAdminProfileUI();
        showToast(res.message || "Profile photo removed", "primary");
    } catch (err) {
        showToast(err.message, "danger");
    }
}

async function handleAdminProfileSave(e) {
    e.preventDefault();
    try {
        const res = await saveProfileInfo({
            fullName: document.getElementById("profAdmName").value.trim(),
            rollNo: document.getElementById("profAdmRoll").value.trim(),
            department: document.getElementById("profAdmDept").value.trim(),
            semester: document.getElementById("profAdmSem").value.trim(),
            phone: document.getElementById("profAdmPhone").value.trim(),
            email: document.getElementById("profAdmEmail").value.trim()
        });
        syncAdminProfileUI();
        showToast(res.message || "Coordinator profile saved permanently!", "success");
    } catch (err) {
        showToast(err.message, "danger");
    }
}

async function handlePasswordUpdate(e, _role) {
    e.preventDefault();
    const currentPassword = document.getElementById("admCurrentPw").value;
    const newPassword = document.getElementById("admNewPw").value;
    const confirmPassword = document.getElementById("admConfirmPw").value;

    try {
        const res = await updateAccountPassword(currentPassword, newPassword, confirmPassword);
        e.target.reset();
        showToast(res.message || "Password updated permanently!", "success");
    } catch (err) {
        showToast(err.message, "danger");
    }
}