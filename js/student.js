/* ==========================================================================
   STUDENT DASHBOARD LOGIC (student_dashboard.html)
   ========================================================================== */
document.addEventListener("DOMContentLoaded", async () => {
    await initStudentDashboard();
});

async function initStudentDashboard() {
    const user = await fetchCurrentUser();
    if (!user || user.role !== "student") {
        document.getElementById("studentAuthGate").classList.remove("d-none");
        return;
    }
    document.getElementById("studentAuthGate").classList.add("d-none");
    syncStudentFormsAndHeader();

    try {
        await Promise.all([fetchPartiesFromBackend(), fetchRegistrationsFromBackend()]);
        renderStudentDashboard();
    } catch (err) {
        showToast("Error loading dashboard data: " + err.message, "danger");
    }
}

async function handleInlinePortalLogin(e, role) {
    e.preventDefault();
    const errEl = document.getElementById("gateLoginErr");
    errEl.classList.add("d-none");
    try {
        await loginWithCredentials(
            role,
            document.getElementById("gateLoginId").value.trim(),
            document.getElementById("gateLoginPw").value
        );
        await initStudentDashboard();
    } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove("d-none");
    }
}

async function continueAsDemo(role) {
    try {
        await startDemoSession(role);
        await initStudentDashboard();
    } catch (err) {
        showToast(err.message, "danger");
    }
}

function switchStudentTab(tabId, navEl) {
    document.querySelectorAll(".student-tab-pane").forEach((el) => el.classList.add("d-none"));
    document.getElementById(tabId).classList.remove("d-none");

    document.querySelectorAll("#studentSidebar .nav-link").forEach((link) => link.classList.remove("active"));
    if (navEl) navEl.classList.add("active");

    const titles = {
        studentPartiesTab: "College Parties & Events",
        studentRegFormTab: "Party Registration Form",
        studentCouponsTab: "My Payments & QR Passes",
        studentProfileTab: "Profile & Security"
    };
    document.getElementById("studentHeaderTitle").textContent = titles[tabId] || "Student Portal";

    document.getElementById("studentSidebar").classList.remove("show");
    document.querySelector("#studentDashboardView .sidebar-backdrop").classList.remove("show");
}

function syncStudentFormsAndHeader() {
    const u = appState.currentUser;
    if (!u) return;

    document.querySelectorAll(".studentDisplayName").forEach((el) => {
        el.textContent = u.fullName;
    });
    document.querySelectorAll(".studentDisplayRoll").forEach((el) => {
        el.textContent = u.rollNo;
    });

    renderAvatarElement(document.getElementById("studentTopAvatar"), u);
    renderAvatarElement(document.getElementById("studentProfilePhotoPreview"), u);

    const removeBtn = document.getElementById("studentRemovePhotoBtn");
    if (removeBtn) {
        removeBtn.disabled = !u.photoData;
    }

    document.getElementById("formStuName").value = u.fullName;
    document.getElementById("formStuRoll").value = u.rollNo;
    document.getElementById("formStuDept").value = u.department;
    document.getElementById("formStuSem").value = u.semester || "5th Sem";
    document.getElementById("formStuPhone").value = u.phone;
    document.getElementById("formStuEmail").value = u.email;

    document.getElementById("profStuName").value = u.fullName;
    document.getElementById("profStuRoll").value = u.rollNo;
    document.getElementById("profStuDept").value = u.department;
    document.getElementById("profStuSem").value = u.semester || "5th Sem";
    document.getElementById("profStuPhone").value = u.phone;
    document.getElementById("profStuEmail").value = u.email;
}

function renderStudentDashboard() {
    renderStudentParties();
    populatePartySelectDropdown();
    renderStudentCouponsTable();
}

function renderStudentParties() {
    const grid = document.getElementById("studentPartiesGrid");
    if (!appState.parties.length) {
        grid.innerHTML = `<div class="col-12"><div class="saas-card p-4 text-center text-muted">No upcoming parties published yet.</div></div>`;
        return;
    }

    grid.innerHTML = appState.parties
        .map(
            (p) => `
        <div class="col-md-6 col-xl-4">
            <div class="party-card h-100 d-flex flex-column">
                <div class="party-banner" style="background: ${escapeHtml(p.banner)};">
                    <i class="bi ${escapeHtml(p.icon)}"></i>
                </div>
                <div class="p-4 flex-grow-1 d-flex flex-column">
                    <div class="small text-muted mb-1 font-mono-data">
                        <span>${escapeHtml(p.date)}</span>
                        <span class="mx-1">&middot;</span>
                        <span>${escapeHtml(p.venue)}</span>
                    </div>
                    <div class="d-flex justify-content-between align-items-start gap-2 mb-3">
                        <h6 class="fw-bold mb-0">${escapeHtml(p.title)}</h6>
                        <span class="fw-bold text-primary font-mono-data text-nowrap">₹${Number(p.fee)}</span>
                    </div>
                    <div class="p-3 bg-light border rounded-3 small mb-3 flex-grow-1">
                        <div class="fw-semibold text-dark mb-1">Food Pass Includes</div>
                        <div class="text-muted">${escapeHtml(p.menu)}</div>
                    </div>
                    <button onclick="openPrefilledPartyForm(${Number(p.id)})" class="btn btn-portal-primary w-100 py-2 mt-auto">
                        Register &amp; Get QR Pass <i class="bi bi-arrow-right ms-1"></i>
                    </button>
                </div>
            </div>
        </div>
    `
        )
        .join("");
}

function populatePartySelectDropdown() {
    const select = document.getElementById("formPartySelect");
    select.innerHTML = appState.parties
        .map((p) => `<option value="${Number(p.id)}" data-fee="${Number(p.fee)}">${escapeHtml(p.title)} (₹${Number(p.fee)})</option>`)
        .join("");
    updateRegFeePreview();
}

function updateRegFeePreview() {
    const opt = document.getElementById("formPartySelect").selectedOptions[0];
    if (opt) {
        document.getElementById("regBtnFeeLabel").textContent = `₹${opt.dataset.fee}`;
    }
}

function openPrefilledPartyForm(partyId) {
    switchStudentTab("studentRegFormTab", document.querySelectorAll("#studentSidebar .nav-link")[1]);
    document.getElementById("formPartySelect").value = partyId;
    updateRegFeePreview();
}

async function handleStudentPartyRegSubmit(e) {
    e.preventDefault();
    const partyId = parseInt(document.getElementById("formPartySelect").value, 10);
    const payNow = document.getElementById("formPayChoice").value === "pay_now";

    const regPayload = {
        fullName: document.getElementById("formStuName").value.trim(),
        rollNo: document.getElementById("formStuRoll").value.trim(),
        department: document.getElementById("formStuDept").value.trim(),
        semester: document.getElementById("formStuSem").value,
        phone: document.getElementById("formStuPhone").value.trim(),
        email: document.getElementById("formStuEmail").value.trim(),
        source: "Web Portal",
        partyId,
        mealPreference: document.getElementById("formMealPref").value
    };

    try {
        const result = await registerStudentInBackend(regPayload);
        if (!result.success) {
            showToast(result.message || "Registration failed", "danger");
            return;
        }

        const registeredStudentId = result.registration ? result.registration.studentId : null;

        if (payNow && registeredStudentId) {
            const issueResult = await issueCouponInBackend(registeredStudentId);
            await fetchRegistrationsFromBackend();
            renderStudentCouponsTable();
            switchStudentTab("studentCouponsTab", document.querySelectorAll("#studentSidebar .nav-link")[2]);
            showToast(`Registration saved & fee verified! QR Pass ${issueResult.couponCode} unlocked.`, "success");
            await openFoodCouponModal(registeredStudentId);
        } else {
            await fetchRegistrationsFromBackend();
            renderStudentCouponsTable();
            switchStudentTab("studentCouponsTab", document.querySelectorAll("#studentSidebar .nav-link")[2]);
            showToast("Registration saved! Complete payment to unlock your QR entry pass.", "warning");
        }
    } catch (err) {
        showToast("Error submitting registration: " + err.message, "danger");
    }
}

function renderStudentQrPassesStrip() {
    const strip = document.getElementById("studentQrPassesStrip");
    if (!strip) return;
    const paidRegs = appState.registrations.filter((r) => r.paymentStatus === "Paid");
    if (!paidRegs.length) {
        strip.classList.add("d-none");
        strip.innerHTML = "";
        return;
    }

    strip.classList.remove("d-none");
    strip.innerHTML = paidRegs
        .map((r) => {
            const isRedeemed = r.foodStatus === "Redeemed";
            return `
            <div class="col-md-6 col-xl-4">
                <div class="saas-card p-3 h-100 d-flex flex-column justify-content-between">
                    <div>
                        <div class="d-flex justify-content-between align-items-center gap-2 mb-2">
                            <span class="font-mono-data fw-bold text-primary small">${escapeHtml(r.couponCode || r.studentId)}</span>
                            <span class="status-chip ${isRedeemed ? "status-neutral" : "status-success"}">
                                <i class="bi ${isRedeemed ? "bi-check2-all" : "bi-qr-code"}"></i>
                                ${isRedeemed ? "Checked In" : "Ready for Gate"}
                            </span>
                        </div>
                        <h6 class="fw-bold mb-1">${escapeHtml(r.partyTitle)}</h6>
                        <div class="small text-muted mb-2">${escapeHtml(r.date)} &middot; ${escapeHtml(r.mealType)}</div>
                    </div>
                    <button type="button" onclick="openFoodCouponModal('${escapeHtml(r.studentId)}')" class="btn ${isRedeemed ? "btn-outline-secondary" : "btn-portal-primary"} btn-sm w-100 mt-1">
                        <i class="bi bi-qr-code me-1"></i> Open Scannable QR Pass
                    </button>
                </div>
            </div>
        `;
        })
        .join("");
}

function renderStudentCouponsTable() {
    renderStudentQrPassesStrip();
    const tbody = document.getElementById("studentCouponsTableBody");
    const myRegs = appState.registrations;

    if (!myRegs.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="8" class="text-center py-4 text-muted">
                    No party registrations yet. Browse upcoming events to register.
                </td>
            </tr>
        `;
        return;
    }

    tbody.innerHTML = myRegs
        .map((r) => {
            const isPaid = r.paymentStatus === "Paid";
            const isPartial = r.paymentStatus === "Partial";
            const total = r.totalAmount ?? r.fee;
            const paid = r.advancePaid ?? (isPaid ? total : 0);
            const pending = r.pendingBalance ?? Math.max(0, total - paid);

            const statusBadge = isPaid
                ? `<span class="status-chip status-success"><i class="bi bi-check-circle-fill"></i> Paid</span>`
                : isPartial
                    ? `<span class="status-chip status-info"><i class="bi bi-pie-chart-fill"></i> Partial</span>`
                    : `<span class="status-chip status-warning"><i class="bi bi-hourglass-split"></i> Pending</span>`;

            return `
            <tr>
                <td>
                    <div class="fw-bold font-mono-data text-primary">${escapeHtml(r.studentId)}</div>
                    <small class="text-muted">${escapeHtml(r.source)}</small>
                </td>
                <td>
                    <div class="fw-semibold">${escapeHtml(r.partyTitle)}</div>
                    <small class="text-muted font-mono-data">${escapeHtml(r.date)}</small>
                </td>
                <td><span class="status-chip status-neutral">${escapeHtml(r.mealType)}</span></td>
                <td class="text-end fw-bold font-mono-data">₹${Number(total).toLocaleString()}</td>
                <td class="text-end text-success fw-semibold font-mono-data">₹${Number(paid).toLocaleString()}</td>
                <td class="text-end ${pending > 0 ? "text-warning fw-bold" : "text-muted"} font-mono-data">₹${Number(pending).toLocaleString()}</td>
                <td>${statusBadge}</td>
                <td>
                    <div class="d-flex flex-wrap gap-1">
                        ${
                            isPaid
                                ? `<button onclick="openFoodCouponModal('${escapeHtml(r.studentId)}')" class="btn btn-success btn-sm fw-semibold rounded-3 text-nowrap">
                                       <i class="bi bi-qr-code me-1"></i> QR Pass
                                   </button>`
                                : `<button onclick="openPaymentModal('${escapeHtml(r.studentId)}')" class="btn btn-warning btn-sm fw-semibold rounded-3 text-nowrap">
                                       <i class="bi bi-credit-card me-1"></i> Pay ₹${Number(pending)}
                                   </button>`
                        }
                        <button onclick="openStudentPaymentHistory('${escapeHtml(r.studentId)}')" class="btn btn-outline-secondary btn-sm rounded-3 text-nowrap">
                            History
                        </button>
                    </div>
                </td>
            </tr>
        `;
        })
        .join("");
}

function openPaymentModal(studentId) {
    const reg = appState.registrations.find((r) => r.studentId === studentId);
    if (!reg) return;
    const due = reg.pendingBalance ?? reg.fee;
    document.getElementById("payRegId").value = reg.studentId;
    document.getElementById("payRefLabel").textContent = `${reg.studentId} · ${reg.partyTitle}`;
    document.getElementById("payAmountLabel").textContent = `₹${Number(due).toLocaleString()}`;
    bootstrap.Modal.getOrCreateInstance(document.getElementById("paymentModal")).show();
}

async function confirmSimulatedPayment(e) {
    e.preventDefault();
    const regId = document.getElementById("payRegId").value;
    try {
        const result = await issueCouponInBackend(regId);
        if (result.success) {
            await fetchRegistrationsFromBackend();
            renderStudentCouponsTable();
            bootstrap.Modal.getOrCreateInstance(document.getElementById("paymentModal")).hide();
            showToast(`Payment verified! QR Pass ${result.couponCode} generated.`, "success");
            await openFoodCouponModal(regId);
        } else {
            showToast(result.message || "Payment verification failed", "danger");
        }
    } catch (err) {
        showToast("Error processing payment: " + err.message, "danger");
    }
}

async function openFoodCouponModal(studentId) {
    await openQrPassModalForBooking("foodCouponModal", "cp", studentId);
}

async function openStudentPaymentHistory(studentId) {
    try {
        const data = await fetchRegistrationPayments(studentId);
        const reg = data.registration;
        document.getElementById("stuPayHistSubtitle").textContent = `${reg.studentId} · ${reg.partyTitle}`;
        document.getElementById("stuPayHistSummary").innerHTML = `
            <div class="col-6 col-sm-3"><div class="p-2 bg-light border rounded-3"><small class="text-muted d-block">Booking</small><strong class="font-mono-data">₹${reg.baseAmount}</strong></div></div>
            <div class="col-6 col-sm-3"><div class="p-2 bg-light border rounded-3"><small class="text-muted d-block">Disc / Extra</small><strong class="font-mono-data">-₹${reg.discountAmount} / +₹${reg.extraCharges}</strong></div></div>
            <div class="col-6 col-sm-3"><div class="p-2 bg-light border rounded-3"><small class="text-muted d-block">Total Paid</small><strong class="text-success font-mono-data">₹${reg.advancePaid}</strong></div></div>
            <div class="col-6 col-sm-3"><div class="p-2 bg-light border rounded-3"><small class="text-muted d-block">Balance</small><strong class="text-warning font-mono-data">₹${reg.pendingBalance}</strong></div></div>
        `;
        document.getElementById("stuPayHistTimeline").innerHTML = data.history.length
            ? data.history
                  .map(
                      (h) => `
                <div class="timeline-entry d-flex justify-content-between align-items-start gap-3">
                    <div>
                        <div class="fw-semibold small">${escapeHtml(h.eventType)}</div>
                        <div class="small text-muted">${escapeHtml(h.note)}</div>
                        <div class="small text-muted font-mono-data">${escapeHtml(h.createdAt)} &middot; ${escapeHtml(h.recordedBy)}</div>
                    </div>
                    <div class="text-end font-mono-data small text-nowrap">
                        <div class="fw-bold ${h.amount > 0 ? "text-success" : "text-dark"}">${h.amount > 0 ? `+₹${h.amount}` : `Total ₹${h.totalAmount}`}</div>
                        <div class="text-muted">Bal ₹${h.pendingBalance}</div>
                    </div>
                </div>
            `
                  )
                  .join("")
            : `<div class="text-muted small">No payment history entries yet.</div>`;

        bootstrap.Modal.getOrCreateInstance(document.getElementById("studentPaymentHistoryModal")).show();
    } catch (err) {
        showToast(err.message, "danger");
    }
}

/* Profile Photo, Details & Password Management */
async function handleProfilePhotoFileSelect(event, _role) {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;

    try {
        const dataUrl = await resizeImageFileToDataUrl(file, 320);
        const res = await saveProfilePhoto(dataUrl);
        syncStudentFormsAndHeader();
        showToast(res.message || "Profile photo saved permanently", "success");
    } catch (err) {
        showToast(err.message, "danger");
    }
}

async function handleRemoveProfilePhoto(_role) {
    try {
        const res = await removeProfilePhotoApi();
        syncStudentFormsAndHeader();
        showToast(res.message || "Profile photo removed", "primary");
    } catch (err) {
        showToast(err.message, "danger");
    }
}

async function handleStudentProfileSave(e) {
    e.preventDefault();
    try {
        const res = await saveProfileInfo({
            fullName: document.getElementById("profStuName").value.trim(),
            rollNo: document.getElementById("profStuRoll").value.trim(),
            department: document.getElementById("profStuDept").value.trim(),
            semester: document.getElementById("profStuSem").value.trim(),
            phone: document.getElementById("profStuPhone").value.trim(),
            email: document.getElementById("profStuEmail").value.trim()
        });
        syncStudentFormsAndHeader();
        showToast(res.message || "Student details saved permanently!", "success");
    } catch (err) {
        showToast(err.message, "danger");
    }
}

async function handlePasswordUpdate(e, _role) {
    e.preventDefault();
    const currentPassword = document.getElementById("stuCurrentPw").value;
    const newPassword = document.getElementById("stuNewPw").value;
    const confirmPassword = document.getElementById("stuConfirmPw").value;

    try {
        const res = await updateAccountPassword(currentPassword, newPassword, confirmPassword);
        e.target.reset();
        showToast(res.message || "Password updated permanently!", "success");
    } catch (err) {
        showToast(err.message, "danger");
    }
}