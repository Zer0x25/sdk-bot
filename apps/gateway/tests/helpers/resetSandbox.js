const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-reset-sandbox-'));
process.env.TMPDIR = root; process.env.HOME = root;
process.env.SDK_BOT_TEST = '1'; process.env.BRAIN_API_KEY = 'fixture';
process.env.SDK_CONFIG_STORE_PATH = path.join(root, 'config-store.json');
process.env.BRAIN_API_BASE = 'http://fixture.invalid';
for (const key of ['rmSync', 'unlinkSync', 'rmdirSync']) {
  const original = fs[key];
  fs[key] = function (target, ...args) {
    const candidate = path.resolve(String(target));
    if (candidate !== root && !candidate.startsWith(root + path.sep)) throw Error(`DELETE_OUTSIDE_FIXTURE: ${key}`);
    return original.call(this, target, ...args);
  };
}
for (const key of ['execFile','execFileSync','spawn','spawnSync','exec','execSync','fork']) cp[key] = () => { throw Error('PROCESS_BLOCKED'); };
process.kill = () => { throw Error('SIGNAL_BLOCKED'); };
const allowed = new Set();
const listen = http.Server.prototype.listen;
http.Server.prototype.listen = function (...args) {
  this.once('listening', () => { const addr = this.address(); if (addr && typeof addr === 'object' && addr.address === '127.0.0.1') allowed.add(addr.port); });
  return listen.apply(this, args);
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const opts = Array.isArray(args[0]) ? args[0][0] : typeof args[0] === 'object' ? args[0] : { port: args[0], host: args[1] };
  if (!opts || !allowed.has(Number(opts.port)) || !['127.0.0.1','localhost'].includes(opts.host || opts.hostname)) throw Error('NETWORK_BLOCKED ' + JSON.stringify({host:opts?.host,hostname:opts?.hostname,port:opts?.port,allowed:[...allowed]}));
  return connect.apply(this, args);
};

function assertInventory(entries) {
  for (const entry of entries) {
    const candidate = path.resolve(entry.path);
    if (!candidate.startsWith(root + path.sep)) throw Error('RESET_STATE_NOT_ISOLATED');
    let parent = candidate;
    while (!fs.existsSync(parent)) parent = path.dirname(parent);
    const resolved = fs.realpathSync(parent);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) throw Error('RESET_STATE_SYMLINK_OUTSIDE_FIXTURE');
  }
}
module.exports = { assertInventory, root };
