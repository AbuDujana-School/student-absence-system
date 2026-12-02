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
    #teacherLessonNoticePanel .tln-history{max-height:180px;overflow:auto;display:grid;gap:7px;margin-top:9px}
    #teacherLessonNoticePanel .tln-history-item{padding:9px 10px;border:1px solid #e1eaee;border-radius:12px;background:#fff;font-size:12px;line-height:1.6}
    #teacherLessonNoticePanel .tln-history-item strong{display:block;color:#12344d;font-size:12px}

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
    <div class="tln-row" style="margin-top:10px"><button type="button" id="tlnTestSound" class="tln-secondary">♪ اختبار النغمة</button><button type="button" id="tlnSoundToggle" class="tln-secondary">كتم الصوت</button></div>
    <div id="tlnStatus" class="tln-muted" role="status" style="margin-top:7px">جارٍ التحقق من الجاهزية…</div>
    <div style="height:1px;background:#dce8ec;margin:13px 0"></div>
    <div class="tln-row"><strong style="font-size:13px">سجل إشعارات اليوم</strong><button type="button" id="tlnRefreshHistory" class="tln-secondary">تحديث</button></div>
    <div id="tlnHistory" class="tln-history" aria-live="polite"><div class="tln-muted">سيظهر هنا سجل الإشعارات التي تم تسليمها إلى أحد الأجهزة المرتبطة بحسابك اليوم.</div></div>
    <div class="tln-muted" style="margin-top:12px">ملاحظة: صوت الإشعار الخارجي يخضع لإعدادات الهاتف ووضع الصامت والتركيز.</div>
  `;
  const toast = document.createElement("div");
  toast.id = "teacherLessonNoticeToast";
  toast.setAttribute("role", "status");
  document.body.append(launcher, panel, toast);

  const status = (message) => { const node = document.getElementById("tlnStatus"); if (node) node.textContent = message; };
  const showToast = (message) => { toast.textContent = message; toast.style.display = "block"; setTimeout(() => { toast.style.display = "none"; }, 3600); };
  let audioContext = null;
  let soundEnabled = true;
  try { soundEnabled = localStorage.getItem("teacherLessonSoundEnabled") !== "false"; } catch {}
  const updateSoundButton = () => {
    const button = document.getElementById("tlnSoundToggle");
    if (button) button.textContent = soundEnabled ? "كتم الصوت" : "تفعيل الصوت";
  };
  async function playAlertTone() {
    if (!soundEnabled) return false;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return false;
    try {
      if (!audioContext || audioContext.state === "closed") audioContext = new AudioContextClass();
      await audioContext.resume();
      [660, 880].forEach((frequency, index) => {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        const start = audioContext.currentTime + index * 0.16;
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.10, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
        oscillator.connect(gain).connect(audioContext.destination);
        oscillator.start(start);
        oscillator.stop(start + 0.15);
      });
      return true;
    } catch { return false; }
  }
  function historyTitle(item) {
    const names = ["الأولى","الثانية","الثالثة","الرابعة","الخامسة","السادسة","السابعة","الثامنة"];
    return item.kind === "start"
      ? "بدأت الحصة " + (names[Number(item.period) - 1] || item.period)
      : "تذكير نهاية الحصة " + (names[Number(item.period) - 1] || item.period);
  }
  function historyBody(item) {
    const labels = Array.isArray(item.class_sections) ? item.class_sections.map(value => {
      if (typeof value === "string") return value;
      if (value && typeof value === "object") return String(value.label || value.name || value.className || "");
      return "";
    }).filter(Boolean) : [];
    const classText = labels.length ? labels.join("، ") : "راجع جدولك";
    const subject = String(item.subject || "").trim();
    const subjectText = subject ? " • " + subject : "";
    if (item.kind === "start") {
      const time = new Intl.DateTimeFormat("ar-OM", { timeZone:"Asia/Muscat", hour:"2-digit", minute:"2-digit" }).format(new Date(item.scheduled_at));
      return "الصف " + classText + subjectText + " • " + time;
    }
    return "تبقّت دقيقتان على نهاية الحصة • الصف " + classText + subjectText;
  }
  async function loadTodayHistory() {
    const host = document.getElementById("tlnHistory");
    if (!host) return;
    host.textContent = "جارٍ تحميل سجل اليوم…";
    try {
      const result = await request({ action: "history" });
      host.replaceChildren();
      if (!Array.isArray(result.items) || !result.items.length) {
        const empty = document.createElement("div");
        empty.className = "tln-muted";
        empty.textContent = "لا توجد إشعارات تم تسليمها إلى أحد الأجهزة المرتبطة بحسابك اليوم.";
        host.appendChild(empty);
        return;
      }
      for (const item of result.items) {
        const row = document.createElement("div");
        row.className = "tln-history-item";
        const title = document.createElement("strong");
        title.textContent = historyTitle(item);
        const body = document.createElement("span");
        body.textContent = historyBody(item);
        row.append(title, body);
        host.appendChild(row);
      }
    } catch (error) {
      host.textContent = error.message || "تعذر تحميل سجل اليوم.";
    }
  }
  const apiUrl = () => String(typeof SA_API_URL !== "undefined" ? SA_API_URL : "").replace(/\/student-affairs(?:\?.*)?$/, "/teacher-push-subscriptions");
  const token = () => typeof readAppAuthToken === "function" ? readAppAuthToken() : "";
  const request = async (body) => {
    const authToken = token();
    if (!authToken) throw new Error("انتهت جلسة الدخول. سجّل الدخول مجدداً.");
    const endpoint = apiUrl();
    if (!endpoint || endpoint === window.SA_API_URL) throw new Error("خدمة اشتراكات الإشعارات غير متاحة في هذه النسخة.");
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": (typeof SUPABASE_ANON_KEY !== "undefined" ? SUPABASE_ANON_KEY : ""), "Authorization": "Bearer " + authToken },
      body: JSON.stringify(body), cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "تعذر تنفيذ طلب الإشعارات.");
    return data;
  };

  let cachedVapidPublicKey = "";
  let vapidPublicKeyPromise = null;
  let vapidPublicKeyUnavailable = false;
  const preloadVapidPublicKey = () => {
    if (cachedVapidPublicKey) return Promise.resolve(cachedVapidPublicKey);
    if (vapidPublicKeyUnavailable) return Promise.reject(new Error("مفتاح Push العام غير مهيأ على الخادم بعد."));
    if (!vapidPublicKeyPromise) {
      vapidPublicKeyPromise = request({ action: "public_key" })
        .then(({ publicKey }) => {
          if (!publicKey) throw new Error("مفتاح Push العام غير مهيأ على الخادم بعد.");
          cachedVapidPublicKey = String(publicKey);
          return cachedVapidPublicKey;
        })
        .catch((error) => {
          vapidPublicKeyUnavailable = true;
          throw error;
        })
        .finally(() => { vapidPublicKeyPromise = null; });
    }
    return vapidPublicKeyPromise;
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
    // Ordinary teachers and delegated admins backed by a teacher record can
    // use this UI. The general administrator is intentionally excluded;
    // the Edge Function independently verifies delegated-admin eligibility.
    const eligiblePrincipal = user && (
      user.type === "teacher" ||
      (user.type === "admin" && user.name !== "مدير النظام العام")
    );
    return !(typeof IS_UI_REVIEW_PREVIEW !== "undefined" && IS_UI_REVIEW_PREVIEW) && eligiblePrincipal &&
      typeof hasUnexpiredAppAuthSession === "function" && hasUnexpiredAppAuthSession();
  };

  const PUSH_SUBSCRIPTION_LOCK = "abudujana-teacher-push-subscription";
  const withDeviceSubscriptionLock = async (expectedTeacherName, operation) => {
    if (!navigator.locks || typeof navigator.locks.request !== "function") {
      throw new Error("هذا المتصفح لا يوفّر قفلاً آمناً لتبديل اشتراك الجهاز بين التبويبات. حدّث المتصفح ثم أعد المحاولة.");
    }
    return navigator.locks.request(PUSH_SUBSCRIPTION_LOCK, { mode: "exclusive" }, async () => {
      const user = currentUser();
      if (!canShow() || !user?.name || String(user.name).trim() !== expectedTeacherName) {
        throw new Error("تغيّر حساب المعلم قبل إكمال العملية. حدّث الصفحة ثم أعد المحاولة.");
      }
      return operation();
    });
  };

  launcher.addEventListener("click", () => {
    const opening = panel.dataset.open !== "true";
    panel.dataset.open = opening ? "true" : "false";
    launcher.setAttribute("aria-expanded", String(opening));
    if (opening) {
      loadTodayHistory();
      preloadVapidPublicKey().catch(() => {});
    }
  });
  document.getElementById("tlnClose").addEventListener("click", () => {
    panel.dataset.open = "false";
    launcher.setAttribute("aria-expanded", "false");
  });
  document.getElementById("tlnTestSound").addEventListener("click", async () => {
    if (!soundEnabled) { showToast("الصوت مكتوم حالياً. فعّله أولاً."); return; }
    const played = await playAlertTone();
    showToast(played ? "تم تشغيل نغمة الاختبار." : "تعذر تشغيل الصوت في هذا المتصفح.");
  });
  document.getElementById("tlnSoundToggle").addEventListener("click", async () => {
    soundEnabled = !soundEnabled;
    try { localStorage.setItem("teacherLessonSoundEnabled", String(soundEnabled)); } catch {}
    updateSoundButton();
    if (soundEnabled) await playAlertTone();
    showToast(soundEnabled ? "تم تفعيل صوت التنبيهات." : "تم كتم صوت التنبيهات.");
  });
  document.getElementById("tlnRefreshHistory").addEventListener("click", loadTodayHistory);
  updateSoundButton();
  document.getElementById("tlnEnable").addEventListener("click", async () => {
    try {
      if (!canShow()) throw new Error("سجّل الدخول بحساب المعلم أولاً.");
      const expectedTeacherName = String(currentUser()?.name || "").trim();
      if (!expectedTeacherName) throw new Error("تعذر تحديد حساب المعلم الحالي.");
      if (!("Notification" in window)) throw new Error("الإشعارات غير مدعومة في هذا المتصفح.");
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const isStandalone = navigator.standalone === true ||
        (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
      if (isIOS && !isStandalone) {
        throw new Error("على iPhone أو iPad: أضف التطبيق إلى الشاشة الرئيسية وافتحه منها أولاً، ثم فعّل الإشعارات.");
      }
      // The public VAPID key is preloaded when the panel opens. Do not await
      // network work before requestPermission(): browsers require the call to
      // happen directly within the teacher's click gesture.
      if (!cachedVapidPublicKey) {
        preloadVapidPublicKey().catch(() => {});
        throw new Error(vapidPublicKeyUnavailable
          ? "مفتاح Push العام غير مهيأ على الخادم بعد."
          : "يجري تجهيز خدمة الإشعارات. اضغط «تفعيل» مرة أخرى بعد لحظات.");
      }
      const publicKey = cachedVapidPublicKey;
      const permissionRequest = Notification.requestPermission();
      const permission = await permissionRequest;
      if (permission !== "granted") throw new Error("لم تمنح إذن الإشعارات. تحقق من إعدادات المتصفح.");

      // Subscribe and transfer endpoint ownership under the same cross-tab lock
      // used by the disable path. This prevents stale tabs from cancelling a new
      // teacher's registration while the browser subscription is being replaced.
      await withDeviceSubscriptionLock(expectedTeacherName, async () => {
        const registration = await getRegistration();
        let subscription = await registration.pushManager.getSubscription();
        if (!subscription) subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: decodeKey(publicKey)
        });
        await request({ action: "subscribe", subscription: encodeSubscription(subscription) });
        status("تم تفعيل هذا الجهاز.");
        showToast("تم تسجيل اشتراك الإشعارات لهذا الجهاز.");
        loadTodayHistory();
      });
    } catch (error) { status(error.message || "تعذر التفعيل."); showToast(error.message || "تعذر تفعيل الإشعارات."); }
  });
  document.getElementById("tlnDisable").addEventListener("click", async () => {
    try {
      if (!canShow()) throw new Error("سجّل الدخول بحساب المعلم أولاً.");
      const expectedTeacherName = String(currentUser()?.name || "").trim();
      if (!expectedTeacherName) throw new Error("تعذر تحديد حساب المعلم الحالي.");
      await withDeviceSubscriptionLock(expectedTeacherName, async () => {
        const registration = await getRegistration();
        const subscription = await registration.pushManager.getSubscription();
        if (!subscription) { status("لا يوجد اشتراك نشط."); return; }

        // Recheck ownership while holding the device-wide lock, then perform
        // the server delete and browser unsubscribe without another app tab
        // being able to transfer the same endpoint in between.
        const ownership = await request({ action: "status", endpoint: subscription.endpoint });
        if (ownership.registeredToAnotherTeacher) {
          throw new Error("هذا الجهاز مرتبط بحساب معلم آخر. لن نوقف اشتراكه من حسابك؛ فعّل الإشعارات لنقل الملكية إليك.");
        }
        await request({
          action: "unsubscribe",
          endpoint: subscription.endpoint,
          keys: encodeSubscription(subscription).keys
        });
        const removedLocally = await subscription.unsubscribe();
        if (!removedLocally && await registration.pushManager.getSubscription()) {
          throw new Error("لم يتمكن المتصفح من إيقاف اشتراك الجهاز. أعد المحاولة.");
        }
        status("تم إيقاف إشعارات هذا الجهاز.");
        showToast("تم إلغاء اشتراك هذا الجهاز.");
      });
    } catch (error) { status(error.message || "تعذر الإيقاف."); showToast(error.message || "تعذر إيقاف الإشعارات."); }
  });

  let visibilityRefreshId = 0;
  const refreshVisibility = () => {
    const allowed = canShow() && !document.body.classList.contains("login-mode");
    launcher.style.display = allowed ? "block" : "none";
    if (!allowed) {
      panel.dataset.open = "false";
      visibilityRefreshId++;
      return;
    }
    const user = currentUser();
    const name = document.getElementById("tlnTeacher");
    if (name && user?.name) name.textContent = "مرحباً " + user.name + " — التنبيهات لجدولك فقط";
    const refreshId = ++visibilityRefreshId;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      status("هذا المتصفح لا يدعم إشعارات Push.");
      return;
    }
    (async () => {
      try {
        const registration = await getRegistration();
        const subscription = await registration.pushManager.getSubscription();
        if (refreshId !== visibilityRefreshId) return;
        if (!subscription) {
          status("لم يتم تفعيل إشعارات هذا الجهاز لهذا الحساب بعد.");
          return;
        }
        const state = await request({ action: "status", endpoint: subscription.endpoint });
        if (refreshId !== visibilityRefreshId) return;
        if (state.registeredForCurrentTeacher) {
          status("إشعارات هذا الجهاز مفعلة لهذا الحساب.");
        } else if (state.registeredToAnotherTeacher) {
          status("هذا الجهاز مرتبط بحساب معلم آخر. اضغط «تفعيل» لنقل الاشتراك إلى حسابك.");
        } else {
          status("يوجد اشتراك محلي غير مرتبط بحسابك. اضغط «تفعيل» لتسجيله.");
        }
      } catch {
        if (refreshId === visibilityRefreshId) status("تعذر التحقق من حالة الاشتراك. أعد المحاولة من زر التفعيل.");
      }
    })();
  };
  refreshVisibility();
  document.addEventListener("visibilitychange", refreshVisibility);
  window.addEventListener("focus", refreshVisibility);
  const observer = new MutationObserver(refreshVisibility);
  observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "TEACHER_LESSON_NOTIFICATION") {
        const recipientName = String(event.data.teacherName || "").trim();
        const user = currentUser();
        // Service Worker messages are delivered to every same-origin app tab.
        // Do not display another teacher's class details in a tab signed into
        // a different account, or in a logged-out/login screen.
        if (!recipientName || !user?.name ||
            String(user.name).trim() !== recipientName ||
            !canShow() || document.body.classList.contains("login-mode")) return;
        showToast(String(event.data.title || "تنبيه الحصة") + (event.data.body ? " — " + event.data.body : ""));
        playAlertTone();
        if (panel.dataset.open === "true") loadTodayHistory();
      }
    });
  }
})();
