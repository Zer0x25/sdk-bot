const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { promisify } = require('node:util');
const { test } = require('node:test');

const exec = promisify(execFile);
const image = process.env.SDK_RESET_LOG_TEST_IMAGE;
const gateway = path.resolve(__dirname, '../../../apps/gateway');
const state = '/var/lib/sdk-bot';
const logs = '/app/gateway/logs';

async function docker(...args) {
    const { stdout } = await exec('docker', args, { timeout: 20_000 });
    return stdout.trim();
}

test('isolated Gateway log wipe with real Docker mounts', { timeout: 120_000 }, async t => {
    assert.ok(image, 'Set SDK_RESET_LOG_TEST_IMAGE to a local Gateway image with Node and flock');
    await docker('image', 'inspect', '--format', '{{.Id}}', image);
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-reset-log-bin-'));
    t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
    await exec('cc', ['-static', '-std=c17', '-Wall', '-Wextra', '-Werror',
        path.join(gateway, 'native/reset-wipe-linux.c'), '-o', path.join(bin, 'wipe')]);
    const shim = path.join(bin, 'substitute.c');
    fs.writeFileSync(shim, `
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
int main(int argc, char **argv) {
    if (argc > 1 && strcmp(argv[1], "contacts.json") == 0) {
        const char *file = "${logs}/gateway.1.log";
        if (rename(file, "${logs}/gateway.1.log.saved") != 0) return 3;
        int fd = open(file, O_CREAT | O_EXCL | O_WRONLY, 0600);
        if (fd < 0 || write(fd, "replacement", 11) != 11 || close(fd) != 0) return 3;
    }
    execv("/fixture-bin/wipe", argv);
    return 3;
}`);
    await exec('cc', ['-static', '-o', path.join(bin, 'swap'), shim]);

    for (const scenario of ['success', 'missing', 'tmpfs', 'failed-close', 'active-writer', 'substitute']) {
        await t.test(scenario, async t => {
            const id = 'reset-logs-' + randomUUID();
            const volumes = [];
            const containers = new Set();
            t.after(async () => {
                for (const container of containers) await docker('rm', '-f', container);
                for (const volume of volumes) await docker('volume', 'rm', volume);
            });
            async function volume(suffix) {
                const name = id + '-' + suffix;
                await docker('volume', 'create', '--label', 'sdk-bot.reset-log-test=' + id, name);
                volumes.push(name);
                return name;
            }
            const stateVolume = await volume('state');
            const logMount = scenario === 'missing' ? [] : scenario === 'tmpfs'
                ? ['--mount', 'type=tmpfs,dst=' + logs]
                : ['--mount', 'type=volume,src=' + await volume('logs') + ',dst=' + logs];
            const env = {
                NODE_ENV: 'production', SDK_RESET_JOURNAL_DOCKER: '1',
                SDK_RESET_JOURNAL_PATH: state + '/.reset-journal.json',
                SDK_GATEWAY_LOCK_PATH: state + '/.gateway.lock',
                SDK_CONTACTS_DB_PATH: state + '/contacts.json', SDK_ADMIN_WEB_LOG_GATEWAY: logs
            };
            async function run(mode, expectedExit = 0) {
                const container = await docker('create', '--pull=never', '--network', 'none', '--init',
                    '--label', 'sdk-bot.reset-log-test=' + id,
                    '--mount', 'type=volume,src=' + stateVolume + ',dst=' + state, ...logMount,
                    '--mount', 'type=bind,src=' + gateway + ',dst=/fixture/gateway,readonly',
                    ...Object.entries(env).flatMap(([key, value]) => ['--env', key + '=' + value]),
                    image, 'node', '/tmp/fixture.cjs', mode, id);
                containers.add(container);
                await docker('cp', bin, container + ':/fixture-bin');
                await docker('cp', path.join(__dirname, 'reset-log-volume-fixture.cjs'), container + ':/tmp/fixture.cjs');
                await docker('start', container);
                const exit = await docker('wait', container);
                const { stdout, stderr } = await exec('docker', ['logs', container], { timeout: 5000 });
                assert.equal(exit, String(expectedExit), stdout + stderr);
                await docker('rm', container);
                containers.delete(container);
                return { container, stdout };
            }
            const first = await run(scenario, scenario === 'substitute' ? 137 : 0);
            if (scenario === 'substitute') {
                assert.match(first.stdout, /partial wipe confirmed/);
                assert.notEqual((await run('recreate')).container, first.container);
            }
        });
    }
});
