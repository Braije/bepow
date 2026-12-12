export class SolverError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SolverError';
    this.code = code;
  }
}

export function createSolver(workerUrl) {
  let worker = null;

  function solve(challenge, difficulty, { onProgress, signal, timeoutMs = 20000 } = {}) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let current;
      try {
        if (!worker) worker = new Worker(workerUrl);
        current = worker;
      } catch {
        reject(new SolverError('WORKER_ERROR', 'Worker unavailable.'));
        return;
      }

      const cleanup = () => {
        clearTimeout(timer);
        current.removeEventListener('message', onMessage);
        current.removeEventListener('error', onError);
        if (signal) signal.removeEventListener('abort', onAbort);
        if (worker === current) {
          worker.terminate();
          worker = null;
        }
      };

      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        callback(value);
      };

      const onMessage = (event) => {
        const message = event.data;
        if (!message || typeof message.type !== 'string') return;
        if (message.type === 'progress') {
          if (onProgress) onProgress(message);
          return;
        }
        if (message.type === 'found') {
          finish(resolve, {
            nonce: message.nonce,
            hashes: message.hashes,
            elapsedMs: message.elapsedMs,
          });
          return;
        }
        if (message.type === 'error') {
          finish(reject, new SolverError('WORKER_ERROR', message.message || 'Worker error.'));
        }
      };

      const onError = (event) => {
        finish(reject, new SolverError('WORKER_ERROR', event.message || 'Worker error.'));
      };

      const onAbort = () => {
        finish(reject, new DOMException('Aborted', 'AbortError'));
      };

      const timer = setTimeout(() => {
        finish(reject, new SolverError('SOLVE_TIMEOUT', 'Solve timeout.'));
      }, timeoutMs);

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      current.addEventListener('message', onMessage);
      current.addEventListener('error', onError);
      current.postMessage({ type: 'solve', challenge, difficulty });
    });
  }

  function dispose() {
    if (worker) {
      worker.terminate();
      worker = null;
    }
  }

  return { solve, dispose };
}
