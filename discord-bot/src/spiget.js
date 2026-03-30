/**
 * Spiget API client for SpigotMC resource data.
 * Note: SpigotMC does not expose buyer lists or contact details via any public API.
 * Verification is done against a local list you maintain from SpigotMC's author dashboard.
 */

const SPIGET_BASE = 'https://api.spiget.org/v2';
const SPIGOT_RESOURCE_URL = 'https://www.spigotmc.org/resources';

/**
 * Fetch resource details from Spiget by resource ID.
 * @param {number|string} resourceId - SpigotMC resource ID
 * @returns {Promise<{ id: number, name: string, link: string } | null>}
 */
export async function getResource(resourceId) {
  const id = String(resourceId).trim();
  if (!id || !/^\d+$/.test(id)) return null;

  try {
    const res = await fetch(`${SPIGET_BASE}/resources/${id}`);
    if (!res.ok) return null;
    const data = await res.json();
    return {
      id: data.id,
      name: data.name || 'Unknown Resource',
      link: `${SPIGOT_RESOURCE_URL}/${data.id}`,
      premium: !!data.premium,
    };
  } catch {
    return null;
  }
}
