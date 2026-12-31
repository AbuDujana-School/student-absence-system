"use strict";
(() => {
  const API_URL = "https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/academic-performance";
  const API_KEY = "sb_publishable_xHm5_31UUMAQwpegIxhOTg_iiGdFLW5";
  const cachedOptions = new Map();
  const optionsRequests = new Map();

  function appToken() {
    try {
      const sessionToken = typeof appAuthSession !== "undefined" ? appAuthSession?.token : "";
      if (/^[a-f0-9]{64}$/i.test(String(sessionToken || ""))) return String(sessionToken);
      const token = typeof readAppAuthToken === "function" ? readAppAuthToken() : "";
      return /^[a-f0-9]{64}$/i.test(String(token || "")) ? String(token) : "";
    } catch (_) {
      return "";
    }
  }

  async function loadOptions(teacherName) {
    const target = String(teacherName || "").trim();
    if (cachedOptions.has(target)) return cachedOptions.get(target);
    if (optionsRequests.has(target)) return optionsRequests.get(target);
    const request = (async () => {
      const token = appToken();
      if (!token) throw new Error("يلزم تسجيل الدخول الآمن لتحميل خيارات الشعب والمواد.");
      const response = await fetch(API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: API_KEY,
          Authorization: "Bearer " + token
        },
        body: JSON.stringify({ action: "scope_options", teacher_name: target }),
        cache: "no-store",
        credentials: "omit"
      });
      let data = {};
      try { data = await response.json(); } catch (_) {}
      if (!response.ok) throw new Error(data.error || "تعذر تحميل خيارات نطاق التحصيل.");
      const rawRows = Array.isArray(data?.options?.options) ? data.options.options : [];
      const rows = rawRows
        .filter(row => row && typeof row.class_name === "string" && typeof row.subject_name === "string")
        .map(row => ({
          key: encodeURIComponent(row.class_name) + "~" + encodeURIComponent(row.subject_name),
          className: row.class_name,
          subjectName: row.subject_name
        }));
      const result = {
        rows,
        assignedSubjects: Array.isArray(data?.assigned_subjects)
          ? [...new Set(data.assigned_subjects.map(value => String(value || "").trim()).filter(Boolean))]
          : []
      };
      cachedOptions.set(target, result);
      return result;
    })();
    optionsRequests.set(target, request);
    try {
      return await request;
    } catch (error) {
      optionsRequests.delete(target);
      throw error;
    }
  }

  function encodeStoredPair(value) {
    const text = String(value || "");
    const separator = text.indexOf("\u001f");
    if (separator <= 0) return "";
    return encodeURIComponent(text.slice(0, separator)) + "~" + encodeURIComponent(text.slice(separator + 1));
  }

  function decodeEditorPair(value) {
    const text = String(value || "");
    const separator = text.indexOf("~");
    if (separator <= 0) return "";
    try {
      return decodeURIComponent(text.slice(0, separator)) + "\u001f" + decodeURIComponent(text.slice(separator + 1));
    } catch (_) {
      return "";
    }
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function createEditor() {
    const scopeInput = document.getElementById("perm_p_academicPerformanceScope");
    if (!scopeInput) return null;
    const section = scopeInput.closest("section");
    if (!section) return null;
    let host = document.getElementById("academicPerformanceExtraScopeEditor");
    if (host) return host;

    host = document.createElement("div");
    host.id = "academicPerformanceExtraScopeEditor";
    host.className = "mt-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 p-3 space-y-3";
    host.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <b class="text-xs font-black text-slate-800 dark:text-slate-100">إضافات يدوية لنطاق المعلم</b>
        <span data-count class="rounded-full bg-emerald-100 text-emerald-800 px-2 py-1 text-[10px] font-bold">0 إضافات</span>
      </div>
      <p data-mode-hint class="text-[11px] leading-5 text-slate-600 dark:text-slate-300"></p>
      <label class="block text-[11px] font-bold text-slate-700 dark:text-slate-200">
        ابحث عن الشعبة أو المادة
        <input data-search type="search" autocomplete="off" placeholder="مثال: 1/9 أو اللغة العربية"
          class="mt-1.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 text-xs">
      </label>
      <div data-leader-wrap class="rounded-lg border border-amber-200 dark:border-amber-900 p-2 space-y-1.5" hidden>
        <label class="block text-[11px] font-bold text-slate-700 dark:text-slate-200">
          المواد التي يشرف عليها المعلم الأول (تحديد صريح)
          <select data-leader-subjects multiple size="4" class="mt-1.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs"></select>
        </label>
        <small class="text-[10px] leading-5 text-slate-500 dark:text-slate-400">تُتاح جميع الشعب الفعلية للمواد المختارة فقط، ولا تُستنتج مادة الإشراف تلقائيًا بعد حفظ هذا التحديد.</small>
      </div>
      <div data-options class="max-h-56 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2">
        <p class="text-[11px] text-slate-500 p-2">جارٍ تحميل الشعب والمواد من الجدول النشط…</p>
      </div>
      <p class="text-[10px] leading-5 text-slate-500 dark:text-slate-400">
        الإضافة تمنح قراءة زوج محدد من الشعبة والمادة فقط. لا تضيف مواد غير موجودة في الجدول النشط، ولا تمنح رفع نتائج أو تعديلها أو اعتمادها.
      </p>`;
    const grid = scopeInput.closest(".grid");
    if (grid?.parentElement === section) grid.insertAdjacentElement("afterend", host);
    else section.appendChild(host);
    return host;
  }

  function updateCount(host) {
    const count = host.querySelector("[data-count]");
    const selected = host.querySelectorAll("[data-academic-pair]:checked").length;
    if (count) count.textContent = selected.toLocaleString("ar-OM") + " إضافات";
  }

  function updateModeHint(host) {
    const scope = document.getElementById("perm_p_academicPerformanceScope")?.value || "assigned";
    const entry = document.getElementById("perm_p_academicPerformance");
    host.hidden = !entry?.checked || scope === "school_read";
    const hint = host.querySelector("[data-mode-hint]");
    if (!hint) return;
    const leaderWrap = host.querySelector("[data-leader-wrap]");
    if (leaderWrap) leaderWrap.hidden = !entry?.checked || scope !== "subject_wide";
    if (scope === "subject_wide") {
      hint.textContent = "نطاق المعلم الأول: اختر أولاً المواد التي يشرف عليها صراحةً؛ سيُتاح له الاطلاع على جميع شعب تلك المواد فقط في الصفوف 9–12. الإضافات أدناه تظل أزواجاً محددة.";
    } else {
      hint.textContent = "النطاق الافتراضي: الشعب والمواد المسندة للمعلم في الجدول النشط. اختر هنا أي شعب/مواد إضافية يحتاج إلى الاطلاع عليها.";
    }
  }

  window.renderAcademicBeneficiaryScopeEditor = async function (permissions, teacherName) {
    const host = createEditor();
    if (!host) return;
    host.dataset.targetName = String(teacherName || "");
    const isAdmin = typeof isGeneralAdminUser === "function" &&
      typeof activeUser !== "undefined" && isGeneralAdminUser(activeUser);
    if (!isAdmin) {
      host.classList.add("hidden");
      return;
    }
    host.classList.remove("hidden");
    const entry = document.getElementById("perm_p_academicPerformance");
    host.hidden = !entry?.checked;
    const list = host.querySelector("[data-options]");
    const search = host.querySelector("[data-search]");
    if (list.dataset.loaded === "true" && host.dataset.loadedTarget === String(teacherName || "")) {
      const selected = new Set(Array.isArray(permissions?.academicPerformanceExtraScopes)
        ? permissions.academicPerformanceExtraScopes.filter(value => typeof value === "string").map(encodeStoredPair).filter(Boolean) : []);
      list.querySelectorAll("[data-academic-pair]").forEach(input => { input.checked = selected.has(input.value); });
      const leaderSelect=host.querySelector("[data-leader-subjects]");
      const storedLeader=Array.isArray(permissions?.academicPerformanceLeaderSubjects)?permissions.academicPerformanceLeaderSubjects:
        Array.isArray(permissions?.additionalAdminOverrides?.academicPerformanceLeaderSubjects)?permissions.additionalAdminOverrides.academicPerformanceLeaderSubjects:[];
      if(leaderSelect)for(const option of leaderSelect.options)option.selected=storedLeader.includes(option.value);
      updateModeHint(host);
      updateCount(host);
      return;
    }
    if (host.dataset.loadedTarget !== String(teacherName || "")) {
      list.dataset.loaded="false";host.dataset.ready="false";
    }
    try {
      const optionData = await loadOptions(teacherName);
      if (host.dataset.targetName !== String(teacherName || "")) return;
      const rows = optionData.rows;
      const storedLeaderSubjects = Array.isArray(permissions?.academicPerformanceLeaderSubjects)
        ? permissions.academicPerformanceLeaderSubjects
        : Array.isArray(permissions?.additionalAdminOverrides?.academicPerformanceLeaderSubjects)
          ? permissions.additionalAdminOverrides.academicPerformanceLeaderSubjects : optionData.assignedSubjects;
      const leaderSubjects = new Set(storedLeaderSubjects.map(value => String(value || "").trim()).filter(Boolean));
      const leaderSelect = host.querySelector("[data-leader-subjects]");
      const allSubjects = [...new Set(rows.map(row => row.subjectName))].sort((a,b)=>a.localeCompare(b,"ar"));
      if (leaderSelect) {
        leaderSelect.replaceChildren(...allSubjects.map(name => {
          const item=document.createElement("option");item.value=name;item.textContent=name;item.selected=leaderSubjects.has(name);return item;
        }));
      }
      const selected = new Set(Array.isArray(permissions?.academicPerformanceExtraScopes)
        ? permissions.academicPerformanceExtraScopes.filter(value => typeof value === "string").map(encodeStoredPair).filter(Boolean) : []);
      if (!rows.length) {
        list.innerHTML = '<p class="text-[11px] text-amber-700 p-2">لا توجد أزواج شعب ومواد في الجدول النشط.</p>';
        list.dataset.loaded = "true";
        host.dataset.ready = "true";
        return;
      }
      list.innerHTML = rows.map(row => `
        <label data-scope-option class="flex items-center gap-2 rounded-lg border border-slate-100 dark:border-slate-800 p-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/30">
          <input data-academic-pair type="checkbox" value="${escapeHtml(row.key)}" class="w-4 h-4 shrink-0 accent-emerald-700" ${selected.has(row.key) ? "checked" : ""}>
          <span class="min-w-0"><bdi dir="ltr" class="font-mono font-black">${escapeHtml(row.className)}</bdi><span class="mx-1 text-slate-400">—</span>${escapeHtml(row.subjectName)}</span>
        </label>`).join("");
      list.dataset.loaded = "true";
      host.dataset.loadedTarget=String(teacherName||"");
      host.dataset.ready = "true";
      list.addEventListener("change", () => updateCount(host));
      search.addEventListener("input", () => {
        const query = String(search.value || "").trim().toLocaleLowerCase("ar");
        list.querySelectorAll("[data-scope-option]").forEach(item => {
          item.hidden = query.length > 0 && !item.textContent.toLocaleLowerCase("ar").includes(query);
        });
      });
      updateCount(host);
      updateModeHint(host);
      document.getElementById("perm_p_academicPerformanceScope")?.addEventListener("change", () => updateModeHint(host));
      entry?.addEventListener("change", () => { host.hidden = !entry.checked; });
    } catch (error) {
      list.innerHTML = '<p class="text-[11px] text-red-700 p-2"></p>';
      list.firstElementChild.textContent = error?.message || "تعذر تحميل خيارات النطاق.";
      host.dataset.ready = "false";
    }
  };


  window.getAcademicBeneficiaryLeaderSubjects = function () {
    const host=document.getElementById("academicPerformanceExtraScopeEditor");
    if(!host||host.dataset.ready!=="true")return null;
    const select=host.querySelector("[data-leader-subjects]");
    return select?Array.from(select.selectedOptions).map(option=>option.value):[];
  };

  window.getAcademicBeneficiaryExtraScopes = function () {
    const host = document.getElementById("academicPerformanceExtraScopeEditor");
    if (!host || host.dataset.ready !== "true") return null;
    return Array.from(host.querySelectorAll("[data-academic-pair]:checked"))
      .map(input => decodeEditorPair(input.value))
      .filter(value => typeof value === "string" && value.includes("\u001f"));
  };
})();
