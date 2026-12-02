(() => {
  "use strict";
  if (window.__teacherLessonNotificationsLoaded) return;
  window.__teacherLessonNotificationsLoaded = true;

  const style = document.createElement("style");
  style.textContent = `
    #teacherLessonNoticeLauncher{position:fixed;inset-inline-end:18px;top:calc(env(safe-area-inset-top,0px) + 15px);z-index:11980;display:none;align-items:center;gap:10px;min-height:50px;padding:8px 15px;border:1px solid rgba(94,234,212,.48);border-radius:17px;background:linear-gradient(135deg,#102b45 0%,#135c68 100%);color:#fff;font:900 13px Tajawal,Arial,sans-serif;box-shadow:0 12px 30px rgba(8,47,73,.25);cursor:pointer;transition:transform .18s ease,box-shadow .18s ease}
    #teacherLessonNoticeLauncher:active{transform:scale(.97)}
    #teacherLessonNoticeLauncher .tln-launcher-icon{width:32px;height:32px;display:grid;place-items:center;border-radius:11px;background:rgba(255,255,255,.14);color:#b8fff1}
    #teacherLessonNoticeLauncher svg{width:19px;height:19px;display:block}
    #teacherLessonNoticePanel{position:fixed;inset-inline:14px;top:calc(env(safe-area-inset-top,0px) + 76px);z-index:11990;max-width:430px;margin-inline:auto;border:1px solid rgba(45,212,191,.3);border-radius:24px;padding:17px;background:linear-gradient(155deg,rgba(255,255,255,.985),rgba(239,248,249,.98));color:#183653;box-shadow:0 24px 68px rgba(15,35,55,.27);backdrop-filter:blur(20px);display:none;font-family:Tajawal,Arial,sans-serif}
    #teacherLessonNoticePanel[data-open="true"]{display:block;animation:tlnPanelIn .2s ease-out}
    @keyframes tlnPanelIn{from{opacity:0;transform:translateY(-7px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}
    #teacherLessonNoticePanel button,#teacherLessonNoticePanel select{font:800 12px Tajawal,Arial,sans-serif}
    #teacherLessonNoticePanel button{border:0;border-radius:13px;padding:10px 13px;cursor:pointer;transition:filter .15s ease,transform .15s ease}
    #teacherLessonNoticePanel button:active{transform:scale(.98)}
    #teacherLessonNoticePanel button:disabled{opacity:.6;cursor:wait}
    #teacherLessonNoticePanel .tln-header{display:flex;align-items:center;justify-content:space-between;gap:12px}
    #teacherLessonNoticePanel .tln-brand{display:flex;align-items:center;gap:11px;min-width:0}
    #teacherLessonNoticePanel .tln-brand-icon{width:42px;height:42px;flex:0 0 42px;display:grid;place-items:center;border-radius:14px;background:linear-gradient(145deg,#d7f7ef,#e4f1f7);color:#087e83}
    #teacherLessonNoticePanel .tln-brand-icon svg{width:23px;height:23px}
    #teacherLessonNoticePanel .tln-title{font-size:17px;font-weight:950;line-height:1.4;color:#12344d}
    #teacherLessonNoticePanel .tln-muted{font-size:11px;color:#718096;line-height:1.7}
    #teacherLessonNoticePanel .tln-close{width:36px;height:36px;padding:0;background:#edf3f5;color:#526579;font-size:16px}
    #teacherLessonNoticePanel .tln-divider{height:1px;background:linear-gradient(90deg,transparent,#d5e5e9,transparent);margin:15px 0}
    #teacherLessonNoticePanel .tln-card{border:1px solid #dce9eb;border-radius:17px;background:rgba(255,255,255,.82);padding:13px}
    #teacherLessonNoticePanel .tln-card-title{font-size:13px;font-weight:900;color:#173b52}
    #teacherLessonNoticePanel .tln-toggle-row{display:flex;align-items:center;justify-content:space-between;gap:12px}
    #teacherLessonNoticePanel .tln-status{font-size:11px;color:#64788a;line-height:1.6;margin-top:4px}
    #teacherLessonNoticePanel .tln-push-toggle{min-width:94px;min-height:39px;border:1px solid #d7e0e5;background:#edf1f3;color:#637282;box-shadow:inset 0 1px 2px rgba(15,23,42,.04)}
    #teacherLessonNoticePanel .tln-push-toggle[aria-pressed="true"]{border-color:#16a879;background:linear-gradient(135deg,#0e9f6e,#07885f);color:#fff;box-shadow:0 5px 14px rgba(16,160,112,.2)}
    #teacherLessonNoticePanel .tln-sound-card{margin-top:11px}
    #teacherLessonNoticePanel .tln-sound-controls{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:9px;margin-top:10px}
    #teacherLessonNoticePanel .tln-sound-toggle{min-height:39px;background:#e7f1f3;color:#183653;white-space:nowrap}
    #teacherLessonNoticePanel .tln-sound-toggle.is-on{background:#e2f5ed;color:#087b57}
    #teacherLessonNoticePanel .tln-tone-wrap{display:flex;align-items:center;gap:7px;min-width:0;color:#637789;font-size:11px;font-weight:800}
    #teacherLessonNoticePanel .tln-tone-select{width:100%;min-width:0;min-height:39px;padding:7px 9px;border:1px solid #d7e4e8;border-radius:11px;background:#fff;color:#183653;outline:none}
    #teacherLessonNoticePanel .tln-tone-select:focus{border-color:#16a6a0;box-shadow:0 0 0 3px rgba(22,166,160,.12)}
    #teacherLessonNoticePanel .tln-test-sound{width:100%;margin-top:10px;background:#edf4f7;color:#183653}
    #teacherLessonNoticeToast{position:fixed;inset-inline:18px;top:calc(env(safe-area-inset-top,0px) + 72px);z-index:12010;margin:auto;max-width:400px;border:1px solid rgba(255,255,255,.15);border-radius:14px;padding:12px 16px;background:#12344d;color:white;box-shadow:0 12px 32px #0f172a33;font:700 13px Tajawal,Arial,sans-serif;display:none;text-align:center}
    @media(max-width:480px){#teacherLessonNoticeLauncher{top:calc(env(safe-area-inset-top,0px) + 10px);inset-inline-end:10px;min-height:44px;padding:7px 11px;font-size:12px;border-radius:15px}#teacherLessonNoticePanel{inset-inline:9px;top:calc(env(safe-area-inset-top,0px) + 62px);padding:14px;border-radius:21px}}
    #teacherLessonNoticeLauncher{position:relative;inset:auto;z-index:auto;display:none;min-height:40px;padding:7px 12px;border:1px solid rgba(20,128,120,.2);border-radius:13px;background:linear-gradient(135deg,#e6f7f2,#edf5f8);color:#17665f;font-size:11px;box-shadow:none}
    #teacherLessonNoticeLauncher .tln-launcher-icon{width:27px;height:27px;background:rgba(14,118,111,.1);color:#087b75}
    @media(max-width:480px){#teacherLessonNoticeLauncher{position:relative;inset:auto;min-height:38px;padding:6px 9px;font-size:10px}}
    @media(prefers-reduced-motion:reduce){#teacherLessonNoticePanel[data-open="true"]{animation:none}#teacherLessonNoticeLauncher,#teacherLessonNoticePanel button{transition:none}} 
    /* Full-screen teacher onboarding: warm, polished and unmistakably actionable. */
    #teacherLessonNoticePanel{position:fixed;inset:0;z-index:11990;display:none;overflow-y:auto;max-width:none;margin:0;padding:0;border:0;border-radius:0;background:radial-gradient(ellipse at 50% 8%,rgba(255,255,255,.98),rgba(235,248,246,.97) 45%,rgba(221,239,241,.98) 100%);color:#183653;box-shadow:none;backdrop-filter:blur(18px);font-family:Tajawal,Arial,sans-serif}
    #teacherLessonNoticePanel[data-open="true"]{display:flex;flex-direction:column;align-items:center;justify-content:center;animation:tlnWelcomeIn .35s cubic-bezier(.2,.8,.2,1)}
    @keyframes tlnWelcomeIn{from{opacity:0;transform:translateY(12px) scale(.99)}to{opacity:1;transform:translateY(0) scale(1)}}
    #teacherLessonNoticePanel:before{content:"";position:fixed;inset:0;pointer-events:none;background:radial-gradient(circle at 12% 18%,rgba(20,145,130,.13),transparent 25%),radial-gradient(circle at 88% 82%,rgba(213,166,74,.17),transparent 27%),linear-gradient(135deg,rgba(255,255,255,.28),transparent 55%)}
    #teacherLessonNoticePanel .tln-welcome-content{position:relative;z-index:2;width:min(100% - 32px,470px);margin:20px auto;padding:0 22px 25px;text-align:center}
    #teacherLessonNoticePanel .tln-welcome-art{position:relative;z-index:1;width:190px;height:170px;margin:22px auto 2px;display:grid;place-items:center}
    #teacherLessonNoticePanel .tln-bell-wrap{width:112px;height:112px;display:grid;place-items:center;border-radius:36px;background:linear-gradient(145deg,#0e766f,#164c68);color:#fff;box-shadow:0 20px 42px rgba(12,92,100,.25),inset 0 1px rgba(255,255,255,.45);transform:rotate(-5deg)}
    #teacherLessonNoticePanel .tln-bell-wrap svg{width:72px;height:72px;filter:drop-shadow(0 5px 8px rgba(0,0,0,.15))}
    #teacherLessonNoticePanel .tln-orbit{position:absolute;border:1px solid rgba(14,118,111,.18);border-radius:50%}
    #teacherLessonNoticePanel .tln-orbit-one{width:158px;height:158px}
    #teacherLessonNoticePanel .tln-orbit-two{width:184px;height:184px;border-style:dashed;border-color:rgba(213,166,74,.32)}
    #teacherLessonNoticePanel .tln-spark{position:absolute;color:#c18b2d;font-size:28px;text-shadow:0 3px 12px rgba(193,139,45,.18)}
    #teacherLessonNoticePanel .tln-spark-a{top:13px;right:12px}
    #teacherLessonNoticePanel .tln-spark-b{bottom:17px;left:10px;font-size:22px;color:#138d83}
    #teacherLessonNoticePanel .tln-welcome-eyebrow{display:inline-flex;align-items:center;gap:8px;padding:7px 14px;border:1px solid rgba(14,118,111,.15);border-radius:99px;background:rgba(255,255,255,.72);color:#16756f;font-size:12px;font-weight:900}
    #teacherLessonNoticePanel .tln-welcome-eyebrow span{width:7px;height:7px;border-radius:50%;background:#d2a044;box-shadow:0 0 0 4px rgba(210,160,68,.13)}
    #teacherLessonNoticePanel .tln-welcome-title{margin:16px 0 7px;color:#143a52;font-size:clamp(25px,6vw,32px);font-weight:950;line-height:1.35;letter-spacing:-.4px}
    #teacherLessonNoticePanel .tln-welcome-copy{margin:0 0 17px;color:#617889;font-size:15px;font-weight:700;line-height:1.8}
    #teacherLessonNoticePanel .tln-benefit-card{display:flex;align-items:center;gap:12px;text-align:right;padding:15px;border:1px solid rgba(20,128,120,.17);border-radius:20px;background:linear-gradient(115deg,rgba(255,255,255,.96),rgba(239,250,247,.94));box-shadow:0 12px 30px rgba(19,70,80,.08),inset 0 1px #fff}
    #teacherLessonNoticePanel .tln-benefit-icon{width:47px;height:47px;flex:0 0 47px;display:grid;place-items:center;border-radius:15px;background:linear-gradient(145deg,#d9f4ed,#e5f0f7);color:#087b75}
    #teacherLessonNoticePanel .tln-benefit-icon svg{width:25px;height:25px}
    #teacherLessonNoticePanel .tln-benefit-card strong{display:block;color:#173d53;font-size:14px;font-weight:950}
    #teacherLessonNoticePanel .tln-benefit-card small{display:block;margin-top:3px;color:#7b8e99;font-size:11px;font-weight:700}
    #teacherLessonNoticePanel .tln-benefit-time{margin-inline-start:auto;padding:7px 10px;border-radius:12px;background:#fff3d9;color:#a87520;font-size:13px;font-weight:950;white-space:nowrap}
    #teacherLessonNoticePanel .tln-welcome-status{min-height:34px;margin:13px 0 8px;color:#60798a;font-size:12px;font-weight:800;line-height:1.8}
    #teacherLessonNoticePanel .tln-primary-activate{width:100%;min-height:64px;display:flex;align-items:center;justify-content:center;gap:12px;padding:14px 19px;border:1px solid rgba(255,255,255,.4);border-radius:19px;background:linear-gradient(115deg,#087f78,#0d6576 55%,#164d70);color:#fff;font-size:18px;font-weight:950;box-shadow:0 14px 30px rgba(9,105,108,.25),inset 0 1px rgba(255,255,255,.3);cursor:pointer;transition:transform .18s ease,box-shadow .18s ease,filter .18s ease}
    #teacherLessonNoticePanel .tln-primary-activate:active{transform:scale(.985)}
    #teacherLessonNoticePanel .tln-primary-activate:disabled{opacity:.58;filter:saturate(.55);cursor:wait}
    #teacherLessonNoticePanel .tln-primary-icon{font-size:21px}
    #teacherLessonNoticePanel .tln-primary-arrow{margin-inline-start:auto;font-size:22px;opacity:.85}
    #teacherLessonNoticePanel .tln-later-button{display:block;margin:11px auto 0;padding:9px 24px!important;background:transparent;color:#7b8d98;font-size:13px;font-weight:800;text-decoration:underline;text-underline-offset:4px}
    #teacherLessonNoticePanel .tln-welcome-foot{margin-top:18px;color:#8799a2;font-size:10px;font-weight:800}
    #teacherLessonNoticePanel .tln-welcome-foot span{color:#c4933c;margin-inline-end:4px}
    #teacherLessonNoticePanel .tln-extra-settings{margin-top:17px;border-top:1px solid rgba(40,100,110,.12);padding-top:12px;text-align:right}
    #teacherLessonNoticePanel .tln-extra-settings summary{color:#718692;font-size:11px;font-weight:800;cursor:pointer;text-align:center}
    #teacherLessonNoticePanel .tln-extra-body{padding-top:10px}
    #teacherLessonNoticePanel .tln-sound-controls{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:9px;margin-top:8px}
    #teacherLessonNoticePanel .tln-sound-toggle,#teacherLessonNoticePanel .tln-test-sound{min-height:40px;border:0;border-radius:12px;padding:9px 12px;background:#e7f1f3;color:#183653;font:800 12px Tajawal,Arial,sans-serif;cursor:pointer}
    #teacherLessonNoticePanel .tln-sound-toggle.is-on{background:#e2f5ed;color:#087b57}
    #teacherLessonNoticePanel .tln-tone-wrap{display:flex;align-items:center;gap:7px;min-width:0;color:#637789;font-size:11px;font-weight:800}
    #teacherLessonNoticePanel .tln-tone-select{width:100%;min-width:0;min-height:39px;padding:7px 9px;border:1px solid #d7e4e8;border-radius:11px;background:#fff;color:#183653;outline:none;font:800 12px Tajawal,Arial,sans-serif}
    #teacherLessonNoticePanel .tln-test-sound{width:100%;margin-top:8px}
    #teacherLessonNoticePanel button:focus-visible{outline:3px solid #d5a64a;outline-offset:3px}
    @media(max-height:700px){#teacherLessonNoticePanel .tln-welcome-art{height:130px;margin:8px auto 0}#teacherLessonNoticePanel .tln-bell-wrap{width:88px;height:88px;border-radius:29px}#teacherLessonNoticePanel .tln-bell-wrap svg{width:58px;height:58px}#teacherLessonNoticePanel .tln-orbit-one{width:125px;height:125px}#teacherLessonNoticePanel .tln-orbit-two{width:145px;height:145px}#teacherLessonNoticePanel .tln-welcome-content{margin:10px auto;padding-bottom:14px}#teacherLessonNoticePanel .tln-welcome-title{margin-top:10px;font-size:25px}}
    @media(max-width:480px){#teacherLessonNoticeLauncher{top:calc(env(safe-area-inset-top,0px) + 10px);inset-inline-end:10px;min-height:44px;padding:7px 11px;font-size:12px;border-radius:15px}#teacherLessonNoticePanel .tln-welcome-content{width:100%;padding-inline:22px}#teacherLessonNoticePanel .tln-welcome-art{margin-top:18px}}
    @media(prefers-reduced-motion:reduce){#teacherLessonNoticePanel[data-open="true"]{animation:none}#teacherLessonNoticeLauncher,#teacherLessonNoticePanel button{transition:none}}
  `;

  document.head.appendChild(style);

  const launcher = document.createElement("button");
  launcher.id = "teacherLessonNoticeLauncher";
  launcher.type = "button";
  launcher.innerHTML = '<span class="tln-launcher-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg></span><span>إعدادات التنبيهات</span>';
  launcher.setAttribute("aria-expanded", "false");
  const panel = document.createElement("section");
  panel.id = "teacherLessonNoticePanel";
  panel.dir = "rtl";
  panel.setAttribute("aria-label", "إعدادات تنبيهات الحصص");
  panel.innerHTML = `
    <div class="tln-welcome-art" aria-hidden="true">
      <div class="tln-orbit tln-orbit-one"></div><div class="tln-orbit tln-orbit-two"></div>
      <div class="tln-bell-wrap"><svg viewBox="0 0 64 64" fill="none"><path d="M46 25a14 14 0 0 0-28 0c0 17-7 17-7 22h42c0-5-7-5-7-22Z" fill="currentColor" opacity=".95"/><path d="M27 53a5 5 0 0 0 10 0" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M32 5v5M8 17l5 3M56 17l-5 3" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg></div>
      <span class="tln-spark tln-spark-a">✦</span><span class="tln-spark tln-spark-b">✧</span>
    </div>
    <div class="tln-welcome-content">
      <div class="tln-welcome-eyebrow"><span></span> خدمة جديدة للمعلمين</div>
      <h2 class="tln-welcome-title">تنبيهات حصصك الدراسية</h2>
      <p class="tln-welcome-copy">ستصلك تنبيهات مرتبطة بجدولك الشخصي:</p>
      <div class="tln-benefit-card">
        <span class="tln-benefit-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span>
        <span><strong>قبل بداية الحصة بدقيقتين</strong><small>لتكون مستعدًا لحصتك في وقتها</small></span>
        <span class="tln-benefit-time">−٢ د</span>
      </div>
      <div id="tlnStatus" class="tln-welcome-status" role="status" aria-live="polite">فعّل الإشعارات ليصلك التنبيه على هاتفك.</div>
      <button type="button" id="tlnPushToggle" class="tln-primary-activate" aria-pressed="false" disabled>
        <span class="tln-primary-icon">🔔</span><span>تفعيل تنبيهات الحصص</span><span class="tln-primary-arrow">←</span>
      </button>
      <button type="button" id="tlnClose" class="tln-later-button">لاحقًا</button>
      <div class="tln-welcome-foot"><span>✦</span> تنبيهات مخصصة حسب جدولك الدراسي</div>
      <details class="tln-extra-settings">
        <summary>إعدادات الصوت والإشعار التجريبي</summary>
        <div class="tln-extra-body">
          <div class="tln-sound-controls">
            <button type="button" id="tlnSoundToggle" class="tln-sound-toggle">الصوت مفعّل</button>
            <label class="tln-tone-wrap" for="tlnToneSelect"><span>النغمة</span><select id="tlnToneSelect" class="tln-tone-select" aria-label="اختيار نغمة التنبيه"><option value="soft">هادئة</option><option value="double">مزدوجة</option><option value="alert">تنبيه</option></select></label>
          </div>
          <button type="button" id="tlnTestSound" class="tln-test-sound">♪ تجربة النغمة المختارة</button>
          <button type="button" id="tlnTestPush" class="tln-test-sound">🔔 إرسال إشعار تجريبي للهاتف</button>
        </div>
      </details>
    </div>
  `;

  const toast = document.createElement("div");
  toast.id = "teacherLessonNoticeToast";
  toast.setAttribute("role", "status");
  const headerActionHost = document.getElementById("changeTeacherPinBtn")?.parentElement;
  if (headerActionHost) {
    const pinButton = document.getElementById("changeTeacherPinBtn");
    pinButton.insertAdjacentElement("afterend", launcher);
  } else {
    document.body.append(launcher);
  }
  document.body.append(panel, toast);

  const status = (message) => { const node = document.getElementById("tlnStatus"); if (node) node.textContent = message; };
  let pushEnabled = false;
  let pushStateKnown = false;
  let pushBusy = false;
  const updatePushToggle = () => {
    const button = document.getElementById("tlnPushToggle");
    if (!button) return;
    button.innerHTML = pushBusy
      ? '<span>جارٍ التفعيل…</span>'
      : (pushEnabled
        ? '<span class="tln-primary-icon">✓</span><span>تم تفعيل التنبيهات</span>'
        : '<span class="tln-primary-icon">🔔</span><span>تفعيل تنبيهات الحصص</span><span class="tln-primary-arrow">←</span>');
    button.setAttribute("aria-pressed", String(pushEnabled));
    button.classList.toggle("is-enabled", pushEnabled);
    button.disabled = pushBusy || !pushStateKnown || pushEnabled;
  };
  const setPushState = (enabled, message) => {
    pushEnabled = Boolean(enabled);
    pushStateKnown = true;
    updatePushToggle();
    if (message) status(message);
  };
  const showToast = (message) => { toast.textContent = message; toast.style.display = "block"; setTimeout(() => { toast.style.display = "none"; }, 3600); };
  let audioContext = null;
  const SOUND_PREF_KEY = "teacherLessonSoundEnabled";
  const TONE_PREF_KEY = "teacherLessonSoundTone";
  const toneCatalog = {
    soft: [
      { frequency: 587, duration: 0.20, delay: 0, gain: 0.07 },
      { frequency: 784, duration: 0.24, delay: 0.24, gain: 0.07 }
    ],
    double: [
      { frequency: 740, duration: 0.13, delay: 0, gain: 0.075 },
      { frequency: 988, duration: 0.16, delay: 0.19, gain: 0.075 },
      { frequency: 740, duration: 0.13, delay: 0.45, gain: 0.075 }
    ],
    alert: [
      { frequency: 880, duration: 0.12, delay: 0, gain: 0.08 },
      { frequency: 1046, duration: 0.15, delay: 0.18, gain: 0.08 },
      { frequency: 880, duration: 0.12, delay: 0.40, gain: 0.08 },
      { frequency: 1046, duration: 0.22, delay: 0.58, gain: 0.08 }
    ]
  };
  let soundEnabled = true;
  let selectedTone = "double";
  try {
    soundEnabled = localStorage.getItem(SOUND_PREF_KEY) !== "false";
    const savedTone = localStorage.getItem(TONE_PREF_KEY);
    if (savedTone && toneCatalog[savedTone]) selectedTone = savedTone;
  } catch {}
  const updateSoundButton = () => {
    const button = document.getElementById("tlnSoundToggle");
    if (!button) return;
    button.textContent = soundEnabled ? "الصوت مفعّل" : "الصوت مكتوم";
    button.classList.toggle("is-on", soundEnabled);
    button.setAttribute("aria-pressed", String(soundEnabled));
  };
  const updateToneSelect = () => {
    const select = document.getElementById("tlnToneSelect");
    if (select) select.value = selectedTone;
  };
  async function playAlertTone() {
    if (!soundEnabled) return false;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return false;
    try {
      if (!audioContext || audioContext.state === "closed") audioContext = new AudioContextClass();
      await audioContext.resume();
      for (const note of toneCatalog[selectedTone] || toneCatalog.double) {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        const start = audioContext.currentTime + note.delay;
        oscillator.type = "sine";
        oscillator.frequency.value = note.frequency;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(note.gain, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + note.duration);
        oscillator.connect(gain).connect(audioContext.destination);
        oscillator.start(start);
        oscillator.stop(start + note.duration + 0.01);
      }
      return true;
    } catch { return false; }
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
      headers: { "Content-Type": "application/json", "apikey": (typeof SUPABASE_ANON_KEY !== "undefined" ? SUPABASE_ANON_KEY : ""), "Authorization": "Bearer " + (typeof SUPABASE_ANON_KEY !== "undefined" ? SUPABASE_ANON_KEY : ""), "x-app-session": "Bearer " + authToken },
      body: JSON.stringify(body), cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "تعذر تنفيذ طلب الإشعارات.");
    return data;
  };

  const isGeneralAdminUser = () => {
    const user = currentUser();
    return user?.type === "admin" && user?.name === "مدير النظام العام";
  };
  function mountGeneralAdminNotificationControl() {
    const section = document.getElementById("sec-security");
    const existing = document.getElementById("globalTeacherLessonNotificationControl");
    if (!isGeneralAdminUser()) {
      existing?.remove?.();
      return;
    }
    if (!section || existing) return;
    const card = document.createElement("section");
    card.id = "globalTeacherLessonNotificationControl";
    card.dir = "rtl";
    card.className = "rounded-3xl border-2 border-emerald-300 dark:border-emerald-800 bg-gradient-to-br from-emerald-50 via-white to-teal-50 dark:from-slate-900 dark:via-slate-900 dark:to-emerald-950/30 p-5 sm:p-6 space-y-4 shadow-sm";
    card.innerHTML = '<div class="flex items-start gap-3"><span class="w-12 h-12 shrink-0 rounded-2xl bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 flex items-center justify-center text-xl"><i class="fa-solid fa-bell-concierge"></i></span><div class="min-w-0"><h5 class="font-black text-sm text-slate-900 dark:text-white">التحكم المركزي في تنبيهات الحصص</h5><p class="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">هذا المفتاح يوقف أو يشغّل جميع تنبيهات بداية الحصص وتذكير رصد الغياب لجميع المعلمين، وفق جداولهم.</p></div></div><div class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-white/80 dark:bg-slate-950/40 p-4"><div><div id="globalTeacherLessonNotificationStatus" class="text-sm font-black text-emerald-800 dark:text-emerald-200">جارٍ قراءة الحالة…</div><div class="mt-1 text-[11px] text-slate-500 dark:text-slate-400">التحكم متاح لمدير النظام العام فقط</div></div><button type="button" id="globalTeacherLessonNotificationToggle" class="min-w-32 rounded-xl bg-emerald-700 px-5 py-3 text-xs font-black text-white shadow-md disabled:opacity-60" disabled>جارٍ التحميل</button></div><div id="globalTeacherLessonNotificationFeedback" class="text-xs font-bold text-slate-600 dark:text-slate-300" role="status" aria-live="polite"></div>';
    section.prepend(card);
    const statusNode = card.querySelector("#globalTeacherLessonNotificationStatus");
    const button = card.querySelector("#globalTeacherLessonNotificationToggle");
    const feedback = card.querySelector("#globalTeacherLessonNotificationFeedback");
    let enabled = true;
    let busy = false;
    let loadFailed = false;
    const render = () => {
      statusNode.textContent = enabled ? "التنبيهات مفعّلة لجميع المعلمين" : "التنبيهات متوقفة لجميع المعلمين";
      statusNode.className = enabled
        ? "text-sm font-black text-emerald-800 dark:text-emerald-200"
        : "text-sm font-black text-red-700 dark:text-red-300";
      button.textContent = busy ? "جارٍ الحفظ…" : (enabled ? "إيقاف جميع التنبيهات" : "تشغيل جميع التنبيهات");
      button.className = "min-w-32 rounded-xl px-5 py-3 text-xs font-black text-white shadow-md disabled:opacity-60 " + (enabled ? "bg-red-700" : "bg-emerald-700");
      button.disabled = busy || loadFailed;
    };
    const load = async () => {
      try {
        const result = await request({ action: "admin_get_notification_control" });
        enabled = result.enabled !== false;
        loadFailed = false;
        feedback.textContent = "تم تحميل حالة التحكم المركزي.";
      } catch (error) {
        feedback.textContent = error.message || "تعذر قراءة الحالة.";
        loadFailed = true;
      }
      render();
    };
    button.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      render();
      try {
        const result = await request({ action: "admin_set_notification_control", enabled: !enabled });
        enabled = result.enabled === true;
        feedback.textContent = enabled
          ? "تم تشغيل جميع التنبيهات وفق جداول المعلمين."
          : "تم إيقاف جميع تنبيهات الحصص لجميع المعلمين.";
      } catch (error) {
        feedback.textContent = error.message || "تعذر حفظ الإعداد.";
      } finally {
        busy = false;
        render();
      }
    });
    load();
  }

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
          // Allow a later retry after transient network or edge-function errors.
          vapidPublicKeyUnavailable = false;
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
  // Explicitly isolated, read-only visual preview on the UI-review hostname.
  // It never requests permission, contacts Supabase, or creates a Push subscription.
  const isNotificationUiPreview = typeof IS_UI_REVIEW_PREVIEW !== "undefined" &&
    IS_UI_REVIEW_PREVIEW && new URLSearchParams(location.search).get("previewLessonNotifications") === "1";
  const currentUser = () => isNotificationUiPreview
    ? { type: "teacher", name: "معلم تجريبي للمعاينة" }
    : (window.activeUser || (typeof activeUser !== "undefined" ? activeUser : null));
  const canShow = () => {
    if (isNotificationUiPreview) return true;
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
      updatePushToggle();
      updateSoundButton();
      updateToneSelect();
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
    showToast(played ? "تم تشغيل النغمة المختارة." : "تعذر تشغيل الصوت في هذا المتصفح.");
  });

  document.getElementById("tlnTestPush").addEventListener("click", async () => {
    try {
      if (!canShow()) throw new Error("سجّل الدخول بحساب المعلم أولاً.");
      if (!("Notification" in window) || Notification.permission !== "granted") {
        throw new Error("إذن إشعارات الهاتف غير مسموح. اسمح بالإشعارات من إعدادات Android ثم أعد المحاولة.");
      }
      const registration = await getRegistration();
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) throw new Error("هذا الجهاز غير مشترك في Push. فعّل إشعارات الهاتف أولاً.");
      const result = await request({ action: "test_push", endpoint: subscription.endpoint });
      if (!result.scheduled || Number(result.delaySeconds) < 60) {
        throw new Error("لم يؤكد الخادم جدولة الإشعار التجريبي.");
      }
      status("تمت جدولة إشعار الاختبار من الخادم. أغلق التطبيق الآن؛ سيصل خلال دقيقة ونصف تقريباً.");
      showToast("تمت جدولة الإشعار. أغلق التطبيق وانتظر نحو 90 ثانية.");
    } catch (error) {
      status(error.message || "تعذر إرسال الاختبار.");
      showToast(error.message || "تعذر إرسال الاختبار.");
    }
  });
  document.getElementById("tlnSoundToggle").addEventListener("click", async () => {
    soundEnabled = !soundEnabled;
    try { localStorage.setItem(SOUND_PREF_KEY, String(soundEnabled)); } catch {}
    updateSoundButton();
    if (soundEnabled) await playAlertTone();
    showToast(soundEnabled ? "تم تفعيل صوت التنبيهات." : "تم كتم صوت التنبيهات.");
  });
  document.getElementById("tlnToneSelect").addEventListener("change", async (event) => {
    const nextTone = String(event.target.value || "");
    if (!toneCatalog[nextTone]) return;
    selectedTone = nextTone;
    try { localStorage.setItem(TONE_PREF_KEY, selectedTone); } catch {}
    if (soundEnabled) await playAlertTone();
    showToast("تم اختيار نغمة التنبيه.");
  });
  updateSoundButton();
  updateToneSelect();
  function unlockAlertAudio() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    try {
      if (!audioContext || audioContext.state === "closed") audioContext = new AudioContextClass();
      if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
    } catch {}
  }

  async function enableDeviceNotifications() {
    // Unlock in-page sound during the explicit teacher tap. This affects only
    // alerts while the app page is open; background sound remains OS-managed.
    unlockAlertAudio();
    if (!canShow()) throw new Error("سجّل الدخول بحساب المعلم أولاً.");
    const expectedTeacherName = String(currentUser()?.name || "").trim();
    if (!expectedTeacherName) throw new Error("تعذر تحديد حساب المعلم الحالي.");
    if (!("Notification" in window)) throw new Error("الإشعارات غير مدعومة في هذا المتصفح.");
    if (Notification.permission === "denied") {
      throw new Error("سبق أن رفضت الإشعارات. افتح إعدادات الهاتف ← التطبيقات ← مدرسة أبو دجانة ← الإشعارات، ثم فعّل السماح بالإشعارات، وارجع إلى التطبيق.");
    }
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isStandalone = navigator.standalone === true ||
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
    if (isIOS && !isStandalone) {
      throw new Error("على iPhone أو iPad: أضف التطبيق إلى الشاشة الرئيسية وافتحه منها أولاً، ثم فعّل الإشعارات.");
    }
    // The VAPID key is preloaded when the panel opens. Permission must be
    // requested directly from this click gesture to satisfy browser policy.
    if (!cachedVapidPublicKey) {
      preloadVapidPublicKey().catch(() => {});
      throw new Error(vapidPublicKeyUnavailable
        ? "خدمة الإشعارات غير جاهزة حالياً. أعد المحاولة لاحقاً."
        : "يجري تجهيز الإشعارات. اضغط على «معطّل» مرة أخرى بعد لحظات.");
    }
    const permissionRequest = Notification.requestPermission();
    const permission = await permissionRequest;
    if (permission !== "granted") {
      throw new Error(permission === "denied"
        ? "لم تسمح بالإشعارات. افتح إعدادات الهاتف ← التطبيقات ← مدرسة أبو دجانة ← الإشعارات، وفعّل السماح، ثم ارجع إلى التطبيق."
        : "لم تمنح إذن الإشعارات بعد. يمكنك المحاولة مرة أخرى من إعدادات التنبيهات.");
    }
    await withDeviceSubscriptionLock(expectedTeacherName, async () => {
      const registration = await getRegistration();
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: decodeKey(cachedVapidPublicKey)
      });
      await request({ action: "subscribe", subscription: encodeSubscription(subscription) });
    });
    setPushState(true, "إشعارات هذا الجهاز مفعّلة.");
    // Close the welcome panel only after permission and server subscription succeed.
    panel.dataset.open = "false";
    launcher.setAttribute("aria-expanded", "false");
    showToast("تم تفعيل إشعارات هذا الجهاز.");
  }

  async function disableDeviceNotifications() {
    if (!canShow()) throw new Error("سجّل الدخول بحساب المعلم أولاً.");
    const expectedTeacherName = String(currentUser()?.name || "").trim();
    if (!expectedTeacherName) throw new Error("تعذر تحديد حساب المعلم الحالي.");
    await withDeviceSubscriptionLock(expectedTeacherName, async () => {
      const registration = await getRegistration();
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) return;
      const ownership = await request({ action: "status", endpoint: subscription.endpoint });
      if (ownership.registeredToAnotherTeacher) {
        throw new Error("هذا الجهاز مرتبط بحساب معلم آخر. لن نوقف اشتراكه من حسابك.");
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
    });
    setPushState(false, "إشعارات هذا الجهاز معطّلة.");
    showToast("تم إيقاف إشعارات هذا الجهاز.");
  }

  document.getElementById("tlnPushToggle").addEventListener("click", async () => {
    if (isNotificationUiPreview) {
      status("هذه معاينة للتصميم فقط؛ لن يتم طلب إذن الهاتف أو تسجيل أي جهاز.");
      showToast("معاينة فقط — لا يتم إرسال إشعارات.");
      return;
    }
    if (!pushStateKnown || pushBusy) return;
    pushBusy = true;
    updatePushToggle();
    try {
      if (!pushEnabled && !cachedVapidPublicKey) {
        await preloadVapidPublicKey();
        status("تم تجهيز خدمة التنبيهات. اضغط زر التفعيل مرة أخرى لإكمال السماح من الهاتف.");
        return;
      }
      if (!pushEnabled) await enableDeviceNotifications();
    } catch (error) {
      status(error.message || "تعذر تحديث حالة الإشعارات.");
      showToast(error.message || "تعذر تحديث حالة الإشعارات.");
    } finally {
      pushBusy = false;
      updatePushToggle();
    }
  });

  let visibilityRefreshId = 0;
  const refreshVisibility = () => {
    mountGeneralAdminNotificationControl();
    const allowed = canShow() && (isNotificationUiPreview || !document.body.classList.contains("login-mode"));
    launcher.style.display = allowed && !pushEnabled ? "inline-flex" : "none";
    if (!allowed) {
      panel.dataset.open = "false";
      visibilityRefreshId++;
      pushStateKnown = false;
      pushEnabled = false;
      updatePushToggle();
      return;
    }
    if (isNotificationUiPreview) {
      setPushState(false, "معاينة تصميمية فقط — لا تتصل بخدمات المدرسة ولا تسجل جهازًا.");
      showWelcomeOnce();
      return;
    }
    const user = currentUser();
    const name = document.getElementById("tlnTeacher");
    if (name && user?.name) name.textContent = "مرحباً " + user.name;
    const refreshId = ++visibilityRefreshId;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setPushState(false, "هذا المتصفح لا يدعم إشعارات الهاتف.");
      showWelcomeOnce();
      return;
    }
    if (!("Notification" in window) || Notification.permission !== "granted") {
      const permissionDenied = typeof Notification !== "undefined" && Notification.permission === "denied";
      setPushState(false, permissionDenied
        ? "سبق رفض الإذن. افتح إعدادات الهاتف واسمح بإشعارات تطبيق مدرسة أبو دجانة، ثم ارجع واضغط التفعيل."
        : "لم يُمنح إذن إشعارات الهاتف بعد. اضغط زر التفعيل للسماح بها.");
      showWelcomeOnce();
      return;
    }
    if (pushBusy) return;
    pushStateKnown = false;
    updatePushToggle();
    (async () => {
      try {
        const registration = await getRegistration();
        const subscription = await registration.pushManager.getSubscription();
        if (refreshId !== visibilityRefreshId || pushBusy) return;
        if (!subscription) {
          setPushState(false, Notification.permission === "denied"
            ? "سبق رفض الإذن. اسمح بإشعارات التطبيق من إعدادات الهاتف ثم ارجع هنا."
            : "لم يتم تسجيل هذا الجهاز بعد. فعّل التنبيهات من الزر أعلاه.");
          showWelcomeOnce();
          return;
        }
        const state = await request({ action: "status", endpoint: subscription.endpoint });
        if (refreshId !== visibilityRefreshId || pushBusy) return;
        if (state.registeredForCurrentTeacher) {
          setPushState(true, "هذا الجهاز مسجل بالفعل لاستقبال التنبيهات.");
          launcher.style.display = "none";
        } else if (state.registeredToAnotherTeacher) {
          setPushState(false, "هذا الجهاز مرتبط بحساب معلم آخر.");
          showWelcomeOnce();
        } else {
          setPushState(false, "سجّل هذا الجهاز مرة واحدة لاستقبال تنبيهات الجدول.");
          showWelcomeOnce();
        }
      } catch {
        if (refreshId === visibilityRefreshId && !pushBusy) {
          setPushState(false, "تعذّر التحقق من الحالة. أعد فتح التطبيق للمحاولة.");
          showWelcomeOnce();
        }
      }
    })();
  };
  const WELCOME_SEEN_KEY = "teacherLessonNotificationsWelcomeV1";
  const showWelcomeOnce = () => {
    if (!canShow() || pushEnabled || panel.dataset.open === "true") return;
    const teacherKey = WELCOME_SEEN_KEY + ":" + encodeURIComponent(String(currentUser()?.name || "").trim());
    let seen = false;
    if (!isNotificationUiPreview) {
      try { seen = localStorage.getItem(teacherKey) === "true"; } catch {}
      if (seen) return;
      try { localStorage.setItem(teacherKey, "true"); } catch {}
    }
    panel.dataset.open = "true";
    launcher.setAttribute("aria-expanded", "true");
    if (isNotificationUiPreview) {
      status("معاينة للتصميم فقط — لا يتم طلب إذن الإشعارات.");
      updatePushToggle();
      return;
    }
    // Fetch the public VAPID key before the teacher taps the permission
    // button, so the browser permission request remains a direct user action.
    status("نجهّز تنبيهات حصصك...");
    pushBusy = true;
    updatePushToggle();
    preloadVapidPublicKey()
      .then(() => {
        if (panel.dataset.open === "true" && !pushEnabled) {
          status("أصبحت التنبيهات جاهزة للتفعيل على هاتفك.");
        }
      })
      .catch(() => {
        if (panel.dataset.open === "true") {
          status("تعذر تجهيز التنبيهات الآن. يمكنك إعادة المحاولة بالضغط على زر التفعيل.");
        }
      })
      .finally(() => {
        pushBusy = false;
        updatePushToggle();
      });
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
        // Keep optional in-page audio while open, but never duplicate the
        // operating-system notification with a toast inside the application.
        playAlertTone();

      }
    });
  }
})();
