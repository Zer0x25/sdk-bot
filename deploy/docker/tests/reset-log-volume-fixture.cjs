const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { acquireGatewayInstance } = require('/fixture/gateway/lib/gatewayInstance');
const { createResolvedResetJournal } = require('/fixture/gateway/services/resolvedResetJournal');
const { createResetLifecycle } = require('/fixture/gateway/services/resetLifecycle');
const { createResetCoordinator } = require('/fixture/gateway/services/resetCoordinator');
const { createResetWipeBridge } = require('/fixture/gateway/services/resetWipeBridge');
const { createGatewayLogWriter, isGatewayLogFile } = require('/fixture/gateway/services/resetLogWriter');

const stateRoot = '/var/lib/sdk-bot';
const gatewayLogsRoot = '/app/gateway/logs';
const gatewayLock = path.join(stateRoot, '.gateway.lock');
const journal = createResolvedResetJournal();
const contacts = path.join(stateRoot, 'contacts.json');
const brainRoot = '/tmp/fixture-brain';
const logs = file => path.join(gatewayLogsRoot, file);
const state = file => path.join(stateRoot, file);
const targetNames = () => fs.readdirSync(gatewayLogsRoot).filter(isGatewayLogFile).sort();
const [scenario, resetId] = process.argv.slice(2);

function inspectPartialWipe() {
    assert.equal(journal.needsRecovery(), true);
    assert.equal(journal.canFinalize(), false);
    assert.equal(journal.read().resetId, resetId);
    assert.equal(journal.read().phase, 'wiping');
    assert.equal(journal.read().purged, true);
    assert.equal(fs.existsSync(contacts), false);
    assert.equal(fs.readFileSync(logs('gateway.1.log'), 'utf8'), 'replacement');
    assert.equal(fs.readFileSync(logs('gateway.1.log.saved'), 'utf8'), 'rotation');
    assert.equal(fs.readFileSync(logs('gateway.log'), 'utf8'), 'legacy log');
    assert.equal(fs.readFileSync(logs('panel.log'), 'utf8'), 'unrelated');
    assert.equal(fs.readFileSync(state('keep'), 'utf8'), 'state canary');
}

async function run() {
    if (scenario === 'recreate') return inspectPartialWipe();
    fs.mkdirSync(gatewayLogsRoot, { recursive: true, mode: 0o700 });
    fs.mkdirSync(brainRoot, { mode: 0o700 });
    fs.writeFileSync(contacts, 'contacts');
    fs.writeFileSync(state('keep'), 'state canary');
    fs.writeFileSync(logs('gateway.1.log'), 'rotation');
    fs.writeFileSync(logs('gateway.log'), 'legacy log');
    fs.writeFileSync(logs('panel.log'), 'unrelated');
    fs.mkdirSync(logs('unrelated'));
    fs.symlinkSync(logs('panel.log'), logs('unrelated/shortcut'));

    const instance = await acquireGatewayInstance(gatewayLock, { allowRestart: false, createParent: false });
    const { logger, cat, logWriter } = require('/fixture/gateway/services/logger');
    const existingChild = cat('fixture');
    let controller = logWriter;
    if (scenario === 'failed-close') {
        const failingTransport = Object.assign(new EventEmitter(), {
            writable: true, ready: true, ref() {},
            flush(done) { done(Error('fixture flush error')); },
            end() { assert.fail('failed flush must not end normally'); }
        });
        controller = createGatewayLogWriter(gatewayLogsRoot, failingTransport).control;
    }
    // docker cp can preserve the host owner on rootless engines.
    for (const file of ['/fixture-bin', '/fixture-bin/swap', '/fixture-bin/wipe']) {
        fs.chownSync(file, process.geteuid(), process.getegid());
    }
    const helperPath = scenario === 'substitute' ? '/fixture-bin/swap' : '/fixture-bin/wipe';
    const inventory = { env: process.env, gatewayRoot: stateRoot, stateRoot, gatewayLogsRoot, gatewayLock, brainRoot,
        brainMemory: path.join(brainRoot, 'memory.db'), brainProviders: path.join(brainRoot, 'providers.json'),
        brainLock: path.join(brainRoot, '.lock') };
    const bridge = createResetWipeBridge({ journal, instance, inventory, helperPath, logWriter: controller });
    assert.equal(createResetWipeBridge({ journal, instance, inventory, helperPath, logWriter: {} }).preflight(resetId), false);
    let purges = 0;
    const coordinator = createResetCoordinator({
        ...bridge, journal, lifecycle: createResetLifecycle(),
        purge(id) {
            purges++;
            return { resetId: id, epoch: 1, cleared: { messages: 0, generations: 0 },
                checkpoint: { busy: false }, providers: { policy: 'preserve', reset: false } };
        },
        async closeResources() {
            assert.equal(journal.read().phase, 'closing');
            if (scenario === 'active-writer') return;
            if (scenario !== 'substitute') existingChild.info('last buffered log');
            const close = controller.close();
            assert.equal(controller.close(), close);
            await close;
            if (scenario === 'success') {
                assert.match(fs.readFileSync(logs('gateway.1.log'), 'utf8'), /last buffered log/);
            }
        }
    });
    const outcome = await coordinator.run(resetId);
    if (scenario === 'missing' || scenario === 'tmpfs') {
        assert.equal(outcome.code, 'RESET_WIPE_UNAVAILABLE');
        assert.equal(purges, 0);
        assert.equal(journal.read(), null);
    } else if (scenario === 'failed-close') {
        assert.equal(outcome.code, 'RESET_POST_PURGE_FAILED');
        assert.equal(purges, 1);
        assert.equal(journal.read().phase, 'closing');
        assert.equal(journal.canFinalize(), false);
    } else if (scenario === 'active-writer') {
        assert.equal(outcome.code, 'RESET_PARTIAL');
        assert.deepEqual(outcome.report.deleted, []);
        assert.equal(journal.read().phase, 'wiping');
    } else if (scenario === 'substitute') {
        assert.equal(outcome.code, 'RESET_PARTIAL');
        assert.deepEqual(outcome.report.deleted, ['contacts.json']);
        inspectPartialWipe();
        fs.writeSync(1, 'partial wipe confirmed\n');
        process.kill(process.pid, 'SIGKILL');
    } else {
        assert.equal(outcome.code, 'RESET_RESTART_PENDING');
        assert.deepEqual(outcome.report.deleted, ['contacts.json', 'gateway.1.log', 'gateway.log']);
        assert.deepEqual(targetNames(), []);
        logger.info('late parent log');
        existingChild.info('late child log');
        cat('new').info('late new child log');
        await new Promise((resolve, reject) => logger.flush(error => error ? reject(error) : resolve()));
        await nextTurn();
        assert.deepEqual(targetNames(), []);
        assert.equal(fs.existsSync(contacts), false);
        assert.equal(journal.canFinalize(), true);
    }
    if (scenario !== 'success') {
        assert.equal(fs.readFileSync(contacts, 'utf8'), 'contacts');
        assert.equal(fs.readFileSync(logs('gateway.log'), 'utf8'), 'legacy log');
        await logWriter.close();
    }
    assert.equal(fs.readFileSync(state('keep'), 'utf8'), 'state canary');
    assert.equal(fs.readFileSync(logs('panel.log'), 'utf8'), 'unrelated');
    assert.equal(fs.readFileSync(logs('unrelated/shortcut'), 'utf8'), 'unrelated');
    assert.equal(fs.existsSync(logs('.reset-wipe')), false);
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
