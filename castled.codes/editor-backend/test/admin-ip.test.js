const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeIp, parseAllowedIp, isAllowed, localPrefixEntries } = require("../admin-ip");

test("a configured /64 matches any address in it and rejects the next one", () => {
  const allowed = [parseAllowedIp("2601:1c0:5086:c520::/64")];

  assert.equal(isAllowed("2601:1c0:5086:c520::d142", allowed), true);
  assert.equal(isAllowed("2601:1c0:5086:c520:a9a1:ea14:7677:2f86", allowed), true);
  assert.equal(isAllowed("2601:1c0:5086:C520:DEAD:BEEF::1", allowed), true, "uppercase is the same address");
  assert.equal(isAllowed("2601:1c0:5086:c521::1", allowed), false);
});

test("an exact IPv4 entry also matches its IPv4-mapped IPv6 form", () => {
  const allowed = [parseAllowedIp("71.59.199.194")];

  assert.equal(isAllowed("71.59.199.194", allowed), true);
  assert.equal(isAllowed("::ffff:71.59.199.194", allowed), true);
  assert.equal(isAllowed("71.59.199.195", allowed), false);
});

test("an IPv6 entry does not match an IPv4 client", () => {
  const allowed = [parseAllowedIp("2601:1c0:5086:c520::/64")];
  assert.equal(isAllowed("71.59.199.194", allowed), false);
});

test("garbage entries are dropped instead of crashing the matcher", () => {
  assert.equal(parseAllowedIp("not-an-ip"), null);
  assert.equal(parseAllowedIp("2601:1c0:5086:c520::/129"), null);
  assert.equal(parseAllowedIp(""), null);
  assert.equal(isAllowed("2601:1c0:5086:c520::1", [null, undefined]), false);
});

test("localPrefixEntries trusts the public /64 and ignores link-local, ULA and IPv4", () => {
  const entries = localPrefixEntries({
    enp6s0: [
      { address: "2601:1c0:5086:c520::d142", family: 6, internal: false },
      { address: "2601:1c0:5086:c520:a9a1:ea14:7677:2f86", family: "IPv6", internal: false },
      { address: "fe80::12a7:93ff:fe07:e32b", family: 6, internal: false },
      { address: "fdba:17c8:6c94::1011", family: 6, internal: false },
      { address: "10.0.0.5", family: 4, internal: false },
    ],
    lo: [{ address: "::1", family: 6, internal: true }],
  });

  // Both global addresses collapse onto the same /64 entry.
  assert.equal(entries.length, 1);
  assert.equal(isAllowed("2601:1c0:5086:c520:1234:5678:9abc:def0", entries), true);
  assert.equal(isAllowed("2601:1c0:5086:c521::1", entries), false);
  assert.equal(isAllowed("fe80::1", entries), false);
  assert.equal(isAllowed("fdba:17c8:6c94::1011", entries), false);
  assert.equal(isAllowed("10.0.0.5", entries), false);
});

test("localPrefixEntries follows a re-delegation", () => {
  const before = localPrefixEntries({
    enp6s0: [{ address: "2601:1c0:5001:45b0::d142", family: 6, internal: false }],
  });
  const after = localPrefixEntries({
    enp6s0: [{ address: "2601:1c0:5086:c520::d142", family: 6, internal: false }],
  });

  assert.equal(isAllowed("2601:1c0:5001:45b0::1", before), true);
  assert.equal(isAllowed("2601:1c0:5086:c520::1", before), false);
  assert.equal(isAllowed("2601:1c0:5086:c520::1", after), true);
  assert.equal(isAllowed("2601:1c0:5001:45b0::1", after), false);
});

test("normalizeIp unwraps mapped addresses and loopback", () => {
  assert.equal(normalizeIp("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(normalizeIp("::1"), "127.0.0.1");
  assert.equal(normalizeIp(""), "");
});
