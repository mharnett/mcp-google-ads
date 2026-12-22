// Preloaded with `node --import` by tests/helpers/stdioSession.ts and
// tests/modern-era.test.ts: every socket connection, DNS lookup and fetch in
// the spawned server is refused, so neither Google OAuth nor the Google Ads
// API is reached.
import dns from "node:dns";
import net from "node:net";
const refusal = (what) =>
  Object.assign(new Error(`network is disabled in this test (${what})`), { code: "ECONNREFUSED" });
net.Socket.prototype.connect = function () {
  const err = refusal("socket connect");
  process.nextTick(() => this.destroy(err));
  return this;
};
dns.lookup = (...args) => {
  const err = refusal("dns lookup");
  process.nextTick(args[args.length - 1], err);
};
dns.promises.lookup = async () => {
  throw refusal("dns lookup");
};
globalThis.fetch = async () => {
  throw refusal("fetch");
};
