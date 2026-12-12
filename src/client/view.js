let viewCounter = 0;

export function createView(host, { label, strings }) {
  const uid = `bepow-${++viewCounter}`;
  const inputId = `${uid}-input`;
  const statusId = `${uid}-status`;
  const helpId = `${uid}-help`;

  const root = document.createElement('span');
  root.className = 'bp-root';
  root.dataset.state = 'idle';
  root.dataset.busy = 'false';
  root.tabIndex = -1;
  root.innerHTML = `
    <input class="bp-input" id="${inputId}" type="checkbox">
    <label class="bp-box" for="${inputId}" aria-hidden="true">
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
        <label class="bp-toggle" for="${inputId}">
          <span class="bp-status" id="${statusId}" tabindex="-1"></span>
        </label>
        <button class="bp-refresh" type="button" aria-label="Refresh captcha" hidden>Refresh</button>
      </span>
      <span class="bp-progress" aria-hidden="true"></span>
    </span>
    <span class="bp-sr-only" id="${helpId}">Runs a local proof-of-work challenge.</span>
    <span class="bp-sr-only bp-live" role="status" aria-live="polite" aria-atomic="true"></span>
    <span class="bp-sr-only bp-alert" role="alert" aria-live="assertive" aria-atomic="true"></span>
  `;
  host.appendChild(root);

  const checkbox = root.querySelector('.bp-input');
  const status = root.querySelector('.bp-status');
  const progress = root.querySelector('.bp-progress');
  const live = root.querySelector('.bp-live');
  const alert = root.querySelector('.bp-alert');
  const help = root.querySelector(`#${helpId}`);
  const gaugeValue = root.querySelector('.bp-gauge-value');
  const refresh = root.querySelector('.bp-refresh');

  checkbox.setAttribute('aria-describedby', helpId);
  checkbox.setAttribute('aria-label', label);
  status.textContent = label;
  status.dataset.prompt = 'true';
  help.textContent = strings.help;
  refresh.textContent = strings.refresh;
  refresh.setAttribute('aria-label', strings.refreshAria);

  let defaultLabel = label;

  const api = {
    root,
    checkbox,
    onChange: null,
    onRefresh: null,

    destroy() {
      root.remove();
    },

    setLabel(text) {
      defaultLabel = text;
      checkbox.setAttribute('aria-label', text);
      if (status.dataset.prompt === 'true') status.textContent = text;
    },

    setStrings(next) {
      help.textContent = next.help;
      refresh.textContent = next.refresh;
      refresh.setAttribute('aria-label', next.refreshAria);
    },

    setLockReason(reason) {
      if (reason) root.dataset.reason = reason;
      else delete root.dataset.reason;
    },

    setState(state) {
      root.dataset.state = state;
      if (state === 'checking') checkbox.setAttribute('aria-busy', 'true');
      else checkbox.removeAttribute('aria-busy');
    },

    setStatus(text, visibleText = text) {
      const message = text || '';
      const visible = message ? (visibleText || message) : '';
      status.textContent = visible || defaultLabel;
      status.dataset.prompt = message ? 'false' : 'true';
      progress.textContent = '';
      checkbox.removeAttribute('aria-invalid');
      checkbox.removeAttribute('aria-errormessage');
      alert.textContent = '';
      live.textContent = message;
    },

    setError(text, visibleText = text) {
      const message = text || '';
      const visible = message ? (visibleText || message) : '';
      status.textContent = visible;
      status.dataset.prompt = 'false';
      progress.textContent = '';
      checkbox.setAttribute('aria-invalid', 'true');
      checkbox.setAttribute('aria-errormessage', statusId);
      live.textContent = '';
      alert.textContent = message;
    },

    setProgress(text) {
      progress.textContent = text || '';
    },

    announce(message) {
      live.textContent = message || '';
    },

    setChecked(checked) {
      checkbox.checked = Boolean(checked);
    },

    setDisabled(disabled) {
      checkbox.disabled = Boolean(disabled);
    },

    setBusy(busy) {
      root.dataset.busy = busy ? 'true' : 'false';
    },

    setRemaining(remainingMs, totalMs) {
      const total = Math.max(1, Number(totalMs) || 1);
      const remaining = Math.max(0, Math.min(total, Number(remainingMs) || 0));
      gaugeValue.setAttribute('stroke-dashoffset', String(1 - remaining / total));
    },

    showFullBorder() {
      gaugeValue.setAttribute('stroke-dashoffset', '0');
    },

    showRefresh(visible) {
      refresh.hidden = !visible;
    },

    setRefreshEnabled(enabled) {
      refresh.disabled = !enabled;
    },

    setSubmitting(submitting) {
      root.dataset.submitting = submitting ? 'true' : 'false';
    },

    focusCheckbox() {
      checkbox.focus();
    },

    focusRoot() {
      root.focus();
    },

    focusStatus() {
      status.focus();
    },

    focusRefresh() {
      if (!refresh.hidden && !refresh.disabled) refresh.focus();
      else status.focus();
    },

    hasFocus() {
      return root.contains(document.activeElement);
    },
  };

  checkbox.addEventListener('change', (event) => {
    if (api.onChange) api.onChange(checkbox.checked, event);
  });
  refresh.addEventListener('click', () => {
    if (api.onRefresh) api.onRefresh();
  });

  return api;
}
