const log = document.getElementById('event-log');

function appendLog(type, detail) {
  if (!log) return;
  const item = document.createElement('li');
  const time = new Date().toLocaleTimeString();
  const form = detail?.formId ? ` [${detail.formId}]` : '';
  const code = detail?.code ? ` ${detail.code}` : '';
  item.textContent = `${time} — ${type}${form}${code}`;
  if (detail) item.title = JSON.stringify(detail, null, 2);
  log.prepend(item);
  while (log.children.length > 30) {
    log.removeChild(log.lastChild);
  }
}

for (const name of ['be:pow:success', 'be:pow:error', 'be:pow:submitted']) {
  document.addEventListener(name, (event) => {
    appendLog(name, event.detail);
  });
}

// Component states gallery. The markup below mirrors the exact DOM produced by
// createView() in src/client/view.js: same elements, classes, attributes and
// order. Keep both in sync when the component markup changes.
const DEFAULT_LABEL = 'Tick the box to validate this form';

function snapshotMarkup(uid) {
  return `
    <span class="bp-root" data-state="idle" data-busy="false" tabindex="-1">
      <input class="bp-input" id="${uid}-input" type="checkbox">
      <label class="bp-box" for="${uid}-input" aria-hidden="true">
        <svg class="bp-icon bp-icon-check" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12.5l4.5 4.5L19 7.5"></path>
        </svg>
        <svg class="bp-icon bp-icon-lock" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="5" y="10" width="14" height="10" rx="2"></rect>
          <path d="M8 10V7a4 4 0 0 1 8 0v3"></path>
        </svg>
        <svg class="bp-icon bp-icon-clock" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8"></circle>
          <path d="M12 8v4l3 2"></path>
        </svg>
        <svg class="bp-gauge" viewBox="0 0 40 40" aria-hidden="true">
          <rect class="bp-gauge-track" x="1.5" y="1.5" width="37" height="37" rx="2.5" pathLength="1" vector-effect="non-scaling-stroke"></rect>
          <rect class="bp-gauge-value" x="1.5" y="1.5" width="37" height="37" rx="2.5" pathLength="1" vector-effect="non-scaling-stroke" stroke-dasharray="1" stroke-dashoffset="0"></rect>
        </svg>
      </label>
      <span class="bp-details">
        <span class="bp-line">
          <label class="bp-toggle" for="${uid}-input">
            <span class="bp-status" id="${uid}-status" tabindex="-1"></span>
          </label>
          <button class="bp-refresh" type="button" aria-label="Refresh captcha" hidden>Refresh</button>
        </span>
        <span class="bp-progress" aria-hidden="true"></span>
      </span>
      <span class="bp-sr-only" id="${uid}-help">Runs a local proof-of-work challenge.</span>
      <span class="bp-sr-only bp-live" role="status" aria-live="polite" aria-atomic="true"></span>
      <span class="bp-sr-only bp-alert" role="alert" aria-live="assertive" aria-atomic="true"></span>
    </span>`;
}

const SNAPSHOTS = [
  {
    key: 'idle',
    caption: 'Idle',
    state: 'idle',
    status: DEFAULT_LABEL,
    prompt: true,
    gauge: 0.35,
  },
  {
    key: 'checking',
    caption: 'Checking',
    state: 'checking',
    busy: true,
    checked: true,
    status: 'Solving proof of work…',
    progress: '12,345 hashes',
    gauge: 0.35,
  },
  {
    key: 'success',
    caption: 'Verified',
    state: 'success',
    checked: true,
    status: 'Verified',
  },
  {
    key: 'error',
    caption: 'Error',
    state: 'error',
    status: 'Invalid proof of work. (2 attempts left)',
    invalid: true,
    alert: 'Invalid proof of work. (2 attempts left)',
    gauge: 0.35,
  },
  {
    key: 'locked',
    caption: 'Locked',
    state: 'locked',
    reason: 'attempts',
    disabled: true,
    status: 'Too many attempts. Try again in 15 minutes.',
    invalid: true,
    alert: 'Too many attempts. Try again in 15 minutes.',
  },
  {
    key: 'expired',
    caption: 'Expired',
    state: 'locked',
    reason: 'expired',
    disabled: true,
    status: 'Session expired. Click',
    invalid: true,
    refresh: true,
    alert: 'Session expired. Click Refresh.',
  },
  {
    key: 'invalid',
    caption: 'Invalid',
    state: 'invalid',
    disabled: true,
    status: 'The component must be placed inside a form.',
    invalid: true,
    alert: 'The component must be placed inside a form.',
  },
];

function renderSnapshots() {
  const container = document.getElementById('demo-states');
  if (!container) return;

  for (const snapshot of SNAPSHOTS) {
    const uid = `snap-${snapshot.key}`;
    const item = document.createElement('div');
    item.className = 'demo-state';
    item.dataset.demoState = snapshot.key;

    const caption = document.createElement('p');
    caption.className = 'demo-state-name';
    caption.textContent = snapshot.caption;

    const holder = document.createElement('div');
    holder.innerHTML = snapshotMarkup(uid);
    const root = holder.firstElementChild;
    const input = root.querySelector('.bp-input');
    const status = root.querySelector('.bp-status');
    const progress = root.querySelector('.bp-progress');
    const live = root.querySelector('.bp-live');
    const alert = root.querySelector('.bp-alert');
    const refresh = root.querySelector('.bp-refresh');
    const gauge = root.querySelector('.bp-gauge-value');

    root.dataset.state = snapshot.state;
    root.dataset.busy = snapshot.busy ? 'true' : 'false';
    if (snapshot.reason) root.dataset.reason = snapshot.reason;

    input.setAttribute('aria-describedby', `${uid}-help`);
    input.setAttribute('aria-label', DEFAULT_LABEL);
    input.checked = Boolean(snapshot.checked);
    input.disabled = Boolean(snapshot.disabled);
    if (snapshot.busy) input.setAttribute('aria-busy', 'true');
    if (snapshot.invalid) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-errormessage', `${uid}-status`);
    }

    status.textContent = snapshot.status;
    status.dataset.prompt = snapshot.prompt ? 'true' : 'false';
    progress.textContent = snapshot.progress || '';
    live.textContent = (snapshot.alert || snapshot.prompt) ? '' : snapshot.status;
    alert.textContent = snapshot.alert || '';
    refresh.hidden = !snapshot.refresh;
    gauge.setAttribute('stroke-dashoffset', String(snapshot.gauge || 0));

    item.append(caption, root);
    container.append(item);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  renderSnapshots();

  const params = new URLSearchParams(window.location.search);
  const banner = document.getElementById('demo-banner');
  if (banner && params.get('ok') === '1') {
    banner.hidden = false;
    banner.textContent = 'Mode A: form validated, token consumed and stored in the database.';
    window.history.replaceState(null, '', '/demo');
  }

  document.querySelectorAll('[data-validate]').forEach((button) => {
    button.addEventListener('click', async () => {
      const form = document.getElementById(button.dataset.validate);
      const pow = form?.querySelector('be-pow');
      if (!pow) {
        appendLog('be:pow:validate', { code: 'NO_COMPONENT' });
        return;
      }
      const result = await pow.validate();
      appendLog('be:pow:validate', {
        code: result.ok ? 'VALID' : result.code,
        formId: pow.formId,
      });
    });
  });
});
