'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveResetJournalPath } = require('../services/resetJournalPaths');
const { createResolvedResetJournal } = require('../services/resolvedResetJournal');

function tempDir(t, prefix = 'reset-journal-paths-') {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    return directory;
}

function mountInfoAt(directory, mountPath = directory) {
    const fd = fs.openSync(directory, 'r');
    let mountId;
    try { mountId = /^mnt_id:\s*(\d+)$/m.exec(fs.readFileSync(`/proc/self/fdinfo/${fd}`, 'utf8'))[1]; }
    finally { fs.closeSync(fd); }

    const escaped = mountPath.replace(/\\/g, '\\134').replace(/ /g, '\\040');
    return `${mountId} 26 8:1 / ${escaped} rw,relatime - ext4 /dev/test rw\n`;
}

function fsWithoutDockerMarker() {
    const fsApi = Object.create(fs);
    fsApi.existsSync = target => target === '/.dockerenv' ? false : fs.existsSync(target);
    return fsApi;
}

function assertCode(fn, code) {
    assert.throws(fn, error => error.code === code);
}

test('local resolution defaults to the authorized gateway state directory', t => {
    const gatewayStateDir = tempDir(t);
    const result = resolveResetJournalPath({ env: {}, gatewayStateDir });
    assert.equal(result, path.join(gatewayStateDir, '.reset-journal.json'));
});

test('resolved journal uses the validated store and rejects invalid configuration before writing', t => {
    const gatewayStateDir = tempDir(t);
    assertCode(() => createResolvedResetJournal({ env: { NODE_ENV: 'production' }, gatewayStateDir }), 'RESET_JOURNAL_UNCONFIGURED');
    assert.deepEqual(fs.readdirSync(gatewayStateDir), []);
    const journal = createResolvedResetJournal({ env: {}, gatewayStateDir });
    journal.begin('resolved1');
    assert.equal(journal.read().resetId, 'resolved1');
    assert.equal(fs.existsSync(path.join(gatewayStateDir, '.reset-journal.json')), true);
});

test('an existing journal instance rejects an empty directory substituted after validation', t => {
    const root = tempDir(t);
    const gatewayStateDir = path.join(root, 'state');
    const original = path.join(root, 'original');
    fs.mkdirSync(gatewayStateDir);
    const journal = createResolvedResetJournal({ env: {}, gatewayStateDir });
    journal.begin('original');
    fs.renameSync(gatewayStateDir, original);
    fs.mkdirSync(gatewayStateDir);
    assertCode(() => journal.begin('replacement'), 'RESET_JOURNAL_STORE_UNAVAILABLE');
    assert.equal(journal.read().code, 'RESET_JOURNAL_STORE_UNAVAILABLE');
    assert.equal(journal.needsRecovery(), true);
    assert.deepEqual(fs.readdirSync(gatewayStateDir), []);
    assert.equal(JSON.parse(fs.readFileSync(path.join(original, '.reset-journal.json'), 'utf8')).resetId, 'original');
});

test('production requires explicit journal path', () => {
    assertCode(() => resolveResetJournalPath({ env: { NODE_ENV: 'production' } }), 'RESET_JOURNAL_UNCONFIGURED');
    assertCode(() => resolveResetJournalPath({ env: { NODE_ENV: 'production', SDK_RESET_JOURNAL_PATH: '  ' } }), 'RESET_JOURNAL_UNCONFIGURED');
});

test('rejects relative, non-normalized, wrong-basename, and unauthorized-parent paths', t => {
    const gatewayStateDir = tempDir(t);
    const cases = [
        'gateway/.reset-journal.json',
        `${gatewayStateDir}/nested/../.reset-journal.json`,
        path.join(gatewayStateDir, 'reset-journal.json'),
        path.join(gatewayStateDir, 'nested', '.reset-journal.json')
    ];

    for (const configuredPath of cases) {
        assertCode(() => resolveResetJournalPath({
            env: { SDK_RESET_JOURNAL_PATH: configuredPath }, gatewayStateDir
        }), 'RESET_JOURNAL_STORE_UNAVAILABLE');
    }
});

test('rejects symlinks in the authorized parent and at the journal target', t => {
    const root = tempDir(t);
    const realParent = path.join(root, 'real-state');
    const linkedParent = path.join(root, 'linked-state');
    fs.mkdirSync(realParent);
    fs.symlinkSync(realParent, linkedParent, 'dir');

    assertCode(() => resolveResetJournalPath({ env: {}, gatewayStateDir: linkedParent }), 'RESET_JOURNAL_STORE_UNAVAILABLE');

    const journalTarget = path.join(realParent, '.reset-journal.json');
    fs.symlinkSync(path.join(root, 'outside.json'), journalTarget, 'file');
    assertCode(() => resolveResetJournalPath({ env: {}, gatewayStateDir: realParent }), 'RESET_JOURNAL_STORE_UNAVAILABLE');
});

test('production rejects a journal outside the expected Docker state mount', t => {
    const root = tempDir(t);
    const dockerStateDir = path.join(root, 'sdk-bot-state');
    const otherDir = path.join(root, 'other-state');
    fs.mkdirSync(dockerStateDir);
    fs.mkdirSync(otherDir);
    const mountInfoPath = path.join(root, 'mountinfo');
    fs.writeFileSync(mountInfoPath, mountInfoAt(dockerStateDir));

    assertCode(() => resolveResetJournalPath({
        env: { NODE_ENV: 'production', SDK_RESET_JOURNAL_PATH: path.join(otherDir, '.reset-journal.json') },
        dockerStateDir,
        dockerMode: true,
        mountInfoPath
    }), 'RESET_JOURNAL_STORE_UNAVAILABLE');
});

test('production requires an exact mountpoint for the configured Docker state directory', t => {
    const root = tempDir(t);
    const dockerStateDir = path.join(root, 'sdk bot state');
    fs.mkdirSync(dockerStateDir);
    const mountInfoPath = path.join(root, 'mountinfo');
    const env = {
        NODE_ENV: 'production',
        SDK_RESET_JOURNAL_PATH: path.join(dockerStateDir, '.reset-journal.json')
    };

    fs.writeFileSync(mountInfoPath, mountInfoAt(dockerStateDir, `${dockerStateDir}-similar`));
    assertCode(() => resolveResetJournalPath({ env, dockerStateDir, dockerMode: true, mountInfoPath }), 'RESET_JOURNAL_STORE_UNAVAILABLE');

    const wrongMount = mountInfoAt(dockerStateDir).replace(/^\d+/, '0');
    fs.writeFileSync(mountInfoPath, wrongMount);
    assertCode(() => resolveResetJournalPath({ env, dockerStateDir, dockerMode: true, mountInfoPath }), 'RESET_JOURNAL_STORE_UNAVAILABLE');

    fs.writeFileSync(mountInfoPath, mountInfoAt(dockerStateDir));
    const options = { env, dockerStateDir, dockerMode: true, mountInfoPath };
    assert.equal(resolveResetJournalPath(options), env.SDK_RESET_JOURNAL_PATH);
    const journal = createResolvedResetJournal(options);
    for (const filesystem of ['tmpfs', 'ramfs']) {
        fs.writeFileSync(mountInfoPath, mountInfoAt(dockerStateDir).replace(' - ext4 ', ` - ${filesystem} `));
        assertCode(() => resolveResetJournalPath(options), 'RESET_JOURNAL_STORE_UNAVAILABLE');
        assert.equal(journal.needsRecovery(), true);
    }
    fs.writeFileSync(mountInfoPath, wrongMount);
    assert.equal(journal.needsRecovery(), true);
    assertCode(() => journal.begin('mount-lost'), 'RESET_JOURNAL_STORE_UNAVAILABLE');
});

test('explicit Docker flag enables mount validation when /.dockerenv is unavailable', t => {
    const root = tempDir(t);
    const dockerStateDir = path.join(root, 'docker-state');
    fs.mkdirSync(dockerStateDir);
    const mountInfoPath = path.join(root, 'mountinfo');
    fs.writeFileSync(mountInfoPath, mountInfoAt(dockerStateDir));
    const env = {
        NODE_ENV: 'production',
        SDK_RESET_JOURNAL_DOCKER: '1',
        SDK_RESET_JOURNAL_PATH: path.join(dockerStateDir, '.reset-journal.json')
    };

    assert.equal(resolveResetJournalPath({ env, dockerStateDir, mountInfoPath, fsApi: fsWithoutDockerMarker() }), env.SDK_RESET_JOURNAL_PATH);
});

test('non-Docker production needs a declared host mode and an explicit authorized parent', t => {
    const authorizedParent = tempDir(t);
    const journalPath = path.join(authorizedParent, '.reset-journal.json');
    const env = { NODE_ENV: 'production', SDK_RESET_JOURNAL_PATH: journalPath };
    const fsApi = fsWithoutDockerMarker();

    assertCode(() => resolveResetJournalPath({ env, authorizedParent, fsApi }), 'RESET_JOURNAL_STORE_UNAVAILABLE');
    assertCode(() => resolveResetJournalPath({ env, dockerMode: false, fsApi }), 'RESET_JOURNAL_STORE_UNAVAILABLE');
    assertCode(() => resolveResetJournalPath({
        env: { ...env, SDK_RESET_JOURNAL_DOCKER: '0', SDK_RESET_JOURNAL_PATH: path.join(path.dirname(authorizedParent), '.reset-journal.json') },
        authorizedParent, fsApi
    }), 'RESET_JOURNAL_STORE_UNAVAILABLE');
    assert.equal(resolveResetJournalPath({
        env: { ...env, SDK_RESET_JOURNAL_DOCKER: '0' }, authorizedParent, fsApi, mountInfoPath: '/missing/mountinfo'
    }), journalPath);
});
