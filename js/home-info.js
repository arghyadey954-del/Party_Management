const supportSearch = document.getElementById("supportSearch");
const supportFaqItems = Array.from(document.querySelectorAll(".support-faq-item"));
const clearSupportSearch = document.getElementById("clearSupportSearch");
const supportNoResults = document.getElementById("supportNoResults");

function filterSupportFaqs() {
    const query = supportSearch.value.trim().toLocaleLowerCase();
    let visibleCount = 0;

    supportFaqItems.forEach(item => {
        const matches = item.textContent.toLocaleLowerCase().includes(query);
        item.hidden = !matches;
        if (!matches) item.open = false;
        if (matches) visibleCount += 1;
    });

    clearSupportSearch.hidden = query.length === 0;
    supportNoResults.hidden = visibleCount > 0;
}

supportSearch.addEventListener("input", filterSupportFaqs);
clearSupportSearch.addEventListener("click", () => {
    supportSearch.value = "";
    filterSupportFaqs();
    supportSearch.focus();
});
