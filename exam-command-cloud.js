// MODULE 3A: Isolated Cloud Storage & App-Session Gate
// =========================================================================
// Production exam data may only be reached from the official GitHub Pages host.
// Local files, localhost, preview deployments, and forks fail closed.
const EXAM_CONTROL_IS_PREVIEW = location.hostname !== "abudujana-school.github.io" || !/^\/student-absence-system(?:\/|$)/.test(location.pathname);
const EXAM_CONTROL_API = 'https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/exam-control';
const STUDENT_AFFAIRS_API = EXAM_CONTROL_API.replace("/exam-control", "/student-affairs");
const EXAM_CONTROL_API_KEY = 'sb_publishable_xHm5_31UUMAQwpegIxhOTg_iiGdFLW5';
let examCloudAccess = null;
let examCloudRevision = 0;
let examCloudPendingPayload = null;
let examCloudSaveTimer = null;
let examCloudSaving = false;
let examCloudFlushPromise = null;
let examCloudConflict = false;
let examCloudLastError = null;
let examCloudLastSyncedAt = null;
let examCloudLocalBackup = null;
let lastExamAccessCheckAt = 0;
const EXAM_CONTROL_LOCAL_CACHE_KEY = 'exam_control_local_cache_v1';
const EXAM_CONTROL_LOCAL_QUARANTINE_KEY = 'exam_control_local_quarantined_cache_v1';
const EXAM_CONTROL_LAST_SYNC_KEY = 'exam_control_last_cloud_sync_v1';

function readExamLocalCache() {
  try {
    const raw = localStorage.getItem(EXAM_CONTROL_LOCAL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.cacheVersion === 1 && [5, 6, 7, 8].includes(parsed.payload?.schemaVersion) &&
        Number.isSafeInteger(parsed.baseRevision) && parsed.baseRevision >= 0) return parsed;
    // Older local recovery snapshots are preserved, but never auto-promoted.
    if ([5, 6, 7, 8].includes(parsed?.schemaVersion)) return { cacheVersion: 0, payload: parsed, baseRevision: null };
  } catch (error) {}
  return null;
}

function readExamQuarantinedLocalBackups() {
  try {
    const raw = localStorage.getItem(EXAM_CONTROL_LOCAL_QUARANTINE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.snapshots)) {
      return parsed.snapshots.filter(item => item?.payload && typeof item.payload === 'object');
    }
    // Backward compatibility with the original single-snapshot quarantine format.
    return parsed?.payload && typeof parsed.payload === 'object' ? [parsed] : [];
  } catch (error) {
    return [];
  }
}

function readExamQuarantinedLocalBackup() {
  return readExamQuarantinedLocalBackups()[0] || null;
}

function preserveExamLocalBackup(localCache) {
  if (!localCache?.payload) return;
  examCloudLocalBackup = localCache;
  try {
    // Keep a small, newest-first recovery history. A later conflict must not
    // overwrite an earlier recovery copy, and an earlier copy must not hide
    // the newest unsynced monitor edit from the download action.
    const signature = item => String(item.baseRevision ?? 'legacy') + '|' + String(item.savedAt || '');
    const nextSignature = signature(localCache);
    const snapshots = [
      localCache,
      ...readExamQuarantinedLocalBackups().filter(item => signature(item) !== nextSignature)
    ].slice(0, 10);
    localStorage.setItem(EXAM_CONTROL_LOCAL_QUARANTINE_KEY, JSON.stringify({
      cacheVersion: 2,
      snapshots
    }));
  } catch (error) {
    console.warn('Exam Control recovery backup could not be copied to its quarantine key.', error);
  }
  document.getElementById('btn-exam-download-local-recovery')?.classList.remove('hidden');
}

function writeExamLocalCache(payload, baseRevision = examCloudRevision) {
  try {
    localStorage.setItem(EXAM_CONTROL_LOCAL_CACHE_KEY, JSON.stringify({
      cacheVersion: 1,
      baseRevision: Number.isSafeInteger(baseRevision) && baseRevision >= 0 ? baseRevision : 0,
      savedAt: new Date().toISOString(),
      payload
    }));
    return true;
  } catch (error) {
    return false;
  }
}

function clearExamLocalRecoveryBackups() {
  // This is called only after the server confirms an explicit administrator
  // request to delete unapproved drafts. The clean official envelope has already
  // been persisted, so quarantined copies must not resurrect an older draft.
  examCloudLocalBackup = null;
  try {
    localStorage.removeItem(EXAM_CONTROL_LOCAL_QUARANTINE_KEY);
  } catch (error) {
    console.warn('Exam Control quarantined recovery copies could not be cleared.', error);
    return false;
  }
  document.getElementById('btn-exam-download-local-recovery')?.classList.add('hidden');
  return true;
}

function canonicalExamJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalExamJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalExamJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function rebaseExamIndependentLedgerWorkspaceRecord(workspace, officialLedgers, previousOfficialLedgers) {
  if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace) ||
      !['new','edit'].includes(String(workspace.mode || ''))) return workspace;
  const draft = workspace.independentLedgers;
  const base = workspace.independentLedgersBase;
  const hasDraft = !!draft && typeof draft === 'object' && !Array.isArray(draft);
  const hasBase = !!base && typeof base === 'object' && !Array.isArray(base);
  // Older saved workspaces may predate independentLedgersBase. Compare those
  // drafts with the root ledgers that existed immediately before this save,
  // rather than assuming that a missing base means "unchanged".
  const comparisonBase = hasBase ? base : previousOfficialLedgers;
  const unchanged = (!hasDraft && !hasBase) ||
    (hasDraft && !!comparisonBase &&
      canonicalExamJson(draft) === canonicalExamJson(comparisonBase));
  if (!unchanged) return workspace;
  const cloneLedgers = () => JSON.parse(JSON.stringify(officialLedgers));
  return {
    ...workspace,
    independentLedgers:cloneLedgers(),
    independentLedgersBase:cloneLedgers()
  };
}

function rebaseExamIndependentLedgerEnvelope(envelope, officialLedgers, previousOfficialLedgers = null) {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) ||
      envelope.schemaVersion !== 8) return envelope;
  const next = { ...envelope };
  for (const key of ['workspace','officialEditWorkspace']) {
    next[key] = rebaseExamIndependentLedgerWorkspaceRecord(
      next[key], officialLedgers, previousOfficialLedgers
    );
  }
  return next;
}

function exportExamLocalRecovery() {
  const recovery = examCloudLocalBackup || readExamQuarantinedLocalBackup();
  if (!recovery?.payload) return;
  const blob = new Blob([JSON.stringify(recovery.payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'exam_control_local_recovery_' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('تم تنزيل نسخة الاسترداد المحلية للمراجعة. لم يتم اعتمادها تلقائياً.', 'success');
}

function getExamCloudLastSyncedAt() {
  if (examCloudLastSyncedAt) return examCloudLastSyncedAt;
  try {
    const stored = localStorage.getItem(EXAM_CONTROL_LAST_SYNC_KEY);
    if (stored && Number.isFinite(Date.parse(stored))) examCloudLastSyncedAt = stored;
  } catch (error) {}
  return examCloudLastSyncedAt;
}

function markExamCloudSyncSuccess() {
  examCloudLastSyncedAt = new Date().toISOString();
  try { localStorage.setItem(EXAM_CONTROL_LAST_SYNC_KEY, examCloudLastSyncedAt); } catch (error) {}
}

function setExamCloudStatus(label, tone = 'neutral') {
  const el = document.getElementById('exam-cloud-status');
  if (!el) return;
  if (tone === 'good') markExamCloudSyncSuccess();
  const lastSync = document.getElementById('exam-cloud-last-sync');
  if (lastSync) lastSync.textContent = formatExamCloudLastSync(getExamCloudLastSyncedAt());
  const styles = {
    neutral: 'background:rgba(255,255,255,.10);color:#e2e8f0;border-color:rgba(255,255,255,.15)',
    good: 'background:rgba(16,185,129,.18);color:#a7f3d0;border-color:rgba(52,211,153,.35)',
    busy: 'background:rgba(245,158,11,.18);color:#fde68a;border-color:rgba(251,191,36,.35)',
    bad: 'background:rgba(244,63,94,.18);color:#fecdd3;border-color:rgba(251,113,133,.4)'
  };
  el.textContent = label;
  el.dataset.tone = Object.prototype.hasOwnProperty.call(styles, tone) ? tone : 'neutral';
  el.style.cssText = `min-width:120px;text-align:center;border:1px solid;padding:.5rem .75rem;border-radius:.75rem;font-size:10px;font-weight:900;${styles[tone] || styles.neutral}`;
  // A revision conflict immediately locks visible editors while keeping their
  // read-only projections available for diagnosis and recovery.
  try {
    if (examCloudConflict && typeof window !== 'undefined') {
      window.refreshExamControlWorkspaceLocks?.();
    }
  } catch (error) {
    console.warn('Exam Control editor lock refresh failed.', error);
  }
}

function requestExamControlSessionFromBroadcastChannel() {
  const params = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
  const handoffId = params.get('exam-session') || '';
  if (!/^[a-f0-9]{48}$/i.test(handoffId)) return Promise.resolve('');
  // Remove the short-lived channel capability before any further navigation or sharing.
  try { history.replaceState(history.state, '', location.pathname + location.search); } catch (_) {}
  if (typeof BroadcastChannel !== 'function') return Promise.resolve('');

  const channelName = 'abu-dujana:exam-session:' + handoffId;
  const requestId = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  return new Promise(resolve => {
    let settled = false;
    let channel;
    let timeoutId = null;
    const finish = token => {
      if (settled) return;
      settled = true;
      if (timeoutId !== null) clearTimeout(timeoutId);
      try { channel?.close(); } catch (_) {}
      resolve(/^[a-f0-9]{64}$/i.test(token || '') ? token : '');
    };
    try {
      channel = new BroadcastChannel(channelName);
      channel.onmessage = event => {
        if (event.data?.type !== 'abu-dujana:exam-control-session-response' ||
            event.data?.requestId !== requestId) return;
        finish(event.data.token);
      };
      timeoutId = setTimeout(() => finish(''), 2500);
      channel.postMessage({
        type: 'abu-dujana:exam-control-session-request',
        requestId
      });
    } catch (_) {
      finish('');
    }
  });
}

function requestExamControlSessionFromOpener() {
  let openerExists = false;
  let openerClosed = true;
  try {
    openerExists = !!window.opener;
    openerClosed = openerExists ? window.opener.closed : true;
  } catch (_) {}
  if (!openerExists || openerClosed) {
    return Promise.resolve('');
  }
  const requestId = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  return new Promise(resolve => {
    let settled = false;
    const finish = token => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', receive);
      clearTimeout(timeoutId);
      resolve(/^[a-f0-9]{64}$/i.test(token || '') ? token : '');
    };
    const receive = event => {
      if (event.origin !== window.location.origin ||
          event.source !== window.opener ||
          event.data?.type !== 'abu-dujana:exam-control-session-response' ||
          event.data?.requestId !== requestId) return;
      finish(event.data.token);
    };
    window.addEventListener('message', receive);
    const timeoutId = setTimeout(() => {
      finish('');
    }, 1800);
    try {
      window.opener.postMessage({
        type: 'abu-dujana:exam-control-session-request',
        requestId
      }, window.location.origin);
    } catch (error) {
      finish('');
    }
  });
}

let examControlSessionTokenCache = '';
let examControlSessionTokenPromise = null;

async function getSchoolAppSessionToken() {
  if (/^[a-f0-9]{64}$/i.test(examControlSessionTokenCache)) return examControlSessionTokenCache;
  // Share the in-flight handoff if several API calls start during boot.
  if (examControlSessionTokenPromise) return examControlSessionTokenPromise;
  examControlSessionTokenPromise = (async () => {
    let token = '';
    // Prefer a same-document bridge when one is available.
    let bridgePresent = false;
    try {
      bridgePresent = typeof window.getExamControlSessionToken === 'function';
      token = bridgePresent ? window.getExamControlSessionToken() : '';
    } catch (error) {}
    // Normal browsers keep the app session in sessionStorage across same-origin navigation.
    if (!/^[a-f0-9]{64}$/i.test(token || '')) {
      try {
        token = sessionStorage.getItem('abuDujana_appSession') || '';
      } catch (error) {
        token = '';
      }
    }
    // In storage-restricted browsers the school app sends the token once to its authorized child.
    if (!/^[a-f0-9]{64}$/i.test(token || '')) {
      token = await requestExamControlSessionFromBroadcastChannel();
    }
    if (!/^[a-f0-9]{64}$/i.test(token || '')) {
      token = await requestExamControlSessionFromOpener();
    }
    if (/^[a-f0-9]{64}$/i.test(token || '')) examControlSessionTokenCache = token;
    return token;
  })().finally(() => { examControlSessionTokenPromise = null; });
  return examControlSessionTokenPromise;
}

// Shared authorization gates for administrative navigation and state-changing actions.
// The Edge Function remains the final authority; these guards also block local mutation
// through alternate event paths, keyboard dispatch, or direct function calls.
// Permission gate for opening administrative sections and read-only projections.
// It deliberately does not require a draft: the official snapshot remains browsable.
function requireExamManagePermission() {
  if (examCloudAccess?.canManage !== true || EXAM_COMMITTEES_VIEWER_MODE) {
    showToast('حسابك مخصص للاطلاع والطباعة فقط.', 'warning');
    return false;
  }
  return true;
}

function requireExamManageAccess() {
  if (!requireExamManagePermission()) return false;
  if (examCloudConflict) {
    showToast('هناك تعارض في النسخة السحابية. نزّل النسخة المحلية وراجعها قبل متابعة التعديلات.', 'warning');
    return false;
  }
  if (window.ExamDistributionWorkspace?.activeMode !== 'new' &&
      window.ExamDistributionWorkspace?.activeMode !== 'edit') {
    showToast('ابدأ وضع «توزيع جديد» أو «تعديل التوزيع المعتمد» قبل إجراء أي تعديل. النسخة الرسمية للعرض والطباعة فقط.', 'warning');
    return false;
  }
  return true;
}

async function examControlRequest(action, extra = {}) {
  // Defense in depth: never let this document contact production from previews,
  // local files, forks, or any host/path other than the official GitHub Pages app.
  if (EXAM_CONTROL_IS_PREVIEW) {
    const error = new Error('كنترول الاختبارات غير متاح خارج الموقع الرسمي؛ لم يتم الاتصال بالبيانات الرسمية.');
    error.status = 503;
    throw error;
  }
  const token = await getSchoolAppSessionToken();
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
    const error = new Error('لم نعثر على جلسة دخول المدرسة. ارجع إلى التطبيق وسجّل الدخول أولاً.');
    error.status = 401;
    throw error;
  }
  let response;
  const controller = new AbortController();
  const requestTimeout = setTimeout(() => controller.abort(), 20000);
  try {
    response = await fetch(EXAM_CONTROL_API, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: EXAM_CONTROL_API_KEY,
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ action, ...extra }),
      cache: 'no-store',
      signal: controller.signal
    });
  } catch (networkError) {
    const timedOut = networkError?.name === 'AbortError';
    const error = new Error(timedOut
      ? 'انتهت مهلة الاتصال بخدمة كنترول الاختبارات بعد 20 ثانية. بقيت التغييرات محلياً؛ تحقق من الاتصال ثم أعد المحاولة.'
      : 'تعذر الاتصال بخدمة كنترول الاختبارات. تحقق من الإنترنت؛ لم يتم اعتماد أي تغيير.');
    error.status = 0;
    error.code = timedOut ? 'EXAM_CLOUD_TIMEOUT' : 'EXAM_CLOUD_NETWORK';
    throw error;
  } finally {
    clearTimeout(requestTimeout);
  }
  let data = {};
  try { data = await response.json(); } catch (error) {}
  if (!response.ok) {
    const error = new Error(data.error || 'تعذر تنفيذ طلب كنترول الاختبارات.');
    error.status = response.status;
    error.revision = data.revision;
    throw error;
  }
  return data;
}

function showExamBootFailure(message, allowRetry = true) {
  const title = document.getElementById('exam-boot-title');
  const copy = document.getElementById('exam-boot-message');
  const actions = document.getElementById('exam-boot-actions');
  if (title) title.textContent = 'تعذر فتح كنترول الاختبارات';
  if (copy) copy.textContent = message;
  if (actions) actions.classList.remove('hidden');
  document.getElementById('exam-boot-retry')?.classList.toggle('hidden', !allowRetry);
  document.body.classList.add('exam-booting', 'exam-access-denied');
  document.getElementById('exam-viewer-root')?.setAttribute('aria-hidden', 'true');
  const overlay = document.getElementById('exam-boot-overlay');
  if (overlay) overlay.classList.remove('hidden');
}

function queueExamCloudSave(snapshot) {
  if (!examCloudAccess || examCloudAccess.canManage !== true || examCloudConflict) return;
  examCloudPendingPayload = snapshot;
  examCloudLastError = null;
  setExamCloudStatus('جارٍ حفظ التغييرات...', 'busy');
  if (examIndependentLedgerSaveInFlight || examIndependentLedgerSavePreparing) return;
  if (examCloudSaveTimer) clearTimeout(examCloudSaveTimer);
  examCloudSaveTimer = setTimeout(() => { flushExamCloudSave(); }, 650);
}

function flushExamCloudSave() {
  if (examIndependentLedgerSaveInFlight) {
    return Promise.resolve({
      ok: false, busy: true, conflict: examCloudConflict, revision: examCloudRevision
    });
  }
  if (examCloudSaving) {
    return examCloudFlushPromise || Promise.resolve({
      ok: false, busy: true, conflict: examCloudConflict, revision: examCloudRevision
    });
  }
  if (!examCloudPendingPayload || examCloudConflict || examCloudAccess?.canManage !== true) {
    return Promise.resolve({
      ok: !examCloudConflict && !examCloudLastError && !examCloudPendingPayload,
      conflict: examCloudConflict,
      error: examCloudLastError?.message || null,
      revision: examCloudRevision
    });
  }

  examCloudSaving = true;
  let attemptedSnapshot = null;
  if (examCloudSaveTimer) clearTimeout(examCloudSaveTimer);
  examCloudSaveTimer = null;

  const operation = (async () => {
    try {
      while (examCloudPendingPayload && !examCloudConflict) {
        const snapshot = examCloudPendingPayload;
        examCloudPendingPayload = null;
        attemptedSnapshot = snapshot;
        const response = await examControlRequest('save_state', {
          expected_revision: examCloudRevision,
          payload: snapshot
        });
        examCloudRevision = Number(response.revision) || (examCloudRevision + 1);
        // If a newer local edit arrived while this request was in flight, pair
        // that pending snapshot with the newly acknowledged server revision.
        writeExamLocalCache(examCloudPendingPayload || snapshot, examCloudRevision);
        attemptedSnapshot = null;
      }
      if (!examCloudPendingPayload && !examCloudConflict) {
        examCloudLastError = null;
        setExamCloudStatus(`تم الحفظ السحابي • ${examCloudRevision}`, 'good');
      }
    } catch (error) {
      examCloudLastError = error;
      if (error.status === 409) {
        examCloudConflict = true;
        // A newer local edit may have arrived while this request was in flight.
        // Preserve that newest pending payload ahead of the older attempted snapshot.
        const recoveryPayload = examCloudPendingPayload || attemptedSnapshot || readExamLocalCache()?.payload || null;
        examCloudPendingPayload = null;
        // The recovery remains downloadable; never retry it automatically over newer cloud state.
        if (recoveryPayload) {
          const backup = {
            cacheVersion: 1,
            baseRevision: examCloudRevision,
            savedAt: new Date().toISOString(),
            payload: recoveryPayload
          };
          examCloudLocalBackup = backup;
          // Persist the conflicted snapshot for reload/download recovery; never queue it again.
          const localSaved = writeExamLocalCache(recoveryPayload, examCloudRevision);
          preserveExamLocalBackup(backup);
          if (!localSaved) {
            setExamCloudStatus('تعارض نسخة • تعذر حفظ الاسترداد محلياً', 'bad');
          }
          document.getElementById('btn-exam-download-local-recovery')?.classList.remove('hidden');
        }
        attemptedSnapshot = null;
        setExamCloudStatus('تعارض نسخة • يلزم التحديث', 'bad');
        showToast(error.message, 'error');
      } else {
        examCloudLastError = error;
        examCloudPendingPayload = examCloudPendingPayload || attemptedSnapshot;
        setExamCloudStatus('تعذر الحفظ • أعد المحاولة', 'bad');
        showToast(error.message || 'تعذر حفظ بيانات الكنترول سحابياً.', 'error');
      }
    } finally {
      examCloudSaving = false;
      if (examCloudPendingPayload && !examCloudConflict && !examCloudLastError && examCloudAccess?.canManage === true) {
        examCloudSaveTimer = setTimeout(() => { flushExamCloudSave(); }, 900);
      }
    }

    return {
      ok: !examCloudConflict && !examCloudLastError && !examCloudPendingPayload,
      conflict: examCloudConflict,
      error: examCloudLastError?.message || null,
      revision: examCloudRevision
    };
  })();

  let trackedPromise;
  trackedPromise = operation.finally(() => {
    if (examCloudFlushPromise === trackedPromise) examCloudFlushPromise = null;
  });
  examCloudFlushPromise = trackedPromise;
  return trackedPromise;
}

let examIndependentLedgerSaveInFlight = false;
let examIndependentLedgerSavePreparing = false;

async function saveExamReserveAssignments(assignments) {
  if (examCloudAccess?.canManage !== true || examCloudAccess?.isGeneralAdmin !== true ||
      EXAM_COMMITTEES_VIEWER_MODE || EXAM_CONTROL_IS_PREVIEW || examCloudConflict) {
    showToast('حفظ سجل الاحتياط المستقل متاح لمدير النظام العام من النسخة الرسمية فقط.', 'warning');
    return false;
  }
  if (!Array.isArray(assignments) || assignments.length > 2000) {
    showToast('قائمة الاحتياط غير صالحة أو تجاوزت الحد المسموح.', 'error');
    return false;
  }
  if (examIndependentLedgerSaveInFlight || examIndependentLedgerSavePreparing) return false;
  examIndependentLedgerSavePreparing = true;
  try {
    if (examCloudSaveTimer) {
      clearTimeout(examCloudSaveTimer);
      examCloudSaveTimer = null;
    }
    if (examCloudSaving || examCloudPendingPayload) {
      const flushed = await flushExamCloudSave();
      if (flushed?.ok !== true || examCloudPendingPayload || examCloudConflict || examCloudLastError) {
        showToast('لم نحفظ الاحتياط لأن هناك تغييرات أخرى لم يكتمل حفظها. بقيت قائمة الاحتياط كما هي.', 'warning');
        return false;
      }
    }
    // Lock ordinary cloud saves only after the earlier queue is fully drained.
    examIndependentLedgerSaveInFlight = true;
    examIndependentLedgerSavePreparing = false;
    // Reserve rows are flat records; shallow-copy the rows instead of
    // serializing and parsing the entire list during every save.
    const normalized = assignments.map(item => ({ ...item }));
    const previousOfficialLedgers = window.ExamDistributionWorkspace?.getOfficialIndependentLedgers?.() || {
      reserveTeacherAssignments:state.reserveTeacherAssignments || [],
      floorMonitorAssignments:state.floorMonitorAssignments || [],
      floorMonitorSubjectLabels:state.floorMonitorSubjectLabels || {}
    };
    const response = await examControlRequest('save_reserve_assignments', {
      expected_revision: examCloudRevision,
      reserve_teacher_assignments: normalized
    });
    examCloudRevision = Number(response.revision) || (examCloudRevision + 1);
    const officialLedgers = {
      ...previousOfficialLedgers,
      reserveTeacherAssignments:normalized
    };
    // Update the official root without mutating a live committee-edit draft.
    // The workspace API rebases only drafts whose independent ledgers are untouched.
    window.ExamDistributionWorkspace?.setOfficialIndependentLedgers?.(officialLedgers);
    // If an ordinary settings edit was queued while the independent request
    // was in flight, carry the acknowledged official ledgers into that envelope.
    if (examCloudPendingPayload?.schemaVersion === 8) {
      examCloudPendingPayload = rebaseExamIndependentLedgerEnvelope({
        ...examCloudPendingPayload,
        reserveTeacherAssignments:officialLedgers.reserveTeacherAssignments,
        floorMonitorAssignments:officialLedgers.floorMonitorAssignments,
        floorMonitorSubjectLabels:officialLedgers.floorMonitorSubjectLabels
      }, officialLedgers, previousOfficialLedgers);
    }

    // The official ledger is saved independently. Rebase only workspaces whose
    // independent-ledger draft is untouched; preserve any genuine cross-duty delta.
    const cached = readExamLocalCache();
    const durableBaseRaw = cached?.payload?.schemaVersion === 8
      ? cached.payload
      : StorageManager.serialize();
    const durableBase = rebaseExamIndependentLedgerEnvelope(durableBaseRaw, officialLedgers, previousOfficialLedgers);
    const durableEnvelope = rebaseExamIndependentLedgerEnvelope({
      ...durableBase,
      schemaVersion:8,
      reserveTeacherAssignments:officialLedgers.reserveTeacherAssignments,
      floorMonitorAssignments:officialLedgers.floorMonitorAssignments,
      floorMonitorSubjectLabels:officialLedgers.floorMonitorSubjectLabels
    }, officialLedgers, previousOfficialLedgers);
    // Preserve a concurrently queued edit as local recovery, but do not mistake
    // that pending edit for the acknowledged rollback anchor.
    // In the common case there is no concurrent pending edit: the durable
    // envelope is already the correct local recovery snapshot. Rebuild a second
    // envelope only when a new edit was queued while this independent save ran.
    let recoveryEnvelope = durableEnvelope;
    if (examCloudPendingPayload?.schemaVersion === 8) {
      const recoveryBase = rebaseExamIndependentLedgerEnvelope(
        examCloudPendingPayload, officialLedgers, previousOfficialLedgers
      );
      recoveryEnvelope = rebaseExamIndependentLedgerEnvelope({
        ...recoveryBase,
        schemaVersion:8,
        reserveTeacherAssignments:officialLedgers.reserveTeacherAssignments,
        floorMonitorAssignments:officialLedgers.floorMonitorAssignments,
        floorMonitorSubjectLabels:officialLedgers.floorMonitorSubjectLabels
      }, officialLedgers, previousOfficialLedgers);
    }
    const localSaved = writeExamLocalCache(recoveryEnvelope, examCloudRevision);
    // The server has acknowledged this reserve ledger, so advance the durable
    // anchor using only the last acknowledged distribution workspace.
    lastDurableExamSnapshot = JSON.parse(JSON.stringify(durableEnvelope));
    setExamCloudStatus('تم حفظ الاحتياط مستقلاً • إصدار ' + examCloudRevision, 'good');
    if (!localSaved) {
      showToast('حُفظ الاحتياط سحابياً، لكن تعذر تحديث نسخة الاسترداد المحلية على هذا الجهاز.', 'warning');
    }
    return true;
  } catch (error) {
    if (error?.status === 409) {
      examCloudConflict = true;
      examCloudLastError = error;
      setExamCloudStatus('تعارض نسخة • أعد تحميل الكنترول قبل حفظ الاحتياط', 'bad');
      showToast('لم نحفظ الاحتياط بسبب وجود نسخة أحدث في جهاز آخر. أعد تحميل صفحة الكنترول ثم راجع القائمة.', 'warning');
    } else {
      showToast(error?.message || 'تعذر حفظ سجل الاحتياط المستقل.', 'error');
    }
    return false;
  } finally {
    examIndependentLedgerSaveInFlight = false;
    examIndependentLedgerSavePreparing = false;
    if (examCloudPendingPayload && !examCloudConflict && !examCloudSaveTimer) {
      examCloudSaveTimer = setTimeout(() => { flushExamCloudSave(); }, 650);
    }
  }
}

function attachFloorMonitorLedgerToLocalEnvelope(envelope, assignments, subjectLabels) {
  const strip = value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const next = { ...value };
    delete next.floorMonitorAssignments;
    delete next.floorMonitorSubjectLabels;
    return next;
  };
  const next = {
    ...envelope,
    schemaVersion: 8,
    floorMonitorAssignments: assignments,
    floorMonitorSubjectLabels: subjectLabels
  };
  if (next.officialSnapshot) next.officialSnapshot = strip(next.officialSnapshot);
  for (const key of ['workspace','officialEditWorkspace']) {
    const workspace = next[key];
    if (workspace && typeof workspace === 'object' && workspace.payload) {
      next[key] = { ...workspace, payload: strip(workspace.payload) };
    }
  }
  if (Array.isArray(next.recoveryWorkspaces)) {
    next.recoveryWorkspaces = next.recoveryWorkspaces.map(record => {
      const workspace = record?.workspace;
      if (!workspace || typeof workspace !== 'object' || !workspace.payload) return record;
      return { ...record, workspace: { ...workspace, payload: strip(workspace.payload) } };
    });
  }
  return next;
}

async function saveExamFloorMonitorAssignments(assignments, subjectLabels = {}) {
  let attemptedAssignmentsForRecovery = null;
  let attemptedLabelsForRecovery = null;
  if (examCloudAccess?.canManage !== true || examCloudAccess?.isGeneralAdmin !== true ||
      EXAM_COMMITTEES_VIEWER_MODE || EXAM_CONTROL_IS_PREVIEW || examCloudConflict) {
    showToast('حفظ سجل مراقبي الدور المستقل متاح لمدير النظام العام من النسخة الرسمية فقط.', 'warning');
    return false;
  }
  if (!Array.isArray(assignments) || assignments.length > 2000 ||
      !subjectLabels || typeof subjectLabels !== 'object' || Array.isArray(subjectLabels) ||
      Object.keys(subjectLabels).length > 3000) {
    showToast('قائمة مراقبي الدور أو تسميات المواد غير صالحة.', 'error');
    return false;
  }
  if (examIndependentLedgerSaveInFlight || examIndependentLedgerSavePreparing) return false;
  examIndependentLedgerSavePreparing = true;
  try {
    if (examCloudSaveTimer) {
      clearTimeout(examCloudSaveTimer);
      examCloudSaveTimer = null;
    }
    if (examCloudSaving || examCloudPendingPayload) {
      const flushed = await flushExamCloudSave();
      if (flushed?.ok !== true || examCloudPendingPayload || examCloudConflict || examCloudLastError) {
        showToast('لم نحفظ مراقبي الدور لأن هناك تغييرات أخرى لم يكتمل حفظها. بقي السجل كما هو.', 'warning');
        return false;
      }
    }
    examIndependentLedgerSaveInFlight = true;
    examIndependentLedgerSavePreparing = false;
    // Assignment rows are flat records and subject labels are primitive strings.
    // Shallow copies avoid a redundant JSON stringify/parse cycle on the save path.
    const normalizedAssignments = assignments.map(item => ({ ...item }));
    const normalizedLabels = { ...subjectLabels };
    const previousOfficialLedgers = window.ExamDistributionWorkspace?.getOfficialIndependentLedgers?.() || {
      reserveTeacherAssignments:state.reserveTeacherAssignments || [],
      floorMonitorAssignments:state.floorMonitorAssignments || [],
      floorMonitorSubjectLabels:state.floorMonitorSubjectLabels || {}
    };
    attemptedAssignmentsForRecovery = normalizedAssignments;
    attemptedLabelsForRecovery = normalizedLabels;
    const response = await examControlRequest('save_floor_monitor_assignments', {
      expected_revision: examCloudRevision,
      floor_monitor_assignments: normalizedAssignments,
      floor_monitor_subject_labels: normalizedLabels
    });
    examCloudRevision = Number(response.revision) || (examCloudRevision + 1);
    const officialLedgers = {
      ...previousOfficialLedgers,
      floorMonitorAssignments:normalizedAssignments,
      floorMonitorSubjectLabels:normalizedLabels
    };
    // Never write the just-saved official ledger into the live edit projection.
    // Its own API rebases only an independent-ledger draft that has no pending delta.
    window.ExamDistributionWorkspace?.setOfficialIndependentLedgers?.(officialLedgers);
    if (examCloudPendingPayload?.schemaVersion === 8) {
      examCloudPendingPayload = rebaseExamIndependentLedgerEnvelope(
        attachFloorMonitorLedgerToLocalEnvelope(
          examCloudPendingPayload, officialLedgers.floorMonitorAssignments,
          officialLedgers.floorMonitorSubjectLabels
        ),
        officialLedgers, previousOfficialLedgers
      );
    }
    const cached = readExamLocalCache();
    const durableBaseRaw = cached?.payload?.schemaVersion === 8
      ? cached.payload : StorageManager.serialize();
    const durableBase = rebaseExamIndependentLedgerEnvelope(durableBaseRaw, officialLedgers, previousOfficialLedgers);
    const durableEnvelope = rebaseExamIndependentLedgerEnvelope(
      attachFloorMonitorLedgerToLocalEnvelope(
        durableBase, officialLedgers.floorMonitorAssignments,
        officialLedgers.floorMonitorSubjectLabels
      ),
      officialLedgers, previousOfficialLedgers
    );
    let recoveryEnvelope = durableEnvelope;
    if (examCloudPendingPayload?.schemaVersion === 8) {
      const recoveryBase = rebaseExamIndependentLedgerEnvelope(
        examCloudPendingPayload, officialLedgers, previousOfficialLedgers
      );
      recoveryEnvelope = rebaseExamIndependentLedgerEnvelope(
        attachFloorMonitorLedgerToLocalEnvelope(
          recoveryBase, officialLedgers.floorMonitorAssignments,
          officialLedgers.floorMonitorSubjectLabels
        ),
        officialLedgers, previousOfficialLedgers
      );
    }
    const localSaved = writeExamLocalCache(recoveryEnvelope, examCloudRevision);
    lastDurableExamSnapshot = JSON.parse(JSON.stringify(durableEnvelope));
    setExamCloudStatus('تم حفظ مراقبي الدور مستقلاً • إصدار ' + examCloudRevision, 'good');
    if (!localSaved) {
      showToast('حُفظ مراقبو الدور سحابياً، لكن تعذر تحديث نسخة الاسترداد المحلية على هذا الجهاز.', 'warning');
    }
    return true;
  } catch (error) {
    if (error?.status === 409) {
      examCloudConflict = true;
      examCloudLastError = error;
      // Keep the attempted independent ledger downloadable without promoting it
      // into live state or retrying it over the newer server revision.
      try {
        const cached = readExamLocalCache();
        const durableBase = cached?.payload?.schemaVersion === 8
          ? cached.payload : StorageManager.serialize();
        const recoveryBase = examCloudPendingPayload?.schemaVersion === 8
          ? examCloudPendingPayload : durableBase;
        const recoveryEnvelope = attachFloorMonitorLedgerToLocalEnvelope(
          recoveryBase,
          attemptedAssignmentsForRecovery || state.floorMonitorAssignments || [],
          attemptedLabelsForRecovery || state.floorMonitorSubjectLabels || {}
        );
        const backup = {
          cacheVersion:1,
          baseRevision:examCloudRevision,
          savedAt:new Date().toISOString(),
          payload:recoveryEnvelope
        };
        examCloudLocalBackup = backup;
        examCloudPendingPayload = null;
        const localSaved = writeExamLocalCache(recoveryEnvelope, examCloudRevision);
        preserveExamLocalBackup(backup);
        if (!localSaved) {
          showToast('تعذر تحديث ملف الاسترداد المحلي، لكن بقيت محاولة الحفظ في نسخة الاسترداد القابلة للتنزيل إن أمكن.', 'warning');
        }
      } catch (recoveryError) {
        console.warn('Independent floor-monitor conflict recovery could not be prepared.', recoveryError);
      }
      setExamCloudStatus('تعارض نسخة • أعد تحميل الكنترول قبل حفظ مراقبي الدور', 'bad');
      showToast('لم نحفظ مراقبي الدور بسبب وجود نسخة أحدث في جهاز آخر. حُفظت محاولة التعديل للاسترداد والتنزيل؛ أعد تحميل صفحة الكنترول قبل المتابعة.', 'warning');
    } else {
      showToast(error?.message || 'تعذر حفظ سجل مراقبي الدور المستقل.', 'error');
    }
    return false;
  } finally {
    examIndependentLedgerSaveInFlight = false;
    examIndependentLedgerSavePreparing = false;
    if (examCloudPendingPayload && !examCloudConflict && !examCloudSaveTimer) {
      examCloudSaveTimer = setTimeout(() => { flushExamCloudSave(); }, 650);
    }
  }
}

async function saveExamAssignmentMovementDraft() {
  if (examCloudAccess?.canManage !== true || examCloudAccess?.isGeneralAdmin !== true ||
      EXAM_COMMITTEES_VIEWER_MODE || EXAM_CONTROL_IS_PREVIEW || examCloudConflict) {
    showToast('الحفظ الذري لحركات التكليفات متاح لمدير النظام العام من النسخة الرسمية فقط.', 'warning');
    return { ok:false, conflict:examCloudConflict, error:'صلاحية الحفظ الذري غير متاحة.' };
  }
  if (examCloudSaving || examIndependentLedgerSaveInFlight || examIndependentLedgerSavePreparing) {
    showToast('هناك عملية حفظ أخرى قيد التنفيذ؛ لم تُرسل حركة التكليفات.', 'warning');
    return { ok:false, busy:true, revision:examCloudRevision };
  }
  if (examCloudSaveTimer) {
    clearTimeout(examCloudSaveTimer);
    examCloudSaveTimer = null;
  }
  const queued = examCloudPendingPayload;
  const editWorkspace = queued?.officialEditWorkspace?.mode === 'edit'
    ? queued.officialEditWorkspace
    : queued?.workspace?.mode === 'edit' ? queued.workspace : null;
  const draftLedgers = editWorkspace?.independentLedgers;
  const baseLedgers = editWorkspace?.independentLedgersBase;
  const hasLedgerBundle = value => value && typeof value === 'object' && !Array.isArray(value) &&
    Array.isArray(value.reserveTeacherAssignments) &&
    Array.isArray(value.floorMonitorAssignments) &&
    value.floorMonitorSubjectLabels && typeof value.floorMonitorSubjectLabels === 'object' &&
    !Array.isArray(value.floorMonitorSubjectLabels);
  if (!queued || queued.schemaVersion !== 8 || !editWorkspace ||
      !hasLedgerBundle(draftLedgers) || !hasLedgerBundle(baseLedgers) ||
      !Array.isArray(queued.reserveTeacherAssignments) ||
      !Array.isArray(queued.floorMonitorAssignments) ||
      !queued.floorMonitorSubjectLabels || typeof queued.floorMonitorSubjectLabels !== 'object' ||
      Array.isArray(queued.floorMonitorSubjectLabels)) {
    showToast('تعذر تجهيز حزمة الحركة الذرية؛ يجب أن تحتوي مسودة التعديل على سجلي التكليفات وقاعدة السجلات الرسمية.', 'error');
    return { ok:false, error:'حزمة الحركة الذرية غير مكتملة.', revision:examCloudRevision };
  }

  const snapshot = JSON.parse(JSON.stringify(queued));
  examCloudPendingPayload = null;
  examIndependentLedgerSaveInFlight = true;
  examCloudLastError = null;
  setExamCloudStatus('جارٍ حفظ حركة التكليفات والسجلات المرتبطة معاً...', 'busy');
  try {
    const response = await examControlRequest('save_assignment_movement', {
      expected_revision:examCloudRevision,
      payload:snapshot
    });
    examCloudRevision = Number(response.revision) || (examCloudRevision + 1);
    examCloudLastError = null;
    const pending = examCloudPendingPayload;
    if (pending && pending.schemaVersion === 8) {
      // A newer ordinary edit may arrive while this request is in flight.
      // Keep that edit, but carry forward the ledgers acknowledged atomically here.
      const savedEditWorkspace = snapshot.officialEditWorkspace?.mode === 'edit'
        ? snapshot.officialEditWorkspace : snapshot.workspace;
      const pendingEditKey = pending.officialEditWorkspace?.mode === 'edit'
        ? 'officialEditWorkspace' : pending.workspace?.mode === 'edit' ? 'workspace' : null;
      if (savedEditWorkspace && pendingEditKey) {
        examCloudPendingPayload = {
          ...pending,
          [pendingEditKey]: {
            ...pending[pendingEditKey],
            independentLedgers:savedEditWorkspace.independentLedgers,
            independentLedgersBase:savedEditWorkspace.independentLedgersBase
          }
        };
      } else {
        examCloudPendingPayload = pending;
      }
    }
    const localPayload = examCloudPendingPayload || snapshot;
    const localSaved = writeExamLocalCache(localPayload, examCloudRevision);
    markExamCloudSyncSuccess();
    setExamCloudStatus('حُفظت حركة التكليفات والسجلات المرتبطة ذرياً • إصدار ' + examCloudRevision, 'good');
    if (!localSaved) {
      showToast('أكد الخادم الحفظ الذري، لكن تعذر تحديث نسخة الاسترداد المحلية على هذا الجهاز.', 'warning');
    }
    return { ok:true, revision:examCloudRevision, localSaved, atomic:true };
  } catch (error) {
    examCloudLastError = error;
    const recoveryPayload = examCloudPendingPayload || snapshot;
    examCloudPendingPayload = null;
    if (error?.status === 409) {
      examCloudConflict = true;
      const backup = {
        cacheVersion:1,
        baseRevision:examCloudRevision,
        savedAt:new Date().toISOString(),
        payload:recoveryPayload
      };
      examCloudLocalBackup = backup;
      writeExamLocalCache(recoveryPayload, examCloudRevision);
      preserveExamLocalBackup(backup);
      document.getElementById('btn-exam-download-local-recovery')?.classList.remove('hidden');
      setExamCloudStatus('تعارض نسخة • لم تُحفظ حركة التكليفات', 'bad');
      showToast('رفض الخادم الحركة لأن إصدار الكنترول تغيّر. لم يُحفظ أي جزء من اللجان أو الاحتياط أو مراقبي الدور؛ نزّل نسخة الاسترداد وحدّث الكنترول.', 'warning');
      return { ok:false, conflict:true, revision:Number(error.revision)||examCloudRevision, error:error.message };
    }
    examCloudPendingPayload = recoveryPayload;
    writeExamLocalCache(recoveryPayload, examCloudRevision);
    setExamCloudStatus('تعذر الحفظ الذري • بقيت الحركة في المسودة لإعادة المحاولة', 'bad');
    showToast(error?.message || 'تعذر حفظ حزمة حركة التكليفات ذرياً. بقيت المسودة محلياً.', 'error');
    return { ok:false, error:error?.message || 'تعذر الحفظ الذري.', revision:examCloudRevision };
  } finally {
    examIndependentLedgerSaveInFlight = false;
    if (examCloudPendingPayload && !examCloudConflict && !examCloudLastError && !examCloudSaveTimer) {
      examCloudSaveTimer = setTimeout(() => { flushExamCloudSave(); }, 900);
    }
  }
}

window.ExamControlCloud = {
  saveReserveAssignments: saveExamReserveAssignments,
  saveFloorMonitorAssignments: saveExamFloorMonitorAssignments,
  saveAssignmentMovementDraft: saveExamAssignmentMovementDraft,
  clearDraftRecoveryBackups: clearExamLocalRecoveryBackups
};

// The view-only page may use get_state as its live authorization check: the
// deployed gateway checks the current session, access and freeze before reading
// state, then returns the same permissions and principal as get_access.
async function readExamBootState(requestedAdminMode, standaloneInteractive) {
  const viewerOnly = EXAM_COMMITTEES_VIEWER_MODE === true &&
    !requestedAdminMode && !standaloneInteractive;
  let cloud = null;
  let access = null;
  if (viewerOnly) {
    cloud = await examControlRequest('get_state');
    if (cloud?.can_view === false || cloud?.is_frozen === true) {
      throw new Error('لا تملك صلاحية الاطلاع على الاختبارات النهائية.');
    }
    // Older Edge releases omit these fields. Do not infer grants from a
    // payload or a remembered session; perform the existing live access check.
    if (cloud?.can_view === true && typeof cloud.can_manage === 'boolean' &&
        typeof cloud.is_general_admin === 'boolean' &&
        typeof cloud.principal?.type === 'string' &&
        typeof cloud.principal?.name === 'string') {
      access = cloud;
    }
  }
  if (!access) access = await examControlRequest('get_access');
  if (access.can_view !== true) throw new Error('لا تملك صلاحية الاطلاع على الاختبارات النهائية.');
  // Administrative/standalone modes still authorize before requesting state.
  if (standaloneInteractive && (!requestedAdminMode || access.can_manage !== true || access.is_general_admin !== true)) {
    throw new Error('مركز التعديل التفاعلي متاح لمدير النظام العام فقط.');
  }
  if (requestedAdminMode && access.can_manage !== true) {
    throw new Error('لا تملك صلاحية دخول كنترول الاختبارات النهائية. يمكنك الاطلاع فقط من صفحة الاختبارات.');
  }
  if (!cloud) cloud = await examControlRequest('get_state');
  return { access, cloud };
}

async function bootExamCloud() {
  try {
    if (EXAM_CONTROL_IS_PREVIEW) {
      throw new Error('كنترول الاختبارات معطّل في بيئة المعاينة المعزولة؛ لا يتم توصيلها ببيانات الكنترول الرسمية.');
    }
    setExamCloudStatus('التحقق من الصلاحية...', 'busy');
    const requestedAdminMode = new URLSearchParams(location.search).get('mode') === 'admin';
    const standaloneInteractive = window.ExamInteractiveCenter?.isStandalone() === true;
    const { access, cloud } = await readExamBootState(requestedAdminMode, standaloneInteractive);
    examCloudAccess = {
      canManage: access.can_manage === true,
      isGeneralAdmin: access.is_general_admin === true,
      principal: access.principal || null
    };
    examCloudRevision = Number(cloud.revision) || 0;
    if (standaloneInteractive) {
      if (!cloud.payload || Number(cloud.payload.schemaVersion) < 7) {
        examCloudAccess = null;
        throw new Error('لا يوجد توزيع سحابي حديث صالح للعرض. راجع الكنترول الرئيسي أولاً.');
      }
    }
    if (cloud.payload) {
      if (!StorageManager.hydrate(cloud.payload, {
        skipReleaseOptimization: true,
        skipDerivedRecompute: EXAM_COMMITTEES_VIEWER_MODE === true
      })) {
        throw new Error('نسخة بيانات الكنترول الموجودة على الخادم غير مكتملة. أوقفنا التحميل منعاً لاستبدال البيانات.');
      }
    } else {
      state.teachers = makeSampleTeachers(0, 0);
      state.isDemoMode = false;
      state.assignments = null;
      state.teacherStats = null;
      state.auditLog = [];
      state.distributionDirty = false;
      state.distributionVersion = 0;
      state.lastDistributedAt = null;
    }

    // Restore a draft only when its saved cloud base revision is still current
    // AND its embedded official snapshot byte-for-byte matches the server official.
    // The official view is loaded first and remains active until the administrator
    // explicitly presses "Resume draft".
    if (examCloudAccess.canManage && !EXAM_COMMITTEES_VIEWER_MODE) {
      const localCache = readExamLocalCache();
      if (localCache?.payload) {
        const cloudOfficial = cloud.payload?.schemaVersion === 8
          ? cloud.payload.officialSnapshot
          : cloud.payload;
        const localOfficial = localCache.payload?.schemaVersion === 8
          ? localCache.payload.officialSnapshot
          : localCache.payload;
        const sameOfficial = !!cloudOfficial && !!localOfficial &&
          canonicalExamJson(localOfficial) === canonicalExamJson(cloudOfficial);
        const sameFullPayload = !!cloud.payload &&
          canonicalExamJson(localCache.payload) === canonicalExamJson(cloud.payload);
        if (standaloneInteractive && !sameFullPayload) {
          // The standalone tab must never promote a local recovery draft.
          // Preserve divergent data durably before replacing the shared cache.
          preserveExamLocalBackup(localCache);
          const preserved = readExamQuarantinedLocalBackups().some(item =>
            canonicalExamJson(item) === canonicalExamJson(localCache));
          if (!preserved || !writeExamLocalCache(cloud.payload, examCloudRevision)) {
            examCloudAccess = null;
            throw new Error('تعذر تأمين نسخة الاسترداد المحلية. نزّلها من الكنترول الرئيسي قبل فتح مركز التعديل.');
          }
          showToast('فتحنا أحدث نسخة سحابية وحفظنا النسخة المحلية المختلفة للاسترداد دون اعتمادها.', 'warning');
        } else if (sameFullPayload) {
          writeExamLocalCache(cloud.payload, examCloudRevision);
        } else if (localCache.cacheVersion === 1 &&
            localCache.baseRevision === examCloudRevision && sameOfficial &&
            localCache.payload?.schemaVersion === 8 &&
            (localCache.payload.workspace !== null ||
              localCache.payload.officialEditWorkspace != null)) {
          const recoveredEnvelope = {
            schemaVersion: 8,
            officialSnapshot: cloudOfficial,
            workspace: localCache.payload.workspace ?? null,
            officialEditWorkspace: localCache.payload.officialEditWorkspace ?? null,
            // Older local caches predate the recovery archive field. Never
            // let their rehydration turn an existing server archive into [].
            recoveryWorkspaces: Array.isArray(localCache.payload.recoveryWorkspaces)
              ? localCache.payload.recoveryWorkspaces
              : (Array.isArray(cloud.payload?.recoveryWorkspaces)
                ? cloud.payload.recoveryWorkspaces : [])
          };
          if (StorageManager.hydrate(recoveredEnvelope, { skipReleaseOptimization: true })) {
            const serialized = StorageManager.serialize();
            examCloudPendingPayload = serialized;
            writeExamLocalCache(serialized, examCloudRevision);
            showToast('وجدنا مسودة غير مكتملة المزامنة مرتبطة بالنسخة الرسمية الحالية. حُفظت للاستئناف اليدوي ولم تُفتح أو تُعتمد تلقائياً.', 'warning');
          } else {
            preserveExamLocalBackup(localCache);
            showToast('تعذر التحقق من المسودة المحلية؛ احتفظنا بها منفصلة ولم نستبدل بيانات الخادم.', 'warning');
          }
        } else if (sameOfficial && localCache.payload?.schemaVersion === 8 &&
            localCache.payload.workspace === null &&
            localCache.payload.officialEditWorkspace == null) {
          writeExamLocalCache(cloud.payload || StorageManager.serialize(), examCloudRevision);
        } else {
          preserveExamLocalBackup(localCache);
          const authoritativePayload = cloud.payload || StorageManager.serialize();
          const refreshed = writeExamLocalCache(authoritativePayload, examCloudRevision);
          showToast(refreshed
            ? 'وجدنا نسخة محلية لا تطابق النسخة الرسمية الحالية. حفظناها منفصلة للمراجعة وفتحنا بيانات الخادم فقط.'
            : 'وجدنا نسخة محلية مختلفة. احتفظنا بها للمراجعة لكن تعذر تحديث النسخة الأساسية على هذا الجهاز.',
          'warning');
        }
      }
      const quarantinedLocalCache = readExamQuarantinedLocalBackup();
      if (!examCloudLocalBackup && quarantinedLocalCache?.payload) {
        examCloudLocalBackup = quarantinedLocalCache;
        // Keep the prior recovery snapshot downloadable without repeating a
        // warning on every page refresh. It is preserved and never auto-restored.
        document.getElementById('btn-exam-download-local-recovery')?.classList.remove('hidden');
      }
    }
    window.ExamInteractiveCenter?.refreshEntry();
    window.ExamInteractiveCenter?.armRevisionBus();
    // One-time, explicit migration from the original standalone browser key.
    // The old key is never deleted or overwritten; import is offered only when
    // the isolated cloud store is empty and no newer recovery cache exists.
    if (examCloudAccess.canManage === true && !EXAM_COMMITTEES_VIEWER_MODE && !cloud.payload &&
        !localStorage.getItem(EXAM_CONTROL_LOCAL_CACHE_KEY)) {
      try {
        const legacyRaw = localStorage.getItem(StorageManager.KEY);
        if (legacyRaw) {
          const legacyPayload = JSON.parse(legacyRaw);
          const legacyIsValid = [5, 6, 7].includes(legacyPayload?.schemaVersion) &&
            Array.isArray(legacyPayload?.teachers?.omani) &&
            Array.isArray(legacyPayload?.teachers?.expat);
          if (legacyIsValid && window.confirm(
            'وجدنا بيانات سابقة لكنترول الاختبارات محفوظة على هذا المتصفح. هل تريد نقلها إلى قاعدة الكنترول المستقلة؟\\n\\nلن تُحذف النسخة القديمة من جهازك، ولن يتم النقل إلا بعد موافقتك. تأكد من أنك على جهاز الإدارة الصحيح.'
          )) {
            if (!StorageManager.hydrate(legacyPayload, { skipReleaseOptimization: true })) {
              throw new Error('تعذر التحقق من بنية البيانات القديمة.');
            }
            examCloudPendingPayload = StorageManager.serialize();
            writeExamLocalCache(examCloudPendingPayload, examCloudRevision);
            showToast('تم تجهيز البيانات السابقة للمزامنة الآمنة مع كنترول الاختبارات.', 'info');
          }
        }
      } catch (legacyError) {
        console.error('Legacy exam-control migration was not applied', legacyError);
        showToast('تعذر قراءة النسخة السابقة. بقيت كما هي دون تعديل.', 'warning');
      }
    }

    // Upgrade only legacy v5/v6 core formats immediately. A valid v7 official
    // snapshot is not rewritten merely on page-open: its v8 envelope is created
    // when a workspace starts or the administrator makes the first real edit.
    // This avoids a delayed empty-envelope save racing with a newly opened draft.
    if (examCloudAccess.canManage === true && examCloudAccess.isGeneralAdmin === true &&
        cloud.payload && Number(cloud.payload.schemaVersion) < 7 && !examCloudPendingPayload) {
      examCloudPendingPayload = StorageManager.serialize();
      writeExamLocalCache(examCloudPendingPayload, examCloudRevision);
      showToast('تم تجهيز ترقية النسخة القديمة إلى بنية الكنترول الحالية مع الحفاظ على التكليفات السابقة.', 'info');
    }

    document.getElementById('chk-grading-release').checked = state.enableGradingRelease;
    applyExamReadOnlyMode();
    const scheduleNav = document.getElementById('nav-exam-schedule');
    if (scheduleNav) scheduleNav.classList.toggle('hidden', examCloudAccess?.canManage !== true);
    const gradingReleaseNav = document.getElementById('nav-exam-grading-release');
    if (gradingReleaseNav) gradingReleaseNav.classList.toggle(
      'hidden',
      !(requestedAdminMode && examCloudAccess?.isGeneralAdmin === true && !EXAM_COMMITTEES_VIEWER_MODE)
    );
    const securityNav = document.getElementById('nav-exam-security');
    if (securityNav) securityNav.classList.toggle(
      'hidden',
      !(requestedAdminMode && examCloudAccess?.isGeneralAdmin === true && !EXAM_COMMITTEES_VIEWER_MODE)
    );
    if (EXAM_COMMITTEES_VIEWER_MODE) {
      setupExamViewer();
      document.getElementById('exam-viewer-control-button')?.classList.toggle('hidden', examCloudAccess?.canManage !== true);
      document.getElementById('exam-viewer-root').style.display = 'block';
      document.getElementById('exam-viewer-root').removeAttribute('aria-hidden');
      document.getElementById('exam-viewer-root').removeAttribute('inert');
      document.body.classList.remove('exam-booting', 'exam-access-denied');
      document.getElementById('exam-boot-overlay')?.classList.add('hidden');
      setExamCloudStatus('عرض اللجان • قراءة فقط', 'good');
      return;
    }
    // Keep the first screen responsive: use saved decisions and baseline recommendations
    // during boot, then run coverage optimization only when the release panel is opened.
    // hydrateCore() already recomputes derived state when it restores an assignment array.
    // Recompute here only for legacy/empty payloads that intentionally have no assignment array.
    if (!Array.isArray(state.assignments)) {
      recomputeDerivedState({ skipReleaseOptimization: true });
    }
    renderAll();
    switchTab('home');
    if (new URLSearchParams(location.search).has('securityAction')) {
      showToast('انتقلت أدوات تصفير الاختبارات إلى تبويب أمان الكنترول داخل صفحة الاختبارات. لم يتم تنفيذ أي تصفير من هذا الرابط القديم.', 'info');
      const remainingQuery = new URLSearchParams(location.search);
      remainingQuery.delete('securityAction');
      const remainingSearch = remainingQuery.toString();
      history.replaceState(null, '', location.pathname + (remainingSearch ? '?' + remainingSearch : '') + location.hash);
    }
    renderExamDistributionWorkspace();
    if (new URLSearchParams(location.search).get('mode') === 'admin' &&
        examCloudAccess.canManage === true &&
        window.ExamDistributionWorkspace?.activeMode) {
      openScheduleManager();
    }
    document.body.classList.remove('exam-booting', 'exam-access-denied');
    document.querySelector('body > header')?.removeAttribute('inert');
    document.querySelector('body > main')?.removeAttribute('inert');
    document.getElementById('exam-viewer-root')?.removeAttribute('aria-hidden');
    document.getElementById('exam-boot-overlay')?.classList.add('hidden');
    setExamCloudStatus('متصل', 'good');
    const cloudStatus = document.getElementById('exam-cloud-status');
    if (cloudStatus) cloudStatus.title = examCloudAccess.canManage ? 'اتصال سحابي — صلاحية الإدارة' : 'اتصال سحابي — عرض مباشر';
    if (standaloneInteractive) window.ExamInteractiveCenter?.enter();
    if (examCloudPendingPayload && examCloudAccess.canManage) flushExamCloudSave();
  } catch (error) {
    showExamBootFailure(error.message || 'تعذر التحقق من صلاحية الدخول إلى الكنترول.');
    setExamCloudStatus('الدخول غير متاح', 'bad');
  }
}

function requestExamAdminPin() {
  const modal = document.getElementById('exam-admin-pin-modal');
  const form = document.getElementById('exam-admin-pin-form');
  const input = document.getElementById('exam-admin-pin-input');
  const cancel = document.getElementById('exam-admin-pin-cancel');
  const error = document.getElementById('exam-admin-pin-error');
  if (!modal || !form || !input || !cancel || !error) {
    throw new Error('تعذر فتح نافذة التحقق من كلمة مرور مدير النظام.');
  }

  return new Promise(resolve => {
    let settled = false;
    const previousFocus = document.activeElement;
    const cleanup = () => {
      form.removeEventListener('submit', onSubmit);
      cancel.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKeydown);
      input.value = '';
      error.textContent = '';
      modal.classList.add('hidden');
      if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
    };
    const finish = value => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const onSubmit = event => {
      event.preventDefault();
      const pin = String(input.value || '').trim();
      if (!/^[0-9]{4,10}$/.test(pin)) {
        error.textContent = 'أدخل كلمة مرور مدير النظام المكونة من 4 إلى 10 أرقام.';
        input.focus();
        return;
      }
      finish(pin);
    };
    const onCancel = () => finish('');
    const onBackdrop = event => {
      if (event.target === modal) finish('');
    };
    const onKeydown = event => {
      if (event.key === 'Escape' && !modal.classList.contains('hidden')) {
        event.preventDefault();
        finish('');
      }
    };

    form.addEventListener('submit', onSubmit);
    cancel.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKeydown);
    modal.classList.remove('hidden');
    input.value = '';
    error.textContent = '';
    input.focus();
  });
}

async function resetExamObserversWithAdminPin(pin) {
  if (!/^[0-9]{4,10}$/.test(String(pin || ''))) {
    throw new Error('كلمة مرور مدير النظام غير صالحة.');
  }
  if (EXAM_CONTROL_IS_PREVIEW) {
    const error = new Error('كنترول الاختبارات غير متاح خارج الموقع الرسمي.');
    error.status = 503;
    throw error;
  }
  const token = await getSchoolAppSessionToken();
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
    const error = new Error('انتهت جلسة المدرسة. أعد تسجيل الدخول ثم حاول مجدداً.');
    error.status = 401;
    throw error;
  }

  let response;
  try {
    response = await fetch(STUDENT_AFFAIRS_API, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: EXAM_CONTROL_API_KEY,
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ action: 'admin_reset_exam_observers', pin }),
      cache: 'no-store'
    });
  } catch (_) {
    throw new Error('تعذر الاتصال بخدمة التحقق. لم يتم تصفير المراقبين.');
  }
  let data = {};
  try { data = await response.json(); } catch (_) {}
  if (!response.ok) {
    const error = new Error(data.error || 'تعذر التحقق من كلمة مرور مدير النظام.');
    error.status = response.status;
    throw error;
  }
  if (data.ok !== true) throw new Error('لم يؤكد الخادم اكتمال تصفير المراقبين.');
  return {
    ok: true,
    changed: data.changed === true || data.result?.changed === true,
    revision: Number(data.revision ?? data.result?.revision ?? 0),
    result: data.result
  };
}

async function executeExamControlReset(kind) {
  if (examCloudAccess?.isGeneralAdmin !== true || EXAM_COMMITTEES_VIEWER_MODE) {
    showToast('إجراءات التصفير متاحة لمدير النظام العام فقط.', 'warning');
    return;
  }
  if (examCloudConflict) {
    showToast('يوجد تعارض في النسخة السحابية؛ لا يمكن تنفيذ التصفير قبل معالجة التعارض.', 'warning');
    return;
  }
  if (window.ExamDistributionWorkspace?.activeMode ||
      window.ExamDistributionWorkspace?.hasDraft) {
    showToast('أغلق مسودة التوزيع أو اعتمدها أولاً قبل تنفيذ إجراءات الأمان على النسخة الرسمية.', 'warning');
    return;
  }
  const actions = {
    schedule: {
      action: 'reset_exam_schedule',
      phrase: 'تصفير جدول الاختبارات',
      title: 'تصفير جدول الاختبارات لجميع الصفوف',
      message: 'سيتم إفراغ جدول المراحل والاختبارات وتكليفات اللجان والأقفال والتكليفات المرتبطة بها. ستبقى قائمة المراقبين وتعريفات المراحل ودليل معلمي المدرسة كما هي.'
    },
    observers: {
      title: 'تصفير قائمة مراقبي الاختبارات النهائية',
      message: 'سيتم حذف أسماء المراقبين من قائمة الكنترول وتكليفاتهم وأقفالهم وتكليفات مراقب الدور فقط. سيبقى دليل معلمي المدرسة وجدول الاختبارات وجميع سجلات تطبيق المدرسة كما هي.'
    }
  };
  const item = actions[kind];
  if (!item) return;
  if (!window.confirm(item.title + '\n\n' + item.message + '\n\nهذا الإجراء لا يمكن التراجع عنه من داخل الكنترول.')) return;

  let adminPin = '';
  if (kind === 'schedule') {
    const typed = window.prompt('للتأكيد اكتب العبارة التالية كما هي:\n' + item.phrase);
    if (typed !== item.phrase) {
      showToast('لم يتم تنفيذ التصفير؛ عبارة التأكيد غير مطابقة.', 'warning');
      return;
    }
  } else {
    adminPin = await requestExamAdminPin();
    if (!adminPin) return;
  }

  const status = document.getElementById('exam-command-security-status');
  const buttons = [
    document.getElementById('btn-exam-reset-schedule'),
    document.getElementById('btn-exam-reset-observers')
  ].filter(Boolean);
  buttons.forEach(button => { button.disabled = true; });
  if (status) status.textContent = 'جارٍ التحقق من اكتمال الحفظ ثم تنفيذ العملية الذرية...';
  try {
    if (examCloudSaving) throw new Error('يوجد حفظ سحابي جارٍ. انتظر اكتماله ثم أعد تنفيذ العملية.');
    if (examCloudPendingPayload) {
      await flushExamCloudSave();
      if (examCloudPendingPayload || examCloudLastError || examCloudConflict) {
        throw new Error('لم يكتمل حفظ التعديلات المعلقة. لم يُنفذ التصفير.');
      }
    }

    const result = kind === 'observers'
      ? await resetExamObserversWithAdminPin(adminPin)
      : await examControlRequest(item.action);
    adminPin = '';
    if (result.ok !== true) throw new Error('لم يؤكد الخادم إتمام عملية التصفير.');
    const suffix = result.changed === false
      ? ' لم تكن هناك بيانات سابقة تحتاج إلى تصفير.'
      : ' سُجلت العملية في سجل تدقيق الكنترول.';
    showToast(item.title + ' بنجاح.', 'success');

    // Rehydrate only from the new server revision; never keep the pre-reset state in memory.
    const cloud = await examControlRequest('get_state');
    if (!cloud.payload || !StorageManager.hydrate(cloud.payload, { skipReleaseOptimization: true })) {
      throw new Error('تم تنفيذ التصفير، لكن تعذر تحديث العرض. أعد تحميل صفحة الكنترول للتحقق من الحالة الجديدة.');
    }
    examCloudRevision = Number(cloud.revision) || 0;
    examCloudPendingPayload = null;
    writeExamLocalCache(cloud.payload, examCloudRevision);
    renderAll();
    switchTab('security');
    if (status) status.textContent = item.title + ' بنجاح.' + suffix;
  } catch (error) {
    adminPin = '';
    if (status) status.textContent = error.message || 'تعذر تنفيذ عملية التصفير.';
    showToast(status?.textContent || 'تعذر تنفيذ عملية التصفير.', 'error');
  } finally {
    adminPin = '';
    buttons.forEach(button => { button.disabled = false; });
  }
}
function isExamEditableControlFocused() {
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) return false;
  if (active.isContentEditable) return true;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(String(active.tagName || '')) &&
    !active.disabled && !active.readOnly;
}

async function revalidateExamAccess() {
  if (!examCloudAccess || document.visibilityState === 'hidden') return;
  if (Date.now() - lastExamAccessCheckAt < 20000) return;
  lastExamAccessCheckAt = Date.now();
  try {
    const isIdle = () => !examCloudSaving && !examCloudPendingPayload && !examCloudConflict &&
      globalThis.ExamInteractiveAssignmentEditor?.hasUnsavedChanges !== true &&
      !isExamEditableControlFocused();
    const requestedRevision = examCloudRevision;
    // The state endpoint already revalidates the session, live access and freeze.
    // Older Edge versions omit the access metadata and fall back to get_access.
    const cloud = isIdle() ? await examControlRequest('get_state', {
      known_revision: requestedRevision
    }) : null;
    const latest = cloud?.can_view === true && typeof cloud.can_manage === 'boolean' &&
      typeof cloud.is_general_admin === 'boolean'
      ? cloud
      : await examControlRequest('get_access');
    if (latest.can_view !== true) {
      examCloudAccess = null;
      showExamBootFailure('تم سحب صلاحية الاطلاع على كنترول الاختبارات أو انتهت الجلسة. ارجع إلى تطبيق المدرسة وسجّل الدخول مجدداً.', false);
      return;
    }
    if ((latest.can_manage === true) !== (examCloudAccess.canManage === true) ||
        (latest.is_general_admin === true) !== (examCloudAccess.isGeneralAdmin === true)) {
      location.reload();
      return;
    }

    // Another authorized device or tab may have saved since this page opened.
    // Refresh only while the local editor is idle; never replace a pending save,
    // an active conflict recovery, or text currently being edited in a form.
    // Recheck after the network wait as edits/saves may have started meanwhile.
    if (!cloud || !isIdle() || examCloudRevision !== requestedRevision) return;
    const latestRevision = Number(cloud.revision) || 0;
    if (cloud.not_modified === true) {
      // Never hydrate an omitted payload (even if a malformed response claims
      // a different revision). The next live poll can retry safely.
      return;
    }
    if (latestRevision === examCloudRevision) return;

    if (cloud.payload) {
      if (!StorageManager.hydrate(cloud.payload, { skipReleaseOptimization: true })) {
        showToast('وصل إصدار أحدث من بيانات الكنترول، لكن تعذر التحقق من بنيته. لم نستبدل البيانات المفتوحة.', 'warning');
        return;
      }
    } else {
      state.teachers = makeSampleTeachers(0, 0);
      state.isDemoMode = false;
      state.assignments = null;
      state.teacherStats = null;
      state.auditLog = [];
      state.distributionDirty = false;
      state.distributionVersion = 0;
      state.lastDistributedAt = null;
      recomputeDerivedState();
    }

    examCloudRevision = latestRevision;
    const authoritativePayload = cloud.payload || StorageManager.serialize();
    if (!writeExamLocalCache(authoritativePayload, examCloudRevision)) {
      showToast('حُدثت بيانات الكنترول من الخادم، لكن تعذر تحديث نسخة الاسترداد المحلية على هذا الجهاز.', 'warning');
    } else {
      showToast('تم تحديث بيانات الكنترول من الخادم بعد حفظ تعديل أحدث في جلسة أخرى.', 'info');
    }
    if (EXAM_COMMITTEES_VIEWER_MODE) {
      setupExamViewer();
    } else {
      recomputeDerivedState({ skipReleaseOptimization: true });
      renderAll();
    }
    setExamCloudStatus('متصل • إصدار ' + examCloudRevision, 'good');
  } catch (error) {
    if (error.status === 401 || error.status === 403 || error.status === 423) {
      examCloudAccess = null;
      const message = error.status === 423
        ? 'قسم الاختبارات النهائية مجمّد حالياً من الإدارة.'
        : 'انتهت الجلسة أو لم تعد تملك صلاحية الاطلاع على الاختبارات النهائية.';
      showExamBootFailure(message + ' ارجع إلى تطبيق المدرسة وسجّل الدخول مجدداً.', false);
    }
  }
}

function applyExamReadOnlyMode() {
  const readOnly = EXAM_COMMITTEES_VIEWER_MODE || examCloudAccess?.canManage !== true;
  document.body.classList.toggle('exam-readonly', readOnly);
  if (readOnly) {
    // Lock every editable control inside the stage panel, including the
    // Grade 11 subject selectors (not only the committee checkboxes).
    document.querySelectorAll('#tab-stage input,#tab-stage select,#tab-stage textarea').forEach(control => {
      control.disabled = true;
      control.setAttribute('aria-disabled', 'true');
    });
    document.querySelectorAll('#tab-stage [data-g11-all],#tab-stage [data-g11-none],#tab-stage [data-g11-track-all]').forEach(control => {
      control.disabled = true;
      control.setAttribute('aria-disabled', 'true');
    });
    // The grading-release toggle sits outside the stage/teacher panels.
    const gradingRelease = document.getElementById('chk-grading-release');
    if (gradingRelease) {
      gradingRelease.disabled = true;
      gradingRelease.setAttribute('aria-disabled', 'true');
    }
    document.querySelectorAll('#tab-teachers input,#tab-teachers select,#tab-teachers textarea,#tab-teachers button').forEach(control => {
      control.disabled = true;
      control.setAttribute('aria-disabled', 'true');
    });
    document.querySelectorAll('#tab-schedule input,#tab-schedule select,#tab-schedule textarea,#tab-schedule button').forEach(control => {
      control.disabled = true;
      control.setAttribute('aria-disabled', 'true');
    });
    document.querySelectorAll('#tab-grading-release input,#tab-grading-release select,#tab-grading-release textarea,#tab-grading-release button').forEach(control => {
      control.disabled = true;
      control.setAttribute('aria-disabled', 'true');
    });
  }
}

// A read-only grant can browse, inspect and print, but cannot modify local state.
document.addEventListener('click', (event) => {
  if (examCloudAccess?.canManage === true) return;
  const blocked = event.target?.closest?.([
    '#btn-run-algo','#btn-run-algo-empty','#btn-dirty-rerun','#nav-exam-grading-release','[data-tab="grading-release"]','#tab-grading-release input','#tab-grading-release select','#tab-grading-release button','[data-tab="teachers"]',
    '[data-swap-uid]','[data-confirm-swap]','[data-comm-pick]',
    '#btn-g11-default','[data-g11-all]','[data-g11-none]','[data-g11-track-all]',
    '#btn-comm-auto','#btn-comm-toggle-lock','#btn-bulk-omani',
    '#btn-bulk-expat','#btn-bulk-smart','#btn-apply-bulk-subject','#btn-apply-bulk-omani',
    '#btn-apply-bulk-expat','#btn-clear-teachers','#btn-delete-all-teachers',
    '#btn-delete-selected-teachers',
    '#btn-save-excuse','#btn-clear-excuse','#btn-confirm-preview',
    '#btn-export-json','#btn-export-csv','#input-import-json',
    '#btn-select-visible','#btn-unselect-all','#chk-grading-release',
    '#nav-exam-schedule','#nav-exam-grading-release','#btn-schedule-save','#btn-schedule-add-exam','#btn-schedule-add-stage',
    '[data-update-stage]','[data-remove-exam]'
  ].join(','));
  if (blocked) {
    event.preventDefault();
    event.stopImmediatePropagation();
    showToast('حسابك مخصص للاطلاع والطباعة فقط.', 'warning');
  }
}, true);

document.getElementById('exam-boot-retry')?.addEventListener('click', () => location.reload());
window.addEventListener('focus', revalidateExamAccess);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') revalidateExamAccess();
});
// Recheck a still-open exam page every five minutes. Focus and visibility
// events above continue to trigger an immediate bounded revalidation.
window.setInterval(() => {
  if (document.visibilityState === 'visible') revalidateExamAccess();
}, 300000);
document.getElementById('btn-exam-download-local-recovery')?.addEventListener('click', exportExamLocalRecovery);
document.getElementById('btn-exam-refresh')?.addEventListener('click', () => {
  if (examCloudPendingPayload && examCloudLastError && !examCloudConflict) {
    examCloudLastError = null;
    flushExamCloudSave();
    return;
  }
  if (examCloudPendingPayload || examCloudSaving) {
    showToast('هناك تغييرات قيد الحفظ. انتظر تأكيد الحفظ قبل التحديث.', 'warning');
    return;
  }
  location.reload();
});
window.addEventListener('online', () => {
  if (examCloudPendingPayload && !examCloudConflict) {
    examCloudLastError = null;
    flushExamCloudSave();
  }
});
window.addEventListener('pagehide', () => {
  if (examCloudPendingPayload && !examCloudConflict) flushExamCloudSave();
});

// Teacher, committee and constraint rules are loaded from exam-command-rules.js.
// =========================================================================
