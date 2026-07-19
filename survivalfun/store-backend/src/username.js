import { config } from './config.js';

/**
 * Minecraft usernames are identifiers, never trusted input.
 * Java names: config regex (default ^[A-Za-z0-9_]+$), length bounds.
 * Bedrock/Floodgate names: optional configured prefix (default "."),
 * then the same safe character set plus spaces are NOT allowed here —
 * Floodgate replaces spaces with underscores on this setup.
 *
 * Returns { display, normalized, edition } or throws with a safe message.
 */
export function validateUsername(raw, edition = 'java') {
  if (typeof raw !== 'string') throw new UsernameError('Username is required');
  const display = raw.trim();
  if (display.length === 0) throw new UsernameError('Username is required');
  if (edition !== 'java' && edition !== 'bedrock') {
    throw new UsernameError('Unknown edition');
  }

  const { minLength, maxLength, regex, bedrockPrefix, bedrockMaxLength } = config.username;

  let core = display;
  if (edition === 'bedrock') {
    if (display.length > bedrockMaxLength) throw new UsernameError('Username is too long');
    core = bedrockPrefix && display.startsWith(bedrockPrefix)
      ? display.slice(bedrockPrefix.length)
      : display;
  } else if (display.length > maxLength) {
    throw new UsernameError('Username is too long');
  }

  if (core.length < minLength) throw new UsernameError('Username is too short');
  if (!regex.test(core)) {
    throw new UsernameError('Username contains characters that are not allowed');
  }

  const withPrefix = edition === 'bedrock' ? `${bedrockPrefix}${core}` : core;
  return {
    display: withPrefix,
    normalized: withPrefix.toLowerCase(),
    edition,
  };
}

export class UsernameError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsernameError';
    this.public = true;
  }
}

/**
 * Optional enrichment: resolve a Java UUID from Mojang. Never required for
 * checkout to succeed (offline-mode / Floodgate players won't resolve).
 */
export async function tryResolveJavaUuid(username, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(
      `https://api.minecraftservices.com/minecraft/profile/lookup/name/${encodeURIComponent(username)}`,
      { signal: AbortSignal.timeout(4000) },
    );
    if (!res.ok) return null;
    const body = await res.json();
    if (typeof body?.id === 'string' && /^[0-9a-f]{32}$/i.test(body.id)) {
      return body.id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5').toLowerCase();
    }
    return null;
  } catch {
    return null;
  }
}
