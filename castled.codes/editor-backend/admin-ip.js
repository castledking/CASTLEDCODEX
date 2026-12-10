/**
 * Admin IP allowlist matching.
 *
 * Split out of server.js so the parsing and the local-prefix derivation can be
 * unit tested without booting Express and Redis.
 */
const net = require("net");
const os = require("os");

// A home ISP re-delegates its IPv6 prefix far more often than it changes the WAN
// IPv4, and every device on the LAN gets an address inside the same /64. Matching
// the /64 rather than the exact address keeps the owner reachable across a
// re-delegation and across privacy/temporary interface IDs.
const IPV6_64_MASK = ((1n << 64n) - 1n) << 64n;

function normalizeIp(value) {
  if (!value) return "";
  if (value === "::1") return "127.0.0.1";
  return value.startsWith("::ffff:") ? value.slice(7) : value;
}

function expandIpv6(value) {
  if (!value) return "";
  const [head, tail = ""] = value.toLowerCase().split("::");
  const headParts = head ? head.split(":").filter(Boolean) : [];
  const tailParts = tail ? tail.split(":").filter(Boolean) : [];
  const missing = 8 - (headParts.length + tailParts.length);
  if (missing < 0) return "";
  return [...headParts, ...Array(missing).fill("0"), ...tailParts]
    .map((part) => part.padStart(4, "0"))
    .join(":");
}

function ipToBigInt(value) {
  const normalized = normalizeIp(value);
  const version = net.isIP(normalized);
  if (version === 4) {
    return normalized.split(".").reduce((acc, octet) => (acc << 8n) + BigInt(Number(octet)), 0n);
  }
  if (version === 6) {
    const expanded = expandIpv6(normalized);
    if (!expanded) return null;
    return expanded.split(":").reduce((acc, chunk) => (acc << 16n) + BigInt(parseInt(chunk, 16)), 0n);
  }
  return null;
}

function parseAllowedIp(entry) {
  const raw = normalizeIp(entry);
  if (!raw) return null;

  const slashIdx = raw.indexOf("/");
  if (slashIdx === -1) {
    const version = net.isIP(raw);
    if (!version) return null;
    return { type: "single", version, value: raw };
  }

  const ip = raw.slice(0, slashIdx);
  const prefix = Number.parseInt(raw.slice(slashIdx + 1), 10);
  const version = net.isIP(ip);
  const maxBits = version === 4 ? 32 : version === 6 ? 128 : 0;
  if (!version || !Number.isInteger(prefix) || prefix < 0 || prefix > maxBits) return null;

  const ipValue = ipToBigInt(ip);
  if (ipValue === null) return null;

  const hostBits = BigInt(maxBits - prefix);
  const mask = prefix === 0 ? 0n : ((1n << BigInt(prefix)) - 1n) << hostBits;
  return {
    type: "cidr",
    version,
    network: ipValue & mask,
    mask,
  };
}

function isAllowed(ip, entries) {
  const normalized = normalizeIp(ip);
  const version = net.isIP(normalized);
  if (!version) return false;

  const ipValue = ipToBigInt(normalized);
  if (ipValue === null) return false;

  return entries.some((entry) => {
    if (!entry || entry.version !== version) return false;
    if (entry.type === "single") return entry.value === normalized;
    return (ipValue & entry.mask) === entry.network;
  });
}

/**
 * The /64 of every public IPv6 address on this machine.
 *
 * The backend runs on the same LAN as the owner, on the same delegation the
 * browser uses, so the server's own prefix is the prefix to trust. Reading it
 * from the live interfaces means a re-delegated prefix is picked up on the next
 * request with no config edit — the address the kernel received over RA is the
 * source of truth. Link-local (fe80::/10) and unique-local (fc00::/7) are
 * skipped: neither is what Cloudflare forwards for a public visitor.
 *
 * @param {ReturnType<typeof os.networkInterfaces>} [interfaces]
 * @returns {Array<{type: string, version: number, network: bigint, mask: bigint}>}
 */
function localPrefixEntries(interfaces = os.networkInterfaces()) {
  const entries = [];
  // A host often has several addresses in one /64 (a stable one plus privacy
  // extensions); collapse them so the matcher carries one entry per prefix.
  const seen = new Set();
  for (const addresses of Object.values(interfaces || {})) {
    for (const address of addresses || []) {
      if (!address || address.internal) continue;
      const normalized = normalizeIp(address.address);
      if (net.isIP(normalized) !== 6) continue;
      if (/^fe[89ab]/i.test(normalized) || /^f[cd]/i.test(normalized)) continue;
      const value = ipToBigInt(normalized);
      if (value === null) continue;
      const network = value & IPV6_64_MASK;
      const key = network.toString(16);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ type: "cidr", version: 6, network, mask: IPV6_64_MASK });
    }
  }
  return entries;
}

module.exports = {
  normalizeIp,
  ipToBigInt,
  parseAllowedIp,
  isAllowed,
  localPrefixEntries,
};
