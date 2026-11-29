const howItWorksSteps = [
    {
        icon: "bi-person-vcard",
        title: "Create your student account",
        copy: "Sign up with your name, roll number, department, phone number and college email. Your student details will be ready when you register for an event.",
        points: [
            "Use your college identity details",
            "Review or update your profile in the student portal"
        ]
    },
    {
        icon: "bi-calendar2-heart",
        title: "Pick an event & register",
        copy: "Browse the available college parties, check the date, venue and fee, then choose your event and meal preference in the student portal.",
        points: [
            "Choose a listed event and meal option",
            "Submit your registration through the portal"
        ]
    },
    {
        icon: "bi-wallet2",
        title: "Track your registration",
        copy: "Your registration appears in the student portal and admin dashboard. You can pay during registration or leave payment pending and return to it later.",
        points: [
            "See whether payment is pending or complete",
            "Admins can review the registration and payment status"
        ]
    },
    {
        icon: "bi-ticket-perforated",
        title: "Unlock your food coupon",
        copy: "After payment is marked complete, the portal creates a unique food coupon with your event and meal details. Open it from your registrations and print it or bring it on your device.",
        points: [
            "Your coupon is available only after payment",
            "Keep the unique coupon code handy for event day"
        ]
    },
    {
        icon: "bi-qr-code-scan",
        title: "Show up & get verified",
        copy: "At the event, show your coupon code to the food counter. An admin can verify it, mark it as redeemed, and prevent it from being used a second time.",
        points: [
            "The admin checks that the coupon is valid and paid",
            "A redeemed coupon cannot be used again"
        ]
    }
];

const howStepButtons = document.querySelectorAll(".how-step-button");

howStepButtons.forEach(button => {
    button.addEventListener("click", () => {
        const selectedIndex = Number(button.dataset.step);
        const step = howItWorksSteps[selectedIndex];

        if (!step) return;

        howStepButtons.forEach((stepButton, index) => {
            const isSelected = index === selectedIndex;
            stepButton.classList.toggle("active", isSelected);
            stepButton.setAttribute("aria-pressed", String(isSelected));
        });

        document.getElementById("stepDetailIcon").innerHTML = `<i class="bi ${step.icon}"></i>`;
        document.getElementById("stepDetailCount").textContent =
            `STEP ${String(selectedIndex + 1).padStart(2, "0")} / 05`;
        document.getElementById("stepDetailTitle").textContent = step.title;
        document.getElementById("stepDetailCopy").textContent = step.copy;

        const points = document.getElementById("stepDetailPoints");
        points.replaceChildren(...step.points.map(point => {
            const item = document.createElement("li");
            item.textContent = point;
            return item;
        }));

        document.getElementById("stepProgress").style.width =
            `${((selectedIndex + 1) / howItWorksSteps.length) * 100}%`;
        document.getElementById("stepProgressLabel").textContent =
            `${selectedIndex + 1} of ${howItWorksSteps.length} steps`;
    });
});
