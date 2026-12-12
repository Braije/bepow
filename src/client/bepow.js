import { ERROR_CODES, EVENTS, TICKET_FIELD_RE } from '../shared/protocol.js';
import {
  ApiError,
  checkTicket,
  redeemTicket,
  requestChallenge,
  refreshSession,
  submitSolution,
} from './api.js';
import {
  DEFAULT_API,
  DEFAULT_CSS,
  DEFAULT_LABEL,
  DEFAULT_WORKER,
  SOLVE_TIMEOUT_MS,
  STATE,
  SUBMIT_TIMEOUT_MS,
} from './constants.js';
import { SignalCollector } from './signals.js';
import { createSolver, SolverError } from './solver.js';
import { findForm, validateName } from './validation.js';
import { createView } from './view.js';

const TAG = 'be-pow';
const BOOT = globalThis.__BEPOW_BOOT__ || null;
let bootSessionTaken = false;

class BePowElement extends HTMLElement {
  static get observedAttributes() {
    return ['name', 'mode', 'label'];
  }

  #view = null;
  #signals = new SignalCollector();
  #solver = null;
  #form = null;
  #abort = null;
  #runId = 0;
  #timerId = null;
  #boot = null;
  #ownsBootSession = false;
  #offset = 0;
  #sid = null;
  #sessionExp = null;
  #sessionTotal = 0;
  #tokenExp = null;
  #tokenTotal = 0;
  #lockUntil = null;
  #lockTotal = 0;
  #lockedReason = null;
  #needsSession = false;
  #sessionRequest = null;
  #ticket = null;
  #ticketField = null;
  #state = STATE.IDLE;
  #initialized = false;
  #mode = 'ticket';
  #name = '';
  #submitting = false;
  #attemptsLeft = null;
  #milestoneKey = '';
  #milestones = new Set();

  connectedCallback() {
    if (this.#initialized) return;
    this.#initialized = true;
    this.#boot = globalThis.__BEPOW_BOOT__ || BOOT;
    this.#ownsBootSession = !bootSessionTaken;
    bootSessionTaken = true;
    this.#name = (this.getAttribute('name') || '').trim();
    this.#mode = (this.getAttribute('mode') || 'ticket').trim().toLowerCase();
    if (this.#mode !== 'auto') this.#mode = 'ticket';

    this.#view = createView(this, {
      label: this.getAttribute('label') || DEFAULT_LABEL,
    });
    this.#view.onChange = this.#onChange;
    this.#view.onRefresh = this.#refresh;

    this.#signals.start();
    this.#injectStyles();
    this.#validate();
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
    this.#view?.destroy();
    this.#view = null;
    this.#form = null;
    this.#initialized = false;
  }

  attributeChangedCallback(name) {
    if (!this.#initialized) return;
    if (name === 'label') {
      this.#view?.setLabel(this.getAttribute('label') || DEFAULT_LABEL);
      return;
    }
    if (name === 'mode') {
      this.#mode = (this.getAttribute('mode') || 'ticket').trim().toLowerCase();
      if (this.#mode !== 'auto') this.#mode = 'ticket';
      this.#bindForm();
      return;
    }
    if (name === 'name') {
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
    this.#view?.setStatus('');
    this.#view?.showRefresh(false);
    this.#view?.setRefreshEnabled(false);
    this.#setState(STATE.IDLE);

    if (wasSuccess) {
      this.#needsSession = true;
      this.#sessionExp = null;
      this.#sessionTotal = 0;
      this.#view?.showFullBorder();
    } else {
      this.#needsSession = false;
      this.#startTimer();
    }
  }

  async validate(options = {}) {
    if (!this.#ticket) return { ok: false, code: ERROR_CODES.NO_TICKET };
    try {
      if (options.consume) {
        const response = await redeemTicket(
          this.#apiBase(),
          this.#ticket,
          options.payloadHash || null,
        );
        this.#removeTicket();
        this.#ticket = null;
        this.#needsSession = true;
        return { ok: true, formId: this.#name, ...response };
      }
      const response = await checkTicket(
        this.#apiBase(),
        this.#ticket,
        this.#name,
        options.payloadHash || null,
      );
      return { ok: true, formId: this.#name, ...response };
    } catch (error) {
      if (error instanceof ApiError) {
        return { ok: false, code: error.code, message: error.message, data: error.data };
      }
      if (isAbort(error)) return { ok: false, code: 'ABORTED' };
      return { ok: false, code: ERROR_CODES.VALIDATION_FAILED, message: 'Validation failed.' };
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

  #injectStyles() {
    if (!document.head) return;
    if (document.querySelector('link[data-bepow-css]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = this.#boot?.assets?.css || DEFAULT_CSS;
    link.setAttribute('data-bepow-css', '');
    document.head.appendChild(link);
  }

  #validate() {
    const name = (this.getAttribute('name') || '').trim();
    if (!validateName(name)) {
      this.#failConfig(
        ERROR_CODES.INVALID_NAME,
        'Missing or invalid name attribute (letters, digits, - and _).',
      );
      return;
    }
    this.#name = name;

    const form = findForm(this);
    if (!form) {
      this.#failConfig(
        ERROR_CODES.FORM_MISSING,
        'The component must be placed inside a form.',
      );
      return;
    }
    this.#form = form;

    if (!this.#boot || typeof this.#boot.sid !== 'string' || !this.#boot.sid) {
      this.#failConfig(
        ERROR_CODES.BOOT_MISSING,
        'be-pow boot not found. Reload the page.',
      );
      return;
    }

    this.#sid = this.#boot.sid;
    this.#offset = Number(this.#boot.now) - Date.now();
    this.#sessionExp = Number(this.#boot.exp);
    this.#sessionTotal = Math.max(0, this.#sessionExp - this.#now());
    this.#lockUntil = this.#boot.lockedUntil ? Number(this.#boot.lockedUntil) : null;
    this.#lockTotal = this.#lockUntil ? Math.max(1, this.#lockUntil - this.#now()) : 0;
    this.#ticket = null;
    this.#tokenExp = null;
    this.#tokenTotal = 0;
    this.#attemptsLeft = null;
    this.#needsSession = false;
    this.#lockedReason = null;

    if (!this.#ownsBootSession) {
      this.#sid = null;
      this.#sessionExp = null;
      this.#sessionTotal = 0;
      this.#needsSession = true;
    }

    this.#bindForm();

    if (this.#lockUntil && this.#lockUntil > this.#now()) {
      this.#enterLocked('attempts', this.#lockUntil, {
        code: ERROR_CODES.LOCKED,
        message: 'Too many attempts. Wait before trying again.',
      }, false);
      return;
    }

    if (this.#ownsBootSession && (!Number.isFinite(this.#sessionExp) || this.#sessionExp <= this.#now())) {
      this.#enterLocked('expired', null, {
        code: ERROR_CODES.SESSION_EXPIRED,
        message: 'Session expired. Click Refresh.',
      }, false);
      return;
    }

    this.#setState(STATE.IDLE);
    this.#view?.setChecked(false);
    this.#view?.setStatus('');
    this.#view?.showRefresh(false);
    this.#view?.setDisabled(false);
    this.#startTimer();

    // Secondary instances own no boot session: acquire one right away so the
    // lifetime gauge is live from the start instead of waiting for a click.
    if (!this.#ownsBootSession) void this.#loadSession();
  }

  #failConfig(code, message) {
    this.#cancel();
    if (this.#timerId) {
      clearInterval(this.#timerId);
      this.#timerId = null;
    }
    this.#setState(STATE.INVALID);
    this.#view?.setChecked(false);
    this.#view?.setError(message);
    this.#view?.showFullBorder();
    this.#view?.showRefresh(false);
    this.#emitError(code, message, null);
  }

  #setState(state) {
    this.#state = state;
    if (!this.#view) return;
    this.#view.setState(state);
    this.#view.setBusy(state === STATE.CHECKING);
    this.#view.setDisabled(state === STATE.INVALID || state === STATE.LOCKED);
    if (state !== STATE.LOCKED) this.#view.setLockReason(null);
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
    if (this.#state === STATE.CHECKING) {
      // The proof of work owns the interaction: a submit during the run is
      // ignored, in ticket and auto modes alike.
      event.preventDefault();
      return;
    }
    if (this.#mode !== 'auto') return;
    if (this.#submitting) {
      event.preventDefault();
      return;
    }
    if (this.#state !== STATE.SUCCESS || !this.#ticket) {
      event.preventDefault();
      this.#view?.setError('Solve the captcha before submitting.');
      this.#emitError(
        ERROR_CODES.NOT_READY,
        'Solve the captcha before submitting.',
        null,
      );
      return;
    }
    event.preventDefault();
    void this.#submitAuto();
  };

  #run = async () => {
    if (this.#state !== STATE.IDLE && this.#state !== STATE.ERROR) return;

    const runId = ++this.#runId;
    this.#setState(STATE.CHECKING);
    this.#view?.setChecked(true);
    this.#view?.showRefresh(false);
    this.#view?.setStatus('Preparing…');

    const abort = new AbortController();
    this.#abort = abort;

    try {
      if (this.#needsSession || !this.#sid || !this.#sessionExp || this.#now() >= this.#sessionExp) {
        await this.#ensureSession(abort.signal);
        if (runId !== this.#runId) return;
      }

      this.#view?.setStatus('Requesting challenge…');
      let challenge;
      try {
        challenge = await requestChallenge(
          this.#apiBase(),
          this.#sid,
          this.#name,
          this.#signals.snapshot(),
          { signal: abort.signal },
        );
      } catch (error) {
        if (
          error instanceof ApiError
          && ['SESSION_CLAIMED', 'SESSION_SOLVED', 'SESSION_CLOSED', 'SESSION_UNKNOWN']
            .includes(error.code)
        ) {
          await this.#acquireSession(abort.signal);
          if (runId !== this.#runId) return;
          challenge = await requestChallenge(
            this.#apiBase(),
            this.#sid,
            this.#name,
            this.#signals.snapshot(),
            { signal: abort.signal },
          );
        } else {
          throw error;
        }
      }
      if (runId !== this.#runId) return;

      this.#attemptsLeft = typeof challenge.attempts_left === 'number'
        ? challenge.attempts_left
        : null;
      this.#view?.setStatus('Solving proof of work…');

      this.#solver = createSolver(this.#workerUrl());
      const startedAt = performance.now();
      const solution = await this.#solver.solve(challenge.challenge, challenge.difficulty, {
        signal: abort.signal,
        timeoutMs: SOLVE_TIMEOUT_MS,
        onProgress: (progress) => {
          if (runId !== this.#runId) return;
          this.#view?.setProgress(`${formatHashes(progress.hashes)} hashes`);
        },
      });
      if (runId !== this.#runId) return;

      this.#view?.setStatus('Validating…');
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
      this.#view?.setStatus('Verified');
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
        this.#enterLocked('attempts', until, {
          code: ERROR_CODES.LOCKED,
          message: error.message || 'Too many attempts. Wait before trying again.',
        });
        return;
      }

      if (['SESSION_EXPIRED', 'SESSION_CLOSED', 'TOKEN_EXPIRED'].includes(error.code)) {
        this.#enterLocked('expired', null, {
          code: error.code === 'TOKEN_EXPIRED'
            ? ERROR_CODES.TOKEN_EXPIRED
            : ERROR_CODES.SESSION_EXPIRED,
          message: error.message || 'Session expired. Click Refresh.',
        });
        return;
      }

      if (
        error.code === 'SESSION_SOLVED'
        || error.code === 'SESSION_CLAIMED'
        || error.code === 'SESSION_UNBOUND'
      ) {
        this.#needsSession = true;
      }

      this.#setState(STATE.ERROR);
      this.#view?.setChecked(false);
      this.#view?.setError(this.#errorMessage(error));
      this.#view?.showRefresh(false);
      if (hadFocus) this.#view?.focusCheckbox();
      this.#startTimer();
      this.#emitError(error.code, error.message, error);
      return;
    }

    if (error instanceof SolverError) {
      const code = error.code === 'SOLVE_TIMEOUT'
        ? ERROR_CODES.SOLVE_TIMEOUT
        : ERROR_CODES.WORKER_ERROR;
      this.#setState(STATE.ERROR);
      this.#view?.setChecked(false);
      this.#view?.setError(error.message || 'Worker error.');
      this.#view?.showRefresh(false);
      if (hadFocus) this.#view?.focusCheckbox();
      this.#startTimer();
      this.#emitError(code, error.message || 'Worker error.', null);
      return;
    }

    this.#setState(STATE.ERROR);
    this.#view?.setChecked(false);
    this.#view?.setError('Unexpected error.');
    this.#view?.showRefresh(false);
    if (hadFocus) this.#view?.focusCheckbox();
    this.#startTimer();
    this.#emitError(ERROR_CODES.NETWORK, 'Unexpected error.', null);
  }

  #errorMessage(error) {
    const message = error.message || 'Failure.';
    if (typeof error.attemptsLeft === 'number') {
      const suffix = error.attemptsLeft > 1
        ? `${error.attemptsLeft} attempts left`
        : `${error.attemptsLeft} attempt left`;
      return `${message} (${suffix})`;
    }
    return message;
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

    let message = info.message || (reason === 'attempts'
      ? 'Too many attempts. Wait before trying again.'
      : 'Session expired. Click Refresh.');
    if (reason === 'attempts' && this.#lockUntil) {
      const minutes = Math.max(1, Math.ceil((this.#lockUntil - this.#now()) / 60000));
      message = `Too many attempts. Try again in ${minutes} minute${minutes > 1 ? 's' : ''}.`;
    }
    if (reason === 'expired' && !/refresh/i.test(message)) {
      message = `${message} Click Refresh.`;
    }

    const withRefresh = reason === 'expired';
    const visibleMessage = withRefresh
      ? message.replace(/\s*Refresh(?:\.| to continue\.)?\s*$/i, '').trimEnd()
      : message;

    this.#setState(STATE.LOCKED);
    this.#view?.setLockReason(reason);
    this.#view?.setChecked(false);
    this.#view?.setError(message, visibleMessage);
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
      this.#emitError(code, message, null);
    }
  }

  async #acquireSession(signal) {
    const response = await refreshSession(
      this.#apiBase(),
      this.#sid,
      this.#signals.snapshot(),
      { signal },
    );
    this.#boot = { ...(this.#boot || {}), ...response };
    this.#sid = response.sid;
    this.#offset = Number(response.now) - Date.now();
    this.#sessionExp = Number(response.exp);
    this.#sessionTotal = Math.max(1, this.#sessionExp - this.#now());
    this.#lockUntil = response.lockedUntil ? Number(response.lockedUntil) : null;
    this.#needsSession = false;
    this.#attemptsLeft = null;
    this.#view?.showRefresh(false);
    this.#view?.setRefreshEnabled(false);
    this.#startTimer();
    return response;
  }

  // Share one in-flight session request: the load-time acquisition and a fast
  // first click must not create two sessions for the same instance.
  #ensureSession(signal) {
    if (!this.#sessionRequest) {
      this.#sessionRequest = this.#acquireSession(signal).finally(() => {
        this.#sessionRequest = null;
      });
    }
    return this.#sessionRequest;
  }

  #loadSession = async () => {
    try {
      await this.#ensureSession();
    } catch (error) {
      if (this.#state !== STATE.IDLE) return;
      if (error instanceof ApiError && (error.status === 423 || error.code === ERROR_CODES.LOCKED)) {
        const until = error.lockedUntil
          || (error.retryAfter ? this.#now() + error.retryAfter * 1000 : this.#now() + 15 * 60 * 1000);
        this.#enterLocked('attempts', until, {
          code: ERROR_CODES.LOCKED,
          message: error.message || 'Too many attempts. Wait before trying again.',
        }, false);
      }
      // Other failures leave the instance idle and session-less: the first
      // click retries through #run().
    }
  };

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
    const runId = ++this.#runId;
    this.#abort?.abort();
    this.#abort = null;
    this.#solver?.dispose();
    this.#solver = null;
    this.#removeTicket();
    this.#ticket = null;
    this.#tokenExp = null;
    this.#tokenTotal = 0;

    this.#setState(STATE.CHECKING);
    this.#view?.setStatus('New session…');

    const abort = new AbortController();
    this.#abort = abort;

    try {
      await this.#acquireSession(abort.signal);
      if (runId !== this.#runId) return;
      this.#setState(STATE.IDLE);
      this.#view?.setChecked(false);
      this.#view?.setStatus('');
      this.#view?.showRefresh(false);
      this.#lockedReason = null;
      this.#lockUntil = null;
      this.#lockTotal = 0;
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
        if (remaining > 0) this.#trackMilestones(remaining, 'lock', this.#lockUntil);
        if (remaining <= 0) {
          this.#lockUntil = null;
          this.#view.setLockReason('expired');
          this.#view.setStatus('Lock expired. Click Refresh.', 'Lock expired. Click');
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
      this.#view.showFullBorder();
      return;
    }

    const remaining = target - this.#now();
    this.#view.setRemaining(
      Math.max(0, remaining),
      total > 0 ? total : Math.max(1, remaining),
    );
    if (remaining > 0) this.#trackMilestones(remaining, isToken ? 'token' : 'session', target);

    if (remaining <= 0) {
      this.#needsSession = true;
      if (isToken) {
        this.#enterLocked('expired', null, {
          code: ERROR_CODES.TOKEN_EXPIRED,
          message: 'Token expired. Click Refresh.',
        });
      } else {
        this.#enterLocked('expired', null, {
          code: ERROR_CODES.SESSION_EXPIRED,
          message: 'Session expired. Click Refresh.',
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

    const label = kind === 'lock'
      ? 'Lock ends'
      : kind === 'token'
        ? 'Token expires'
        : 'Session expires';

    if (remaining <= 60000 && remaining > 30000 && !this.#milestones.has(60000)) {
      this.#milestones.add(60000);
      this.#view?.announce(`${label} in 1 minute.`);
    }
    if (remaining <= 30000 && remaining > 0 && !this.#milestones.has(30000)) {
      this.#milestones.add(30000);
      this.#view?.announce(`${label} in 30 seconds.`);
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

  #submitAuto = async () => {
    if (!this.#form || this.#submitting) return;
    this.#submitting = true;
    this.#view?.setSubmitting(true);
    this.#view?.setStatus('Submitting form…');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SUBMIT_TIMEOUT_MS);

    try {
      const formData = new FormData(this.#form);
      const response = await fetch(this.#apiBase(), {
        method: 'POST',
        body: formData,
        credentials: 'same-origin',
        signal: controller.signal,
      });

      let data = {};
      const text = await response.text();
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = {};
        }
      }

      if (!response.ok) {
        const code = data?.error?.code || ERROR_CODES.SUBMIT_FAILED;
        const message = data?.error?.message || 'Submission failed.';
        this.#setState(STATE.ERROR);
        this.#view?.setChecked(false);
        this.#view?.setError(message);
        this.#emitError(code, message, null);
        return;
      }

      this.#tokenExp = null;
      this.#tokenTotal = 0;
      this.#view?.showFullBorder();
      this.#view?.setStatus('Form submitted.');
      this.#emit(EVENTS.SUBMITTED, {
        formId: this.#name,
        status: response.status,
        redirect: data?.redirect || null,
      });
      if (data?.redirect) window.location.assign(data.redirect);
    } catch {
      this.#setState(STATE.ERROR);
      this.#view?.setChecked(false);
      this.#view?.setError('Network error while submitting.');
      this.#emitError(ERROR_CODES.SUBMIT_FAILED, 'Network error while submitting.', null);
    } finally {
      clearTimeout(timer);
      this.#submitting = false;
      this.#view?.setSubmitting(false);
      this.#removeTicket();
      this.#ticket = null;
      this.#needsSession = true;
      this.#attemptsLeft = null;
    }
  };
}

function isAbort(error) {
  return Boolean(error) && (error.name === 'AbortError' || error.code === 20);
}

function formatHashes(value) {
  const number = Number(value) || 0;
  if (number >= 1000000) return `${(number / 1000000).toFixed(1)}M`;
  if (number >= 1000) return `${(number / 1000).toFixed(1)}k`;
  return String(number);
}

if (!customElements.get(TAG)) {
  customElements.define(TAG, BePowElement);
}
