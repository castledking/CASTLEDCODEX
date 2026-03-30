/**
 * Parse SpigotMC profile URLs to get the numeric user ID.
 * Format: https://www.spigotmc.org/members/username.12345/
 */

const SPIGOT_MEMBER_RE = /spigotmc\.org\/members\/([^/?#]+)/i;

/**
 * Extract Spigot user ID from a profile URL or slug.
 * @param {string} urlOrSlug - Full URL (e.g. https://www.spigotmc.org/members/atomaton.2352295/) or slug (e.g. atomaton.2352295)
 * @returns {string|null} - Numeric user ID or null if invalid
 */
export function parseSpigotProfileLink(urlOrSlug) {
  const s = String(urlOrSlug).trim();
  let slug = s;
  const match = s.match(SPIGOT_MEMBER_RE);
  if (match) slug = match[1];
  if (!slug) return null;
  // Xenforo format: username.userId
  const lastDot = slug.lastIndexOf('.');
  const idPart = lastDot >= 0 ? slug.slice(lastDot + 1) : slug;
  const num = idPart.replace(/\D/g, '');
  return num.length > 0 ? num : null;
}
