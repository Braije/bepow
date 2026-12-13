const startedAt = Date.now();
const counters = new Map();

export function inc(name, value = 1) {
  counters.set(name, (counters.get(name) || 0) + value);
}

export function snapshot() {
  const data = {};
  for (const name of [...counters.keys()].sort()) {
    data[name] = counters.get(name);
  }
  return {
    uptime_s: Math.floor((Date.now() - startedAt) / 1000),
    counters: data,
  };
}

export function resetMetrics() {
  counters.clear();
}
