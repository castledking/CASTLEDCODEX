/**
 * Command templates come only from the packages table (admin-managed).
 * Customers never submit commands. Placeholders are substituted server-side
 * at job-creation time; the result is validated again before storage and
 * once more by the plugin before console dispatch.
 */
const KNOWN_PLACEHOLDERS = new Set(['player', 'uuid', 'orderId', 'packageId', 'quantity', 'amount']);

// Newlines, null bytes, carriage returns and other control characters are
// never legal in a Minecraft console command.
const FORBIDDEN_CHARS = /[\x00-\x1f\x7f]/;

export class CommandError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CommandError';
  }
}

/** Validate an admin-supplied command template list. Throws CommandError. */
export function validateTemplates(templates) {
  if (!Array.isArray(templates)) throw new CommandError('commands must be an array');
  for (const tpl of templates) {
    if (typeof tpl !== 'string' || tpl.trim().length === 0) {
      throw new CommandError('each command must be a non-empty string');
    }
    if (tpl.length > 500) throw new CommandError('command template too long');
    if (FORBIDDEN_CHARS.test(tpl)) throw new CommandError('command contains forbidden control characters');
    for (const m of tpl.matchAll(/\{([^}]*)\}/g)) {
      if (!KNOWN_PLACEHOLDERS.has(m[1])) {
        throw new CommandError(`unknown placeholder {${m[1]}}`);
      }
    }
  }
  return templates;
}

/**
 * Substitute placeholders with validated values. Values are checked against a
 * conservative character set — a validated username can never smuggle a command
 * separator, newline, or nested placeholder into the final command.
 */
export function renderCommands(templates, vars) {
  validateTemplates(templates);
  const safe = {};
  for (const [key, value] of Object.entries(vars)) {
    if (!KNOWN_PLACEHOLDERS.has(key)) continue;
    const str = String(value ?? '');
    if (str.length === 0 || str.length > 64) throw new CommandError(`placeholder value for {${key}} has invalid length`);
    if (!/^[A-Za-z0-9_.\-]+$/.test(str)) {
      throw new CommandError(`placeholder value for {${key}} contains forbidden characters`);
    }
    safe[key] = str;
  }

  return templates.map((tpl) => {
    const rendered = tpl.replace(/\{([^}]*)\}/g, (_, name) => {
      if (!(name in safe)) throw new CommandError(`no value for placeholder {${name}}`);
      return safe[name];
    });
    if (FORBIDDEN_CHARS.test(rendered)) throw new CommandError('rendered command contains forbidden characters');
    if (/\{[^}]*\}/.test(rendered)) throw new CommandError('rendered command still contains a placeholder');
    return rendered;
  });
}
