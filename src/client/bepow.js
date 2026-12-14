import { ERROR_CODES, EVENTS, TICKET_FIELD_RE } from '../shared/protocol.js';
import {
  ApiError,
  fetchSeed,
  requestChallenge,
  submitSolution,
} from './api.js';
import {
  DEFAULT_API,
  DEFAULT_CSS,
  DEFAULT_WORKER,
  SOLVE_TIMEOUT_MS,
  STATE,
} from './constants.js';
import { SignalCollector } from './signals.js';
import { createTranslator, hasCatalog, loadTranslator, resolveLocale } from './i18n.js';
import { createSolver, SolverError } from './solver.js';
import { findForm, validateName } from './validation.js';
import { createView } from './view.js';

const TAG = 'be-pow';
const BOOT = globalThis.__BEPOW_BOOT__ || null;

class BePowElement extends HTMLElement {
  static get observedAttributes() {
    return ['name', 'label', 'lang'];
  }

  #view = null;
  #i18n = null;
  #statusKey = null;
  #statusParams = {};
  #statusVisibleKey = null;
  #errorKey = null;
  #errorParams = {};
  #errorVisibleKey = null;
  #errorRaw = '';
  #errorInvalid = false;
  #progressKey = null;
  #progressParams = {};
  #signals = new SignalCollector();
  #localeRun = 0;
  #solver = null;
  #form = null;
  #abort = null;
  #runId = 0;
  #timerId = null;
  #boot = null;
  #offset = 0;
  #sid = null;
  #seedToken = null;
  #seedExp = null;
  #sessionExp = null;
  #sessionTotal = 0;
  #tokenExp = null;
  #tokenTotal = 0;
  #lockUntil = null;
  #lockTotal = 0;
  #lockMinutes = null;
  #lockSeconds = null;
  #lockedReason = null;
  #needsSession = false;
  #ticket = null;
  #ticketField = null;
  #state = STATE.IDLE;
  #initialized = false;
  #initRun = 0;
  #ready = false;
  #name = '';
  #attemptsLeft = null;
  #milestoneKey = '';
  #milestones = new Set();

  connectedCallback() {
    if (this.#initialized) return;
    this.#initialized = true;
    this.#boot = globalThis.__BEPOW_BOOT__ || BOOT;
    this.#name = (this.getAttribute('name') || '').trim();

    this.#i18n = createTranslator(resolveLocale(this));
    this.#form = findForm(this);
    this.#bindForm();

    this.#signals.start();
    void this.#initialize(++this.#initRun);
  }

  #initialize = async (run) => {
    const translator = await loadTranslator(resolveLocale(this));
    if (!this.#initialized || run !== this.#initRun) return;
    this.#i18n = translator;
    await this.#ensureStyles();
    if (!this.#initialized || run !== this.#initRun) return;
    this.#mount();
  };

  #ensureStyles() {
    if (!document.head) return Promise.resolve();
    const existing = document.querySelector('link[data-bepow-css]');
    if (existing) return waitForStylesheet(existing);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = this.#boot?.assets?.css || DEFAULT_CSS;
    link.setAttribute('data-bepow-css', '');
    const ready = waitForStylesheet(link);
    document.head.appendChild(link);
    return ready;
  }

  #mount() {
    if (this.#view) return;
    this.#i18n = this.#i18n || createTranslator(resolveLocale(this));
    this.#view = createView(this, {
      label: this.getAttribute('label') || this.#t('ui.prompt'),
      context: this.#name || TAG,
      strings: this.#viewStrings(),
    });
    this.#view.root.lang = this.#i18n.locale;
    this.#view.onChange = this.#onChange;
    this.#view.onRefresh = this.#refresh;
    this.#ready = true;
    this.#validate();
    void this.#ensureLocale();
  }

  disconnectedCallback() {
    this.#cancel();
    if (this.#timerId) {
      clearInterval(this.#timerId);
      this.#timerId = null;
    }
    this.#signals.stop();
    if (this.#form) {
      this.#form.removeEventListener('submit', this.#onSubmit);
      this.#form.removeEventListener('reset', this.#onFormReset);
    }
    this.#removeTicket();
    this.#ticket = null;
    this.#seedToken = null;
    this.#seedExp = null;
    this.#view?.destroy();
    this.#view = null;
    this.#form = null;
    this.#initialized = false;
    this.#ready = false;
    this.#initRun += 1;
  }

  attributeChangedCallback(name) {
    if (!this.#initialized) return;
    if (name === 'label') {
      this.#view?.setLabel(this.getAttribute('label') || this.#t('ui.prompt'));
      return;
    }
    if (name === 'lang') {
      void this.#ensureLocale();
      return;
    }
    if (name === 'name') {
      if (!this.#ready) return;
      if (this.#state === STATE.LOCKED || this.#state === STATE.INVALID) return;
      this.reset();
      this.#validate();
    }
  }

  get state() {
    return this.#state;
  }

  get ticket() {
    return this.#ticket;
  }

  get expiresAt() {
    return this.#tokenExp;
  }

  get formId() {
    return this.#name;
  }

  reset() {
    if (this.#state === STATE.INVALID || this.#state === STATE.LOCKED) {
      this.#removeTicket();
      this.#ticket = null;
      return;
    }

    const wasSuccess = this.#state === STATE.SUCCESS;
    this.#cancel();
    this.#removeTicket();
    this.#ticket = null;
    this.#tokenExp = null;
    this.#tokenTotal = 0;
    this.#attemptsLeft = null;
    this.#lockedReason = null;
    this.#lockUntil = null;
    this.#lockTotal = 0;

    this.#view?.setChecked(false);
    this.#setStatus(null);
    this.#view?.showRefresh(false);
    this.#view?.setRefreshEnabled(false);
    this.#setState(STATE.IDLE);

    if (wasSuccess) {
      this.#sid = null;
      this.#needsSession = true;
      this.#restoreSeed();
      this.#startTimer();
    } else {
      this.#needsSession = false;
      this.#startTimer();
    }
  }

  #now() {
    return Date.now() + this.#offset;
  }

  #apiBase() {
    return this.#boot?.assets?.api || DEFAULT_API;
  }

  #workerUrl() {
    const url = this.#boot?.assets?.worker || DEFAULT_WORKER;
    try {
      return new URL(url, document.baseURI).toString();
    } catch {
      return url;
    }
  }

  #emit(name, detail) {
    this.dispatchEvent(new CustomEvent(name, {
      bubbles: true,
      composed: true,
      detail,
    }));
  }

  #emitError(code, message, error) {
    const retryAfter = this.#lockUntil
      ? Math.max(1, Math.ceil((this.#lockUntil - this.#now()) / 1000))
      : (error instanceof ApiError ? error.retryAfter : null);
    this.#emit(EVENTS.ERROR, {
      code: code || ERROR_CODES.NETWORK,
      message: message || 'Error.',
      formId: this.#name || null,
      attemptsLeft: error instanceof ApiError ? error.attemptsLeft : null,
      retryAfter,
      lockedUntil: this.#lockUntil,
    });
  }

  #validate() {
    const name = (this.getAttribute('name') || '').trim();
    if (!validateName(name)) {
      this.#failConfig(
        ERROR_CODES.INVALID_NAME,
        'error.invalidName',
      );
      return;
    }
    this.#name = name;
    this.#view?.setContext(this.#name || TAG);

    const form = findForm(this);
    if (!form) {
      this.#failConfig(
        ERROR_CODES.FORM_MISSING,
        'error.formMissing',
      );
      return;
    }
    this.#form = form;

    if (!this.#boot || !Number.isFinite(Number(this.#boot.now))) {
      this.#failConfig(
        ERROR_CODES.BOOT_MISSING,
        'error.bootMissing',
      );
      return;
    }

    if (
      !this.#seedToken
      && !this.#applySeed(this.#boot.seed, this.#boot.now, this.#boot.lockedUntil)
    ) {
      this.#failConfig(
        ERROR_CODES.BOOT_MISSING,
        'error.bootMissing',
      );
      return;
    }
    this.#restoreSeed();

    this.#sid = null;
    this.#ticket = null;
    this.#tokenExp = null;
    this.#tokenTotal = 0;
    this.#attemptsLeft = null;
    this.#needsSession = true;
    this.#lockedReason = null;
    this.#lockMinutes = null;
    this.#lockSeconds = null;

    this.#bindForm();

    if (this.#lockUntil && this.#lockUntil > this.#now()) {
      this.#enterLocked('attempts', this.#lockUntil, {
        code: ERROR_CODES.LOCKED,
      }, false);
      return;
    }

    this.#setState(STATE.IDLE);
    this.#view?.setChecked(false);
    this.#setStatus(null);
    this.#view?.showRefresh(false);
    this.#view?.setDisabled(false);
    this.#startTimer();
  }

  #failConfig(code, key) {
    this.#cancel();
    if (this.#timerId) {
      clearInterval(this.#timerId);
      this.#timerId = null;
    }
    this.#setState(STATE.INVALID);
    this.#view?.setChecked(false);
    this.#setError(key);
    this.#view?.showFullBorder();
    this.#view?.showRefresh(false);
    this.#seedToken = null;
    this.#seedExp = null;
    this.#lockMinutes = null;
    this.#lockSeconds = null;
    this.#view?.setRemainingText('');
    this.#emitError(code, this.#errorText(), null);
  }

  #setState(state) {
    this.#state = state;
    if (!this.#view) return;
    this.#view.setState(state);
    this.#view.setBusy(state === STATE.CHECKING);
    this.#view.setDisabled(state === STATE.INVALID || state === STATE.LOCKED);
    if (state !== STATE.LOCKED) this.#view.setLockReason(null);
  }

  #viewStrings() {
    return {
      help: this.#t('ui.help'),
      refresh: this.#t('ui.refresh'),
      refreshAria: this.#t('ui.refreshAria'),
    };
  }

  #ensureLocale = async () => {
    if (!this.#i18n || !this.#view) return;
    const run = ++this.#localeRun;
    const target = resolveLocale(this);
    if (this.#i18n.locale === target && hasCatalog(target)) return;
    const translator = await loadTranslator(target);
    if (run !== this.#localeRun || !this.#view) return;
    if (this.#i18n.locale === translator.locale && hasCatalog(translator.locale)) return;
    this.#i18n = translator;
    if (this.#view) this.#view.root.lang = translator.locale;
    this.#view.setStrings(this.#viewStrings());
    this.#view.setLabel(this.getAttribute('label') || this.#t('ui.prompt'));
    this.#repaint();
  };

  #t(key, params = {}) {
    const values = { ...params };
    if (typeof values.hashes === 'number') values.count = this.#i18n.compact(values.hashes);
    if (typeof values.minutes === 'number') values.when = this.#i18n.duration(values.minutes);
    return this.#i18n.t(key, values);
  }

  #errorText() {
    let message = this.#errorKey ? this.#t(this.#errorKey, this.#errorParams) : this.#errorRaw;
    if (this.#errorParams.attempts != null) {
      message = this.#t('error.withAttempts', { message, count: this.#errorParams.attempts });
    }
    return message;
  }

  #repaint() {
    if (!this.#view) return;
    if (this.#errorKey || this.#errorRaw) {
      const message = this.#errorText();
      const visible = this.#errorVisibleKey
        ? this.#t(this.#errorVisibleKey, this.#errorParams)
        : message;
      this.#view.setError(message, visible, { invalid: this.#errorInvalid });
      return;
    }
    if (this.#statusKey) {
      const text = this.#t(this.#statusKey, this.#statusParams);
      const visible = this.#statusVisibleKey
        ? this.#t(this.#statusVisibleKey, this.#statusParams)
        : undefined;
      this.#view.setStatus(text, visible);
    } else {
      this.#view.setStatus('');
    }
    if (this.#progressKey) {
      this.#view.setProgress(this.#t(this.#progressKey, this.#progressParams));
    }
  }

  #setStatus(key, params = {}, visibleKey = null) {
    this.#statusKey = key || null;
    this.#statusParams = params;
    this.#statusVisibleKey = visibleKey;
    this.#errorKey = null;
    this.#errorParams = {};
    this.#errorVisibleKey = null;
    this.#errorRaw = '';
    this.#errorInvalid = false;
    this.#progressKey = null;
    this.#progressParams = {};
    this.#repaint();
  }

  #setError(key, params = {}, visibleKey = null, raw = '', invalid = false) {
    this.#errorKey = key || null;
    this.#errorParams = params;
    this.#errorVisibleKey = visibleKey;
    this.#errorRaw = raw || '';
    this.#errorInvalid = Boolean(invalid);
    this.#statusKey = null;
    this.#statusParams = {};
    this.#statusVisibleKey = null;
    this.#progressKey = null;
    this.#progressParams = {};
    this.#repaint();
  }

  #setProgress(key, params = {}) {
    this.#progressKey = key;
    this.#progressParams = params;
    this.#repaint();
  }

  #apiErrorKey(error) {
    const keys = {
      NETWORK: 'error.network',
      SOLVE_INVALID: 'error.solveInvalid',
      CHALLENGE_EXPIRED: 'error.challengeStale',
      CHALLENGE_CONSUMED: 'error.challengeStale',
      SESSION_SOLVED: 'error.sessionConflict',
      SESSION_CLAIMED: 'error.sessionConflict',
      SESSION_UNBOUND: 'error.sessionConflict',
    };
    return keys[error.code] || null;
  }

  #bindForm() {
    if (!this.#form) return;
    this.#form.removeEventListener('submit', this.#onSubmit);
    this.#form.removeEventListener('reset', this.#onFormReset);
    this.#form.addEventListener('reset', this.#onFormReset);
    this.#form.addEventListener('submit', this.#onSubmit);
  }

  #onChange = (checked, event) => {
    if (!event.isTrusted) return;
    if (this.#state === STATE.INVALID || this.#state === STATE.LOCKED) return;

    if (this.#state === STATE.ERROR) {
      if (checked) void this.#run();
      return;
    }

    if (checked && this.#state === STATE.IDLE) {
      void this.#run();
      return;
    }

    if (!checked && this.#state === STATE.CHECKING) {
      // The proof of work runs to completion: the box cannot be unticked
      // while checking.
      this.#view?.setChecked(true);
      return;
    }

    if (!checked && this.#state === STATE.SUCCESS) {
      // A verified challenge is final: the box cannot be unticked and the
      // ticket must stay attached to the form. Only reset() or a reload
      // clears it.
      this.#view?.setChecked(true);
      return;
    }
  };

  #onFormReset = (event) => {
    if (this.#state === STATE.SUCCESS || this.#state === STATE.CHECKING) {
      // A verified challenge is final and the proof of work cannot be
      // interrupted: both cases keep the form and the ticket untouched.
      event.preventDefault();
      return;
    }
    this.reset();
  };

  #onSubmit = (event) => {
    if (!this.#ready) {
      // The component is still waiting for its dictionary and stylesheet:
      // block the submission silently instead of sending it without a token.
      event.preventDefault();
      return;
    }
    if (this.#state === STATE.CHECKING) {
      // The proof of work owns the interaction: a submit during the run is
      // ignored.
      event.preventDefault();
    }
  };

  #run = async () => {
    if (this.#state !== STATE.IDLE && this.#state !== STATE.ERROR) return;

    const runId = ++this.#runId;
    this.#setState(STATE.CHECKING);
    this.#view?.setChecked(true);
    this.#view?.showRefresh(false);
    this.#setStatus('status.preparing');

    const abort = new AbortController();
    this.#abort = abort;

    try {
      this.#setStatus('status.requesting');
      const challenge = await requestChallenge(
        this.#apiBase(),
        this.#sid,
        this.#seedToken,
        this.#name,
        this.#signals.snapshot(),
        { signal: abort.signal },
      );
      if (runId !== this.#runId) return;

      if (challenge.session) this.#applySession(challenge.session);

      this.#attemptsLeft = typeof challenge.attempts_left === 'number'
        ? challenge.attempts_left
        : null;
      this.#setStatus('status.solving');

      this.#solver = createSolver(this.#workerUrl());
      const startedAt = performance.now();
      const solution = await this.#solver.solve(challenge.challenge, challenge.difficulty, {
        signal: abort.signal,
        timeoutMs: SOLVE_TIMEOUT_MS,
        onProgress: (progress) => {
          if (runId !== this.#runId) return;
          this.#setProgress('progress.hashes', { hashes: progress.hashes });
        },
      });
      if (runId !== this.#runId) return;

      this.#setStatus('status.validating');
      const duration = Math.round(performance.now() - startedAt);
      const response = await submitSolution(
        this.#apiBase(),
        this.#sid,
        challenge.challenge_id,
        solution.nonce,
        duration,
        { signal: abort.signal },
      );
      if (runId !== this.#runId) return;

      this.#attemptsLeft = null;
      this.#ticket = response.field.value;
      this.#tokenExp = Number(response.expires_at);
      this.#tokenTotal = Math.max(1, this.#tokenExp - this.#now());
      this.#injectTicket(response.field.name, response.field.value);
      this.#needsSession = false;

      this.#setState(STATE.SUCCESS);
      this.#view?.setChecked(true);
      this.#view?.setDisabled(false);
      this.#setStatus('status.verified');
      this.#startTimer();

      this.#emit(EVENTS.SUCCESS, {
        formId: this.#name,
        challengeId: challenge.challenge_id,
        fieldName: response.field.name,
        ticket: response.field.value,
        expiresAt: this.#tokenExp,
        durationMs: duration,
      });
    } catch (error) {
      if (runId !== this.#runId) return;
      if (isAbort(error)) return;
      this.#handleError(error);
    } finally {
      if (this.#abort === abort) this.#abort = null;
      if (this.#solver) {
        this.#solver.dispose();
        this.#solver = null;
      }
    }
  };

  #handleError(error) {
    const hadFocus = this.#view?.hasFocus() ?? false;

    if (error instanceof ApiError) {
      if (error.status === 423 || error.code === ERROR_CODES.LOCKED) {
        const until = error.lockedUntil
          || (error.retryAfter ? this.#now() + error.retryAfter * 1000 : this.#now() + 15 * 60 * 1000);
        this.#enterLocked('attempts', until, { code: ERROR_CODES.LOCKED });
        return;
      }

      if ([
        'SESSION_EXPIRED',
        'SESSION_CLOSED',
        'TOKEN_EXPIRED',
        'SEED_EXPIRED',
        'SEED_INVALID',
      ].includes(error.code)) {
        this.#enterLocked('expired', null, {
          code: error.code === 'TOKEN_EXPIRED'
            ? ERROR_CODES.TOKEN_EXPIRED
            : ERROR_CODES.SESSION_EXPIRED,
        });
        return;
      }

      if (
        error.code === 'SESSION_SOLVED'
        || error.code === 'SESSION_CLAIMED'
        || error.code === 'SESSION_UNBOUND'
      ) {
        this.#sid = null;
        this.#sessionExp = null;
        this.#sessionTotal = 0;
        this.#needsSession = true;
      }

      const key = this.#apiErrorKey(error);
      const attempts = typeof error.attemptsLeft === 'number' ? error.attemptsLeft : null;
      this.#setState(STATE.ERROR);
      this.#view?.setChecked(false);
      this.#setError(key, { attempts }, null, error.message || '');
      this.#view?.showRefresh(false);
      if (hadFocus) this.#view?.focusCheckbox();
      this.#startTimer();
      this.#emitError(error.code, this.#errorText(), error);
      return;
    }

    if (error instanceof SolverError) {
      const code = error.code === 'SOLVE_TIMEOUT'
        ? ERROR_CODES.SOLVE_TIMEOUT
        : ERROR_CODES.WORKER_ERROR;
      const key = error.code === 'SOLVE_TIMEOUT' ? 'error.timeout' : 'error.worker';
      this.#setState(STATE.ERROR);
      this.#view?.setChecked(false);
      this.#setError(key);
      this.#view?.showRefresh(false);
      if (hadFocus) this.#view?.focusCheckbox();
      this.#startTimer();
      this.#emitError(code, this.#errorText(), null);
      return;
    }

    this.#setState(STATE.ERROR);
    this.#view?.setChecked(false);
    this.#setError('error.unexpected');
    this.#view?.showRefresh(false);
    if (hadFocus) this.#view?.focusCheckbox();
    this.#startTimer();
    this.#emitError(ERROR_CODES.NETWORK, this.#errorText(), null);
  }

  #enterLocked(reason, until, info = {}, notify = true) {
    const hadFocus = this.#view?.hasFocus() ?? false;
    this.#cancel();
    this.#removeTicket();
    this.#ticket = null;
    this.#tokenExp = null;
    this.#tokenTotal = 0;
    this.#lockedReason = reason;
    this.#lockUntil = reason === 'attempts' && until ? Number(until) : null;
    this.#lockTotal = this.#lockUntil ? Math.max(1, this.#lockUntil - this.#now()) : 0;
    this.#milestones.clear();
    this.#milestoneKey = '';

    const params = {};
    let key;
    let visibleKey = null;
    if (reason === 'attempts') {
      params.minutes = this.#lockUntil
        ? Math.max(1, Math.ceil((this.#lockUntil - this.#now()) / 60000))
        : 15;
      key = 'lock.attempts';
    } else {
      const base = info.code === ERROR_CODES.TOKEN_EXPIRED ? 'token.expired' : 'session.expired';
      key = `${base}.alert`;
      visibleKey = base;
    }
    this.#lockMinutes = reason === 'attempts' ? params.minutes : null;
    this.#lockSeconds = null;
    if (reason !== 'attempts') this.#view?.setRemainingText('');

    const withRefresh = reason === 'expired';

    this.#setState(STATE.LOCKED);
    this.#view?.setLockReason(reason);
    this.#view?.setChecked(false);
    this.#setError(key, params, visibleKey);
    this.#view?.showRefresh(withRefresh);
    this.#view?.setRefreshEnabled(true);

    if (reason === 'attempts' && this.#lockUntil) {
      this.#view?.setRemaining(
        this.#lockUntil - this.#now(),
        this.#lockTotal,
      );
    } else {
      this.#view?.showFullBorder();
    }

    this.#startTimer();

    if (hadFocus) this.#view?.focusRefresh();

    if (notify) {
      const code = info.code || (reason === 'attempts'
        ? ERROR_CODES.LOCKED
        : ERROR_CODES.SESSION_EXPIRED);
      this.#emitError(code, this.#errorText(), null);
    }
  }

  #applySeed(seed, now, lockedUntil) {
    if (!seed || typeof seed.token !== 'string' || !seed.token) return false;
    const exp = Number(seed.exp);
    if (!Number.isFinite(exp)) return false;

    this.#seedToken = seed.token;
    this.#seedExp = exp;
    const serverNow = Number(now);
    if (Number.isFinite(serverNow)) this.#offset = serverNow - Date.now();
    this.#sessionExp = exp;
    this.#sessionTotal = Math.max(1, exp - this.#now());
    this.#lockUntil = lockedUntil ? Number(lockedUntil) : null;
    this.#lockTotal = this.#lockUntil ? Math.max(1, this.#lockUntil - this.#now()) : 0;
    this.#needsSession = true;
    return true;
  }

  #restoreSeed() {
    if (!this.#seedToken || !Number.isFinite(this.#seedExp)) return false;
    this.#sessionExp = this.#seedExp;
    this.#sessionTotal = Math.max(1, this.#seedExp - this.#now());
    return true;
  }

  #applySession(session) {
    if (!session || typeof session.sid !== 'string' || !session.sid) return;
    this.#sid = session.sid;
    this.#offset = Number(session.now) - Date.now();
    this.#sessionExp = Number(session.exp);
    this.#sessionTotal = Math.max(1, this.#sessionExp - this.#now());
    this.#needsSession = false;
    this.#startTimer();
  }

  #refresh = async () => {
    if (
      this.#state === STATE.LOCKED
      && this.#lockedReason === 'attempts'
      && this.#lockUntil
      && this.#lockUntil > this.#now()
    ) {
      return;
    }

    const restoreFocus = this.#view?.hasFocus() ?? false;
    this.#cancel();
    this.#removeTicket();
    this.#ticket = null;
    this.#tokenExp = null;
    this.#tokenTotal = 0;
    this.#sid = null;
    this.#sessionExp = null;
    this.#sessionTotal = 0;
    this.#seedToken = null;
    this.#seedExp = null;
    this.#needsSession = true;
    this.#attemptsLeft = null;
    this.#lockedReason = null;
    this.#lockUntil = null;
    this.#lockTotal = 0;
    this.#lockMinutes = null;
    this.#lockSeconds = null;
    this.#view?.setRemainingText('');
    this.#milestones.clear();
    this.#milestoneKey = '';

    this.#setState(STATE.CHECKING);
    this.#view?.setChecked(false);
    this.#setStatus('status.newSession');
    this.#view?.showRefresh(false);
    this.#view?.setRefreshEnabled(false);

    const runId = ++this.#runId;
    const abort = new AbortController();
    this.#abort = abort;

    try {
      const response = await fetchSeed(this.#apiBase(), { signal: abort.signal });
      if (runId !== this.#runId) return;

      if (!this.#applySeed(response.seed, response.now, response.lockedUntil)) {
        throw new ApiError('SEED_INVALID', 'Invalid session seed.', 0, {});
      }

      if (response.lockedUntil && Number(response.lockedUntil) > this.#now()) {
        this.#enterLocked('attempts', Number(response.lockedUntil), {
          code: ERROR_CODES.LOCKED,
        });
        if (
          restoreFocus
          && (document.activeElement === document.body || this.#view?.hasFocus())
        ) {
          this.#view?.focusRefresh();
        }
        return;
      }

      this.#setState(STATE.IDLE);
      this.#view?.setChecked(false);
      this.#setStatus(null);
      this.#view?.showRefresh(false);
      this.#view?.setRefreshEnabled(false);
      this.#startTimer();

      if (
        restoreFocus
        && (document.activeElement === document.body || this.#view?.hasFocus())
      ) {
        this.#view?.focusRoot();
      }
    } catch (error) {
      if (runId !== this.#runId) return;
      if (isAbort(error)) return;
      this.#handleError(error);
      if (this.#state === STATE.ERROR) {
        // Without a seed the next tick cannot start a session: keep the
        // refresh retry visible and disable the misleading checkbox path.
        this.#view?.showRefresh(true);
        this.#view?.setRefreshEnabled(true);
        this.#view?.setDisabled(true);
        if (
          restoreFocus
          && (document.activeElement === document.body || this.#view?.hasFocus())
        ) {
          this.#view?.focusRefresh();
        }
      } else if (
        this.#state === STATE.LOCKED
        && restoreFocus
        && (document.activeElement === document.body || this.#view?.hasFocus())
      ) {
        this.#view?.focusRefresh();
      }
    } finally {
      if (this.#abort === abort) this.#abort = null;
    }
  };

  #cancel() {
    this.#runId += 1;
    if (this.#abort) {
      this.#abort.abort();
      this.#abort = null;
    }
    if (this.#solver) {
      this.#solver.dispose();
      this.#solver = null;
    }
  }

  #startTimer() {
    if (!this.#view) return;
    if (this.#timerId) clearInterval(this.#timerId);
    this.#timerId = setInterval(() => this.#tick(), 500);
    this.#tick();
  }

  #tick() {
    if (!this.#view) return;

    if (this.#state === STATE.INVALID) {
      this.#view.showFullBorder();
      return;
    }

    if (this.#state === STATE.LOCKED) {
      if (this.#lockedReason === 'attempts' && this.#lockUntil) {
        const remaining = this.#lockUntil - this.#now();
        this.#view.setRemaining(
          Math.max(0, remaining),
          this.#lockTotal || Math.max(1, remaining),
        );
        if (remaining > 0) {
          const minutes = Math.max(1, Math.ceil(remaining / 60000));
          if (minutes !== this.#lockMinutes) {
            this.#lockMinutes = minutes;
            this.#errorParams = { minutes };
            this.#view.setVisibleStatus(this.#t('lock.attempts', { minutes }));
          }
          if (remaining < 60000) {
            const seconds = Math.max(1, Math.ceil(remaining / 1000));
            if (seconds !== this.#lockSeconds) {
              this.#lockSeconds = seconds;
              const when = this.#i18n.relative(seconds, 'second');
              this.#errorParams = { when };
              this.#view.setVisibleStatus(this.#t('lock.attempts', { when }));
            }
          } else {
            this.#lockSeconds = null;
          }
          this.#view.setRemainingText(this.#t('milestone.lock', {
            when: remaining >= 60000
              ? this.#i18n.relative(minutes, 'minute')
              : this.#i18n.relative(Math.max(1, Math.ceil(remaining / 1000)), 'second'),
          }));
          this.#trackMilestones(remaining, 'lock', this.#lockUntil);
        }
        if (remaining <= 0) {
          this.#lockUntil = null;
          this.#lockMinutes = null;
          this.#lockSeconds = null;
          this.#view.setLockReason('expired');
          this.#view.setRemainingText('');
          this.#setStatus('lock.expired.alert', {}, 'lock.expired');
          this.#view.showRefresh(true);
          this.#view.setRefreshEnabled(true);
        }
      } else {
        this.#view.showFullBorder();
      }
      return;
    }

    const isToken = this.#state === STATE.SUCCESS;
    const target = isToken ? this.#tokenExp : this.#sessionExp;
    const total = isToken ? this.#tokenTotal : this.#sessionTotal;
    if (!target || !Number.isFinite(target)) {
      this.#view.setRemainingText('');
      this.#view.showFullBorder();
      return;
    }

    const remaining = target - this.#now();
    this.#view.setRemaining(
      Math.max(0, remaining),
      total > 0 ? total : Math.max(1, remaining),
    );
    if (remaining > 0) {
      const kind = isToken ? 'token' : 'session';
      this.#view.setRemainingText(this.#t(`milestone.${kind}`, {
        when: remaining >= 60000
          ? this.#i18n.relative(Math.max(1, Math.round(remaining / 60000)), 'minute')
          : this.#i18n.relative(Math.max(1, Math.ceil(remaining / 1000)), 'second'),
      }));
      this.#trackMilestones(remaining, kind, target);
    } else {
      this.#view.setRemainingText('');
    }

    if (remaining <= 0) {
      this.#needsSession = true;
      if (isToken) {
        this.#enterLocked('expired', null, {
          code: ERROR_CODES.TOKEN_EXPIRED,
        });
      } else {
        this.#enterLocked('expired', null, {
          code: ERROR_CODES.SESSION_EXPIRED,
        });
      }
    }
  }

  #trackMilestones(remaining, kind, target) {
    const key = `${kind}:${target}`;
    if (this.#milestoneKey !== key) {
      this.#milestoneKey = key;
      this.#milestones.clear();
    }

    const base = kind === 'lock'
      ? 'milestone.lock'
      : kind === 'token'
        ? 'milestone.token'
        : 'milestone.session';

    if (remaining <= 60000 && remaining > 30000 && !this.#milestones.has(60000)) {
      this.#milestones.add(60000);
      this.#view?.announce(this.#t(base, { when: this.#i18n.relative(1, 'minute') }));
    }
    if (remaining <= 30000 && remaining > 0 && !this.#milestones.has(30000)) {
      this.#milestones.add(30000);
      const when = this.#i18n.relative(30, 'second');
      this.#view?.announce(this.#t(base, { when }));
    }
  }

  #injectTicket(name, value) {
    if (!TICKET_FIELD_RE.test(name)) {
      throw new Error('Invalid token field.');
    }
    this.#removeTicket();
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    input.setAttribute('data-bepow-ticket', '');
    this.appendChild(input);
    this.#ticketField = input;
  }

  #removeTicket() {
    if (this.#ticketField) {
      this.#ticketField.remove();
      this.#ticketField = null;
    }
  }
}

function isAbort(error) {
  return Boolean(error) && (error.name === 'AbortError' || error.code === 20);
}

function waitForStylesheet(link) {
  return new Promise((resolve) => {
    if (link.sheet) {
      resolve();
      return;
    }
    link.addEventListener('load', () => resolve(), { once: true });
    link.addEventListener('error', () => {
      // Rendering stays blocked: an unstyled captcha must never be shown.
      console.error('[be-pow] stylesheet failed to load; the component stays unrendered.');
    }, { once: true });
  });
}

if (!customElements.get(TAG)) {
  customElements.define(TAG, BePowElement);
}
