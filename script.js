let config = null;
let icons = {};
let languages = [];
let langData = null;
let langCode = null;
let currentIdx = 0;
let scoreHistory = [];
let userSex = null;
let finished = false;
let unitSystem = "metric";
const bmiDraft = {};

const DEFAULT_LANG = "en-US";
const FALLBACK_TITLE = "Diabetes Risk Assessment Quiz";
const langCache = {};
let switchId = 0;

async function getJSON(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.json();
}

async function getLang(code) {
    if (!langCache[code]) langCache[code] = await getJSON(`lang/${code}.json`);
    return langCache[code];
}

function pickInitialLang() {
    const codes = languages.map((l) => l.code);
    const saved = document.cookie.match(/(?:^|;\s*)lang=([^;]+)/)?.[1];
    if (saved && codes.includes(saved)) return saved;
    const htmlLang = document.documentElement.lang;
    if (codes.includes(htmlLang)) return htmlLang;
    return codes.includes(DEFAULT_LANG) ? DEFAULT_LANG : codes[0];
}

function buildLangSelect() {
    const select = document.getElementById("lang-select");
    select.innerHTML = "";
    languages.forEach((l) => {
        const opt = document.createElement("option");
        opt.value = l.code;
        opt.lang = l.code;
        opt.textContent = l.name;
        select.appendChild(opt);
    });
    select.addEventListener("change", () => switchLanguage(select.value));
}

function applyLanguage(code, data) {
    langCode = code;
    langData = data;

    const meta = languages.find((l) => l.code === code);
    document.documentElement.lang = code;
    document.documentElement.dir = meta?.dir ?? "ltr";

    document.title = data.meta?.title || FALLBACK_TITLE;
    const desc = data.meta?.description;
    if (desc) document.getElementById("meta-desc")?.setAttribute("content", desc);

    const select = document.getElementById("lang-select");
    select.value = code;
    select.setAttribute("aria-label", data.language?.label || "Language");
}

async function switchLanguage(code) {
    if (code === langCode) return;
    const id = ++switchId;

    let data;
    try {
        data = await getLang(code);
    } catch (e) {
        console.error(e);
        alert(langData?.language?.loadError || "Could not load language file.");
        document.getElementById("lang-select").value = langCode;
        return;
    }
    if (id !== switchId) return;

    applyLanguage(code, data);

    document.cookie = `lang=${code}; path=/; max-age=31536000; SameSite=Lax`;

    rerender();
}

function rerender() {
    if (finished) {
        showFinal();
        return;
    }
    loadStep({ quiet: true });
}

async function init() {
    try {
        [config, icons, languages] = await Promise.all([
            getJSON("config.json"),
            getJSON("icons.json"),
            getJSON("languages.json"),
        ]);
    } catch (e) {
        console.error(e);
        return;
    }

    buildLangSelect();

    let code = pickInitialLang();
    let data;
    try {
        data = await getLang(code);
    } catch (e) {
        console.error(e);
        code = languages[0].code;
        try {
            data = await getLang(code);
        } catch (e2) {
            console.error(e2);
            return;
        }
    }

    applyLanguage(code, data);
    loadStep();
}

function iconFor(key) {
    const d = icons[key];
    return d ? `<svg viewBox="0 -960 960 960"><path d="${d}"/></svg>` : "";
}

function shouldSkip(question) {
    const rule = config.skip?.[question.key];
    return Boolean(rule) && rule === userSex;
}

function loadStep({ quiet = false } = {}) {
    const content = document.getElementById("content-area");
    if (!quiet) {
        content.classList.remove("fade-in");
        void content.offsetWidth;
        content.classList.add("fade-in");
    }

    const data = langData.questions[currentIdx];

    if (shouldSkip(data)) {
        scoreHistory.push(0);
        currentIdx++;
        loadStep({ quiet });
        return;
    }

    let innerHTML = `
        <div class="icon-wrapper" aria-hidden="true">${iconFor(data.key)}</div>
        <h2 id="step-title" tabindex="-1">${data.q}</h2>
    `;

    if (data.isBMI) {
        innerHTML += buildBMIForm();
    } else {
        innerHTML += `<div class="button-group">`;
        data.a.forEach((ans) => {
            const clickAction = data.key === "sex" ? `handleSexClick('${ans.id}', ${ans.s})` : `next(${ans.s})`;
            innerHTML += `<button onclick="${clickAction}">${ans.t}</button>`;
        });
        innerHTML += `</div>`;
    }

    innerHTML += currentIdx > 0 ? `<button class="back-btn" onclick="goBack()">${langData.buttons.back}</button>` : "";
    content.innerHTML = innerHTML;

    const progress = (currentIdx / langData.questions.length) * 100;
    const progressBar = document.getElementById("progress");
    progressBar.style.width = progress + "%";
    progressBar.setAttribute("aria-valuenow", Math.round(progress));

    if (!quiet) document.getElementById("step-title").focus();
}

function buildBMIForm() {
    const { units, metric, imperial } = langData.bmi;

    const tab = (unit, label) =>
        `<button type="button" class="unit-tab" data-unit="${unit}" aria-pressed="${unit === unitSystem}" onclick="setUnit('${unit}')">${label}</button>`;

    const input = (id, label) =>
        `<input type="number" min="0" inputmode="decimal" id="${id}" class="input-field" placeholder="${label}" aria-label="${label}" value="${bmiDraft[id] ?? ""}" oninput="bmiDraft[this.id] = this.value">`;

    const fields =
        unitSystem === "imperial"
            ? `<div class="input-row">
                   ${input("ft-input", imperial.feet)}
                   ${input("in-input", imperial.inches)}
               </div>
               ${input("lb-input", imperial.weight)}`
            : `${input("h-input", metric.height)}
               ${input("w-input", metric.weight)}`;

    return `
        <div class="unit-tabs" role="group" aria-label="${units}">
            ${tab("metric", metric.label)}
            ${tab("imperial", imperial.label)}
        </div>
        <div class="button-group">
            ${fields}
            <button onclick="handleBMIScore()" style="background:var(--primary); color:white; border:none;">${langData.buttons.continue}</button>
        </div>
    `;
}

function setUnit(unit) {
    if (unit === unitSystem) return;
    unitSystem = unit;
    loadStep({ quiet: true });
    document.querySelector(`.unit-tab[data-unit="${unit}"]`).focus();
}

// Returns height in meters and weight in kilograms, whichever unit system is active.
function readBMIInputs() {
    const num = (id) => Number(document.getElementById(id).value);

    if (unitSystem === "imperial") {
        const ft = num("ft-input");
        const inches = num("in-input"); // empty counts as 0
        if (ft < 0 || inches < 0) return { h: 0, w: 0 };
        return { h: (ft * 12 + inches) * 0.0254, w: num("lb-input") * 0.45359237 };
    }

    return { h: num("h-input") / 100, w: num("w-input") };
}

function handleSexClick(id, score) {
    userSex = id;
    next(score);
}

function handleBMIScore() {
    const { h, w } = readBMIInputs();

    if (!h || !w || h <= 0 || w <= 0 || h > 3 || w > 500) {
        showError(langData.bmi.error);
        return;
    }

    const bmi = w / (h * h);
    const rule = config.bmi.find((r) => bmi >= r.min);
    next(rule ? rule.score : 0);
}

function showError(message) {
    let existingError = document.querySelector(".error-msg");
    if (!existingError) {
        const errorDiv = document.createElement("div");
        errorDiv.className = "error-msg";
        const container = document.querySelector(".button-group");
        container.parentNode.insertBefore(errorDiv, container);
        existingError = errorDiv;
    }
    existingError.textContent = message;
}

function next(s) {
    scoreHistory.push(s);
    currentIdx++;
    if (currentIdx < langData.questions.length) {
        loadStep();
    } else {
        showFinal();
    }
}

function goBack() {
    scoreHistory.pop();
    currentIdx--;
    while (currentIdx > 0 && shouldSkip(langData.questions[currentIdx])) {
        scoreHistory.pop();
        currentIdx--;
    }
    loadStep();
}

function showFinal() {
    finished = true;
    document.getElementById("progress").style.width = "100%";
    const totalScore = scoreHistory.reduce((a, b) => a + b, 0);
    const level = config.levels.find((l) => totalScore >= l.min);
    const status = langData.levels[level.index];

    document.getElementById("content-area").innerHTML = `
        <div class="fade-in">
            <h2>${langData.result.title}: ${totalScore}</h2>
            <div class="result-val ${level.css}">${status}</div>
            ${buildLevelsTable(level)}
            <p style="line-height:1.6; color:var(--muted-text);">${langData.result.message}</p>
            <button onclick="location.reload()" style="margin-top:25px; background:var(--primary); color:white; border:none; width:100%">${langData.buttons.retry}</button>
        </div>
    `;
}

function buildLevelsTable(activeLevel) {
    const fmt = new Intl.NumberFormat(langCode);
    const rows = config.levels
        .map((l, i) => {
            const max = i === 0 ? null : config.levels[i - 1].min - 1;
            const range =
                max === null
                    ? `${fmt.format(l.min)}+`
                    : l.min === max
                      ? fmt.format(l.min)
                      : `${fmt.format(l.min)}–${fmt.format(max)}`;
            return { ...l, range };
        })
        .reverse(); // low → high

    const body = rows
        .map((l) => {
            const active = l === rows.find((r) => r.index === activeLevel.index);
            return `<tr${active ? ' class="active" aria-current="true"' : ""}>
                <td><span class="level-pill ${l.css}">${langData.levels[l.index]}</span></td>
                <td>${l.range}</td>
            </tr>`;
        })
        .join("");

    return `
        <div class="levels">
            <p class="levels-caption" id="levels-caption">${langData.table.caption}</p>
            <div class="levels-wrap">
                <table class="levels-table" aria-labelledby="levels-caption">
                    <thead>
                        <tr>
                            <th scope="col">${langData.table.risk}</th>
                            <th scope="col">${langData.table.score}</th>
                        </tr>
                    </thead>
                    <tbody>${body}</tbody>
                </table>
            </div>
        </div>
    `;
}

init().finally(() => {
    document.getElementById("main-container").classList.remove("is-loading");
});
