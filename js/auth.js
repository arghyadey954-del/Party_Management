/* ==========================================================================
   AUTHENTICATION & ROLE ROUTING (index.html)
   ========================================================================== */
function updateLoginPlaceholder() {
    const role = document.getElementById("loginRole").value;
    const input = document.getElementById("loginIdentifier");
    const hint = document.getElementById("loginHintText");
    if (role === "admin") {
        input.value = "admin";
        if (hint) {
            hint.innerHTML = 'Demo Admin: <code class="font-mono-data">admin</code> &middot; Password: <code class="font-mono-data">party2026</code>';
        }
    } else {
        input.value = "CSE-2023-042";
        if (hint) {
            hint.innerHTML = 'Demo Student: <code class="font-mono-data">CSE-2023-042</code> &middot; Password: <code class="font-mono-data">party2026</code>';
        }
    }
}

async function handleLoginSubmit(e) {
    e.preventDefault();
    const role = document.getElementById("loginRole").value;
    const identifier = document.getElementById("loginIdentifier").value.trim();
    const password = document.getElementById("loginPassword").value;
    const errBox = document.getElementById("loginErrorBox");
    const btn = document.getElementById("loginSubmitBtn");

    errBox.classList.add("d-none");
    btn.disabled = true;

    try {
        await loginWithCredentials(role, identifier, password);
        window.location.href = role === "admin" ? "admin_dashboard.html" : "student_dashboard.html";
    } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("d-none");
    } finally {
        btn.disabled = false;
    }
}

async function handleRegisterSubmit(e) {
    e.preventDefault();
    const errBox = document.getElementById("registerErrorBox");
    const btn = document.getElementById("registerSubmitBtn");
    errBox.classList.add("d-none");
    btn.disabled = true;

    const payload = {
        fullName: document.getElementById("regName").value.trim(),
        rollNo: document.getElementById("regRollNo").value.trim(),
        phone: document.getElementById("regPhone").value.trim(),
        department: document.getElementById("regDept").value.trim(),
        semester: document.getElementById("regSem").value,
        email: document.getElementById("regEmail").value.trim(),
        password: document.getElementById("regPassword").value
    };

    try {
        await registerStudentAccount(payload);
        window.location.href = "student_dashboard.html";
    } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("d-none");
    } finally {
        btn.disabled = false;
    }
}

async function quickLogin(role) {
    try {
        await startDemoSession(role);
        window.location.href = role === "admin" ? "admin_dashboard.html" : "student_dashboard.html";
    } catch (err) {
        showToast(err.message || "Could not open demo portal", "danger");
    }
}