/* ── Service worker registration ─────────────────────────────────────── */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

/* ── DOM refs ────────────────────────────────────────────────────────── */
const $ = id => document.getElementById(id);

const el = {
  setupBanner:    $('setup-banner'),
  errorBanner:    $('error-banner'),
  errorText:      $('error-text'),
  dashboard:      $('dashboard'),
  loading:        $('loading'),
  lastUpdated:    $('last-updated'),
  refreshBtn:     $('refresh-btn'),
  settingsBtn:    $('settings-btn'),
  settingsModal:  $('settings-modal'),
  modalClose:     $('modal-close'),
  cancelBtn:      $('cancel-btn'),
  saveBtn:        $('save-btn'),
  sessionKeyInput:$('session-key'),
  endpointInput:  $('endpoint-url'),
  orgIdInput:     $('org-id'),

  planBadge:      $('plan-badge'),
  planNote:       $('plan-note'),

  sessionArc:     $('session-arc'),
  sessionPct:     $('session-pct'),
  sessionReset:   $('session-reset'),

  weeklyAllBar:   $('weekly-all-bar'),
  weeklyAllPct:   $('weekly-all-pct'),
  weeklyAllReset: $('weekly-all-reset'),
  weeklyAllNote:  $('weekly-all-note'),

  weeklySonnetBar:  $('weekly-sonnet-bar'),
  weeklySonnetPct:  $('weekly-sonnet-pct'),
  weeklySonnetNote: $('weekly-sonnet-note'),

  weeklyDesignBar:  $('weekly-design-bar'),
  weeklyDesignPct:  $('weekly-design-pct'),
  weeklyDesignNote: $('weekly-design-note'),

  routinesUsed:  $('routines-used'),
  routinesTotal: $('routines-total'),
  routinesNote:  $('routines-note'),

  extraSpent: $('extra-spent'),
  extraLimit: $('extra-limit'),
  extraBar:   $('extra-bar'),
  extraPct:   $('extra-pct'),
  extraReset: $('extra-reset'),
  extraNote:  $('extra-note'),

  balanceAmount: $('balance-amount'),
  balanceNote:   $('balance-note'),

  rawJson: $('raw-json'),
};

/* ── State ───────────────────────────────────────────────────────────── */
let refreshTimer = null;
const REFRESH_INTERVAL_MS = 60_000;

/* ── Gauge math ──────────────────────────────────────────────────────── */
// The SVG arc goes from (10,65) to (110,65) radius 55 — total arc length ≈ 173
const ARC_LEN = 173;

function setGauge(arcEl, pct) {
  const clamped = Math.max(0, Math.min(100, pct));
  const filled = (clamped / 100) * ARC_LEN;
  arcEl.setAttribute('stroke-dasharray', `${filled} ${ARC_LEN - filled}`);
  arcEl.classList.toggle('warn', clamped >= 70 && clamped < 90);
  arcEl.classList.toggle('crit', clamped >= 90);
}

function setBar(barEl, pct, labelEl) {
  const clamped = Math.max(0, Math.min(100, pct));
  barEl.style.width = `${clamped}%`;
  if (labelEl) labelEl.textContent = `${Math.round(clamped)}%`;
  barEl.classList.toggle('warn', clamped >= 70 && clamped < 90);
  barEl.classList.toggle('crit', clamped >= 90);
}

/* ── Data rendering ──────────────────────────────────────────────────── */
function fmtPct(val) {
  if (val == null) return '—';
  return `${Math.round(val)}%`;
}

function fmtMoney(val) {
  if (val == null) return '—';
  return `$${Number(val).toFixed(2)}`;
}

function fmtReset(isoOrLabel) {
  if (!isoOrLabel) return '';
  // Try to parse as a date; if not, return as-is
  const d = new Date(isoOrLabel);
  if (isNaN(d)) return isoOrLabel;
  const now = new Date();
  const diffMs = d - now;
  if (diffMs <= 0) return 'resets now';
  const diffMins = Math.round(diffMs / 60000);
  if (diffMins < 60) return `resets in ${diffMins}m`;
  const h = Math.floor(diffMins / 60), m = diffMins % 60;
  if (h < 24) return `resets in ${h}h ${m}m`;
  const days = Math.floor(h / 24);
  const dayName = d.toLocaleDateString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return `resets ${dayName}`;
}

/*
 * Render handles two shapes:
 *   A) The actual claude.ai JSON (unknown exact schema — we do best-effort)
 *   B) A manually constructed demo object (used in offline/fallback mode)
 *
 * Fields we look for (camelCase or snake_case variants both accepted):
 *   planName / plan_name
 *   currentSession: { percentUsed, resetAt, ... }
 *   weeklyLimits / weekly_limits: [ { model, percentUsed, resetAt, note } ]
 *   dailyRoutines / daily_routines: { used, total }
 *   extraUsage / extra_usage: { spent, limit, percentUsed, resetAt }
 *   balance: { amount, autoReload }
 */
function get(obj, ...keys) {
  for (const k of keys) {
    if (obj && obj[k] !== undefined) return obj[k];
  }
  return undefined;
}

function renderData(raw) {
  el.rawJson.textContent = JSON.stringify(raw, null, 2);

  // Plan
  const planName = get(raw, 'planName', 'plan_name', 'plan') || 'Max';
  el.planBadge.textContent = planName;
  const planNote = get(raw, 'planNote', 'plan_note', 'planDescription');
  el.planNote.textContent = planNote || '';

  // Current session
  const session = get(raw, 'currentSession', 'current_session', 'session');
  if (session) {
    const pct = get(session, 'percentUsed', 'percent_used', 'usage_pct') ?? 0;
    setGauge(el.sessionArc, pct);
    el.sessionPct.textContent = fmtPct(pct);
    el.sessionReset.textContent = fmtReset(get(session, 'resetAt', 'reset_at', 'resetsAt'));
  } else {
    el.sessionPct.textContent = '—';
  }

  // Weekly limits array
  const weekly = get(raw, 'weeklyLimits', 'weekly_limits', 'limits') || [];

  function applyWeekly(entries, modelKey, barEl, pctEl, noteEl, resetEl) {
    const entry = entries.find(e => {
      const m = (get(e, 'model', 'modelName', 'model_name') || '').toLowerCase();
      return m.includes(modelKey);
    });
    if (entry) {
      const pct = get(entry, 'percentUsed', 'percent_used', 'usage_pct') ?? 0;
      setBar(barEl, pct, pctEl);
      if (noteEl) noteEl.textContent = get(entry, 'note', 'label') || '';
      if (resetEl) resetEl.textContent = fmtReset(get(entry, 'resetAt', 'reset_at'));
    } else {
      if (pctEl) pctEl.textContent = '—';
      if (noteEl) noteEl.textContent = '';
    }
  }

  // Try to find "all", "sonnet", "design" in the weekly array
  // Also handle flat structure (some APIs return separate fields)
  const weeklyAll    = get(raw, 'weeklyAll', 'weekly_all');
  const weeklySonnet = get(raw, 'weeklySonnet', 'weekly_sonnet');
  const weeklyDesign = get(raw, 'weeklyDesign', 'weekly_design');

  if (weekly.length > 0) {
    applyWeekly(weekly, 'all',    el.weeklyAllBar,    el.weeklyAllPct,    el.weeklyAllNote,    el.weeklyAllReset);
    applyWeekly(weekly, 'sonnet', el.weeklySonnetBar, el.weeklySonnetPct, el.weeklySonnetNote, null);
    applyWeekly(weekly, 'design', el.weeklyDesignBar, el.weeklyDesignPct, el.weeklyDesignNote, null);
  } else if (weeklyAll || weeklySonnet || weeklyDesign) {
    if (weeklyAll) {
      const pct = get(weeklyAll, 'percentUsed', 'percent_used') ?? 0;
      setBar(el.weeklyAllBar, pct, el.weeklyAllPct);
      el.weeklyAllReset.textContent = fmtReset(get(weeklyAll, 'resetAt', 'reset_at'));
      el.weeklyAllNote.textContent = get(weeklyAll, 'note') || '';
    }
    if (weeklySonnet) {
      const pct = get(weeklySonnet, 'percentUsed', 'percent_used') ?? 0;
      setBar(el.weeklySonnetBar, pct, el.weeklySonnetPct);
      el.weeklySonnetNote.textContent = get(weeklySonnet, 'note') || '';
    }
    if (weeklyDesign) {
      const pct = get(weeklyDesign, 'percentUsed', 'percent_used') ?? 0;
      setBar(el.weeklyDesignBar, pct, el.weeklyDesignPct);
      el.weeklyDesignNote.textContent = get(weeklyDesign, 'note') || '';
    }
  }

  // Daily routines
  const routines = get(raw, 'dailyRoutines', 'daily_routines', 'routines');
  if (routines) {
    el.routinesUsed.textContent  = get(routines, 'used', 'count') ?? '0';
    el.routinesTotal.textContent = get(routines, 'total', 'limit') ?? '15';
    el.routinesNote.textContent  = get(routines, 'note') || '';
  }

  // Extra usage / spending
  const extra = get(raw, 'extraUsage', 'extra_usage', 'extra');
  if (extra) {
    const spent = get(extra, 'spent', 'amountSpent', 'amount_spent') ?? 0;
    const limit = get(extra, 'limit', 'spendLimit', 'spend_limit') ?? 50;
    const pct   = limit > 0 ? (spent / limit) * 100 : 0;
    el.extraSpent.textContent = fmtMoney(spent);
    el.extraLimit.textContent = fmtMoney(limit);
    setBar(el.extraBar, pct, el.extraPct);
    el.extraReset.textContent = fmtReset(get(extra, 'resetAt', 'reset_at'));
    el.extraNote.textContent  = get(extra, 'note') || '';
  }

  // Balance
  const balance = get(raw, 'balance', 'account');
  if (balance) {
    const amount = get(balance, 'amount', 'currentBalance', 'current_balance');
    el.balanceAmount.textContent = amount != null ? fmtMoney(amount) : '—';
    const autoReload = get(balance, 'autoReload', 'auto_reload');
    el.balanceNote.textContent = autoReload != null
      ? `Auto-reload ${autoReload ? 'on' : 'off'}`
      : '';
  }
}

/* ── Fetch & display ─────────────────────────────────────────────────── */
async function fetchUsage(showLoading = false) {
  if (showLoading) {
    el.loading.classList.remove('hidden');
    el.dashboard.classList.add('hidden');
  }
  el.refreshBtn.classList.add('spinning');
  el.errorBanner.classList.add('hidden');

  try {
    const res = await fetch('/api/usage');
    const json = await res.json();

    if (!res.ok || json.error) {
      const msg = json.error || `HTTP ${res.status}`;
      showError(msg);
      if (json.error && json.error.includes('session key')) {
        el.setupBanner.classList.remove('hidden');
      }
      return;
    }

    el.setupBanner.classList.add('hidden');
    el.dashboard.classList.remove('hidden');
    el.loading.classList.add('hidden');

    renderData(json.data || json);
    el.lastUpdated.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    showError(`Network error: ${err.message}`);
  } finally {
    el.refreshBtn.classList.remove('spinning');
  }
}

function showError(msg) {
  el.errorText.textContent = msg;
  el.errorBanner.classList.remove('hidden');
  el.loading.classList.add('hidden');
}

function startAutoRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => fetchUsage(), REFRESH_INTERVAL_MS);
}

/* ── Settings modal ──────────────────────────────────────────────────── */
async function openSettings() {
  const res = await fetch('/api/config').then(r => r.json()).catch(() => ({}));
  el.sessionKeyInput.value = '';
  el.sessionKeyInput.placeholder = res.hasSessionKey ? '(saved — paste to update)' : 'sk-ant-sid01-…';
  el.endpointInput.value = res.endpoint || '';
  el.orgIdInput.value    = res.orgId    || '';
  el.settingsModal.classList.remove('hidden');
  el.sessionKeyInput.focus();
}

function closeSettings() {
  el.settingsModal.classList.add('hidden');
}

async function saveSettings() {
  const body = {};
  if (el.sessionKeyInput.value.trim()) body.sessionKey = el.sessionKeyInput.value.trim();
  body.endpoint = el.endpointInput.value.trim();
  body.orgId    = el.orgIdInput.value.trim();

  await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  closeSettings();
  fetchUsage(true);
}

/* ── Event wiring ────────────────────────────────────────────────────── */
el.settingsBtn.addEventListener('click', openSettings);
el.refreshBtn.addEventListener('click', () => fetchUsage());
el.modalClose.addEventListener('click', closeSettings);
el.cancelBtn.addEventListener('click', closeSettings);
el.saveBtn.addEventListener('click', saveSettings);

el.settingsModal.querySelector('.modal-backdrop')
  .addEventListener('click', closeSettings);

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeSettings();
});

el.sessionKeyInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') saveSettings();
});

/* ── Visibility-based refresh ────────────────────────────────────────── */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') fetchUsage();
});

/* ── Init ────────────────────────────────────────────────────────────── */
async function init() {
  const cfg = await fetch('/api/config').then(r => r.json()).catch(() => ({}));
  if (!cfg.hasSessionKey) {
    el.setupBanner.classList.remove('hidden');
    el.loading.classList.add('hidden');
  } else {
    fetchUsage(true);
  }
  startAutoRefresh();
}

init();
