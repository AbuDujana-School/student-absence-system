(() => {
  "use strict";
  if (window.__teacherLessonNotificationsLoaded) return;
  window.__teacherLessonNotificationsLoaded = true;

  const style = document.createElement("style");
  style.textContent = `
    #teacherLessonNoticeLauncher{position:fixed;inset-inline-end:16px;top:calc(env(safe-area-inset-top,0px) + 16px);z-index:11980;border:1px solid rgba(45,212,191,.45);border-radius:999px;padding:10px 15px;background:linear-gradient(135deg,#12344d,#087e83);color:#fff;font:800 13px Tajawal,Arial,sans-serif;box-shadow:0 10px 28px rgba(8,47,73,.24);display:none}
    #teacherLessonNoticePanel{position:fixed;inset-inline:14px;top:calc(env(safe-area-inset-top,0px) + 64px);z-index:11990;max-width:440px;margin-inline:auto;border:1px solid rgba(45,212,191,.32);border-radius:22px;padding:16px;background:rgba(248,252,253,.97);color:#183653;box-shadow:0 22px 60px rgba(15,35,55,.25);backdrop-filter:blur(18px);display:none;font-family:Tajawal,Arial,sans-serif}
    #teacherLessonNoticePanel[data-open="true"]{display:block}
    #teacherLessonNoticePanel button{border-radius:12px;padding:9px 12px;font:800 12px Tajawal,Arial,sans-serif}
    #teacherLessonNoticePanel .tln-primary{background:#087e83;color:#fff}
    #teacherLessonNoticePanel .tln-secondary{background:#e8f1f4;color:#183653}
    #teacherLessonNoticePanel .tln-muted{font-size:11px;color:#64748b;line-height:1.7}
    #teacherLessonNoticePanel .tln-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    #teacherLessonNoticeToast{position:fixed;inset-inline:18px;top:calc(env(safe-area-inset-top,0px) + 70px);z-index:12010;margin:auto;max-width:400px;border-radius:14px;padding:12px 16px;background:#12344d;color:white;box-shadow:0 12px 32px #0f172a33;font:700 13px Tajawal,Arial,sans-serif;display:none}
    @media(max-width:480px){#teacherLessonNoticeLauncher{top:calc(env(safe-area-inset-top,0px) + 10px);inset-inline-end:10px;padding:9px 12px;font-size:12px}#teacherLessonNoticePanel{inset-inline:9px;top:calc(env(safe-area-inset-top,0px) + 56px)}}
  `;
  document.head.appendChild(style);

  const launcher = document.createElement("button");
  launcher.id = "teacherLessonNoticeLauncher";
  launcher.type = "button";
  launcher.textContent = "🔔 تنبيهات الحصص";
  launcher.setAttribute("aria-expanded", "false");
  const panel = document.createElement("section");
  panel.id = "teacherLessonNoticePanel";
  panel.dir = "rtl";
  panel.setAttribute("aria-label", "إعدادات تنبيهات الحصص");
  panel.innerHTML = `
    <div class="tln-row"><div><div style="font-size:16px;font-weight:900">تنبيهات حصصي</div><div id="tlnTeacher" class="tln-muted">مرتبطة بحساب المعلم الحالي</div></div><button type="button" id="tlnClose" class="tln-secondary" aria-label="إغلاق">✕</button></div>
    <div style="height:1px;background:#dce8ec;margin:13px 0"></div>
    <p class="tln-muted">ستصلك تنبيهات الحصص المسندة إليك فقط بعد تفعيل إشعارات هذا الجهاز. يعمل الإرسال في الخلفية بعد اكتمال إعداد خدمة Push.</p>
    <div class="tln-row" style="margin-top:13px"><button type="button" id="tlnEnable" class="tln-primary">تفعيل إشعارات الهاتف</button><button type="button" id="tlnDisable" class="tln-secondary">إيقاف هذا الجهاز</button></div>
    <div class="tln-row" style="margin-top:10px"><button type="button" id="tlnTestSound" class="tln-secondary">♪ اختبار النغمة</button><span id="tlnStatus" class="tln-muted" role="status">جارٍ التحقق من الجاهزية…</span></div>
    <div class="tln-muted" style="margin-top:12px">ملاحظة: صوت الإشعار الخارجي يخضع لإعدادات الهاتف ووضع الصامت والتركيز.</div>
  `;
  const toast = document.createElement("div");
  toast.id = "teacherLessonNoticeToast";
  toast.setAttribute("role", "status");
  document.body.append(launcher, panel, toast);

  const status = (message) => { const node = document.getElementById("tlnStatus"); if (node) node.textContent = message; };
  const showToast = (message) => { toast.textContent = message; toast.style.display = "block"; setTimeout(() => { toast.style.display = "none"; }, 3600); };
  const apiUrl = () => String(typeof SA_API_URL !== "undefined" ? SA_API_URL : "").replace(/\/student-affairs(?:\?.*)?$/, "/teacher-push-subscriptions");
  const token = () => typeof readAppAuthToken === "function" ? readAppAuthToken() : "";
  const request = async (body) => {
    const authToken = token();
    if (!authToken) throw new Error("انتهت جلسة الدخول. سجّل الدخول مجدداً.");
    const endpoint = apiUrl();
    if (!endpoint || endpoint === window.SA_API_URL) throw new Error("خدمة اشتراكات الإشعارات غير متاحة في هذه النسخة.");
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": (typeof SA_API_KEY !== "undefined" ? SA_API_KEY : ""), "Authorization": "Bearer " + authToken },
      body: JSON.stringify(body), cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "تعذر تنفيذ طلب الإشعارات.");
    return data;
  };
  const decodeKey = (base64) => {
    const padded = String(base64).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(base64).length + 3) % 4);
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  };
  const encodeSubscription = (subscription) => subscription.toJSON();
  const getRegistration = async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("هذا المتصفح لا يدعم إشعارات Push.");
    return await navigator.serviceWorker.ready;
  };
  const currentUser = () => window.activeUser || (typeof activeUser !== "undefined" ? activeUser : null);
  const canShow = () => {
    const user = currentUser();
    return !(typeof IS_UI_REVIEW_PREVIEW !== "undefined" && IS_UI_REVIEW_PREVIEW) && user && user.type === "teacher" &&
      typeof hasUnexpiredAppAuthSession === "function" && hasUnexpiredAppAuthSession();
  };

  launcher.addEventListener("click", () => {
    const opening = panel.dataset.open !== "true";
    panel.dataset.open = opening ? "true" : "false";
    launcher.setAttribute("aria-expanded", String(opening));
  });
  document.getElementById("tlnClose").addEventListener("click", () => {
    panel.dataset.open = "false";
    launcher.setAttribute("aria-expanded", "false");
  });
  document.getElementById("tlnTestSound").addEventListener("click", async () => {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error("الصوت غير مدعوم في هذا المتصفح.");
      const context = new AudioContextClass();
      await context.resume();
      const notes = [660, 880];
      notes.forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, context.currentTime + index * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.11, context.currentTime + index * 0.16 + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + index * 0.16 + 0.14);
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(context.currentTime + index * 0.16);
        oscillator.stop(context.currentTime + index * 0.16 + 0.15);
      });
      setTimeout(() => context.close().catch(() => {}), 700);
      showToast("تم تشغيل نغمة الاختبار.");
    } catch (error) { showToast(error.message || "تعذر تشغيل النغمة."); }
  });
  document.getElementById("tlnEnable").addEventListener("click", async () => {
    try {
      if (!canShow()) throw new Error("سجّل الدخول بحساب المعلم أولاً.");
      if (!("Notification" in window)) throw new Error("الإشعارات غير مدعومة في هذا المتصفح.");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("لم تمنح إذن الإشعارات. تحقق من إعدادات المتصفح.");
      const registration = await getRegistration();
      const { publicKey } = await request({ action: "public_key" });
      if (!publicKey) throw new Error("مفتاح Push العام غير مهيأ على الخادم بعد.");
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: decodeKey(publicKey)
      });
      await request({ action: "subscribe", subscription: encodeSubscription(subscription) });
      status("تم تفعيل هذا الجهاز.");
      showToast("تم تسجيل اشتراك الإشعارات لهذا الجهاز.");
    } catch (error) { status(error.message || "تعذر التفعيل."); showToast(error.message || "تعذر تفعيل الإشعارات."); }
  });
  document.getElementById("tlnDisable").addEventListener("click", async () => {
    try {
      const registration = await getRegistration();
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) { status("لا يوجد اشتراك نشط."); return; }
      await request({ action: "unsubscribe", endpoint: subscription.endpoint });
      await subscription.unsubscribe();
      status("تم إيقاف إشعارات هذا الجهاز.");
      showToast("تم إلغاء اشتراك هذا الجهاز.");
    } catch (error) { status(error.message || "تعذر الإيقاف."); showToast(error.message || "تعذر إيقاف الإشعارات."); }
  });

  const refreshVisibility = () => {
    const allowed = canShow() && !document.body.classList.contains("login-mode");
    launcher.style.display = allowed ? "block" : "none";
    if (!allowed) panel.dataset.open = "false";
    const user = currentUser();
    const name = document.getElementById("tlnTeacher");
    if (name && user?.name) name.textContent = "مرحباً " + user.name + " — التنبيهات لجدولك فقط";
    if (allowed) status("جاهز لربط Push بعد إعداد مفاتيح الخادم.");
  };
  refreshVisibility();
  document.addEventListener("visibilitychange", refreshVisibility);
  window.addEventListener("focus", refreshVisibility);
  const observer = new MutationObserver(refreshVisibility);
  observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "TEACHER_LESSON_NOTIFICATION") {
        showToast(String(event.data.title || "تنبيه الحصة") + (event.data.body ? " — " + event.data.body : ""));
      }
    });
  }
})();
