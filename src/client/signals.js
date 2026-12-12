const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class SignalCollector {
  constructor() {
    this.listeners = [];
    this.active = false;
    this.reset();
  }

  reset() {
    this.startedAt = now();
    this.first = null;
    this.last = null;
    this.pointerDowns = 0;
    this.pointerMoves = 0;
    this.touchStarts = 0;
    this.touchMoves = 0;
    this.clicks = 0;
    this.keydowns = 0;
    this.pointerTypes = new Set();
    this.distance = 0;
    this.lastPoint = null;
  }

  mark() {
    const time = now();
    if (this.first === null) this.first = time;
    this.last = time;
  }

  track(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (this.lastPoint) {
      this.distance += Math.hypot(x - this.lastPoint.x, y - this.lastPoint.y);
    }
    this.lastPoint = { x, y };
  }

  onPointerDown = (event) => {
    this.mark();
    this.pointerDowns += 1;
    this.pointerTypes.add(event.pointerType || 'unknown');
  };

  onPointerMove = (event) => {
    this.mark();
    this.pointerMoves += 1;
    this.pointerTypes.add(event.pointerType || 'unknown');
    this.track(event.clientX, event.clientY);
  };

  onPointerUp = () => {
    this.mark();
  };

  onTouchStart = () => {
    this.mark();
    this.touchStarts += 1;
  };

  onTouchMove = (event) => {
    this.mark();
    this.touchMoves += 1;
    const touch = event.touches?.[0];
    if (touch) this.track(touch.clientX, touch.clientY);
  };

  onClick = () => {
    this.mark();
    this.clicks += 1;
  };

  onKeyDown = () => {
    this.mark();
    this.keydowns += 1;
  };

  start() {
    if (this.active) return;
    this.active = true;
    this.reset();
    const add = (type, handler) => {
      window.addEventListener(type, handler, { passive: true });
      this.listeners.push(() => window.removeEventListener(type, handler));
    };
    add('pointerdown', this.onPointerDown);
    add('pointermove', this.onPointerMove);
    add('pointerup', this.onPointerUp);
    add('touchstart', this.onTouchStart);
    add('touchmove', this.onTouchMove);
    add('click', this.onClick);
    add('keydown', this.onKeyDown);
  }

  stop() {
    for (const off of this.listeners) off();
    this.listeners = [];
    this.active = false;
  }

  snapshot() {
    const time = now();
    const elapsed = Math.max(1, time - this.startedAt);
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    const screenInfo = typeof screen !== 'undefined' ? screen : {};
    return {
      elapsedMs: Math.round(elapsed),
      firstInteractionMs: this.first === null ? null : Math.round(this.first - this.startedAt),
      lastInteractionMs: this.last === null ? null : Math.round(this.last - this.startedAt),
      clickDelayMs: this.first === null ? null : Math.round(time - this.first),
      pointerDowns: this.pointerDowns,
      pointerMoves: this.pointerMoves,
      touchStarts: this.touchStarts,
      touchMoves: this.touchMoves,
      clicks: this.clicks,
      keydowns: this.keydowns,
      pointerTypes: [...this.pointerTypes].slice(0, 4),
      pointerDistance: Math.round(this.distance),
      pointerSpeed: Number((this.distance / elapsed).toFixed(3)),
      touch: (nav.maxTouchPoints || 0) > 0,
      screen: {
        width: screenInfo.width || 0,
        height: screenInfo.height || 0,
        dpr: Number(window.devicePixelRatio || 1),
      },
      viewport: {
        width: window.innerWidth || 0,
        height: window.innerHeight || 0,
      },
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      language: nav.language || '',
      hardwareConcurrency: nav.hardwareConcurrency || 0,
      deviceMemory: nav.deviceMemory || 0,
      uaBrands: Array.isArray(nav.userAgentData?.brands)
        ? nav.userAgentData.brands.slice(0, 5).map((brand) => brand.brand)
        : [],
    };
  }
}
