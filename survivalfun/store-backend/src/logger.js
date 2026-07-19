const REDACT_KEYS = /secret|password|token|signature|authorization|api[-_]?key|cookie/i;

function sanitize(obj, depth = 0) {
  if (obj === null || typeof obj !== 'object' || depth > 4) return obj;
  if (Array.isArray(obj)) return obj.map((v) => sanitize(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = REDACT_KEYS.test(k) ? '[redacted]' : sanitize(v, depth + 1);
  }
  return out;
}

function line(level, msg, fields) {
  const entry = { ts: new Date().toISOString(), level, msg, ...sanitize(fields || {}) };
  const text = JSON.stringify(entry);
  if (level === 'error') process.stderr.write(text + '\n');
  else process.stdout.write(text + '\n');
}

export const log = {
  info: (msg, fields) => line('info', msg, fields),
  warn: (msg, fields) => line('warn', msg, fields),
  error: (msg, fields) => line('error', msg, fields),
};
