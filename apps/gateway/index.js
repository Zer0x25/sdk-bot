const path = require('node:path');
const { GATEWAY_STATE_DIR, gatewayStatePath } = require('./lib/repoPaths');
const { acquireGatewayInstance } = require('./lib/gatewayInstance');
const { createResolvedResetJournal } = require('./services/resolvedResetJournal');
const { createResetLifecycle } = require('./services/resetLifecycle');

let runtime;
module.exports.getAdapter = channel => runtime?.getAdapter(channel) ?? null;

function recover(code, record) {
    if (process.env.SDK_DEBUG_JOURNAL) console.error('RECOVER_CALLED', code, 'record=', record, new Error('trace').stack);
    const lifecycle = createResetLifecycle({ recovery: true });
    require('./services/resetRecoveryServer').startResetRecoveryServer(lifecycle, code, record);
}

async function bootstrap() {
    let journal;
    let instance;
    let journalError;
    try {
        journal = createResolvedResetJournal({ authorizedParent: GATEWAY_STATE_DIR });
    } catch (error) {
        if (process.env.SDK_DEBUG_JOURNAL) console.error('BOOTSTRAP_JOURNAL_FAIL', error?.stack || error, 'cause=', error?.cause?.stack || error?.cause);
        journalError = error.code === 'RESET_JOURNAL_UNCONFIGURED'
            ? 'RESET_JOURNAL_UNCONFIGURED' : 'RESET_JOURNAL_STORE_UNAVAILABLE';
    }

    try {
        const lock = gatewayStatePath('SDK_GATEWAY_LOCK_PATH');
        instance = await acquireGatewayInstance(path.resolve(lock), {
            allowRestart: Boolean(journal) && process.argv.includes('--restart'),
            createParent: Boolean(journal),
            entryFile: __filename
        });
    } catch (error) {
        if (process.env.SDK_DEBUG_JOURNAL) console.error('BOOTSTRAP_LOCK_FAIL', error?.stack || error, 'cause=', error?.cause?.stack || error?.cause);
        if (error.code === 'GATEWAY_ALREADY_RUNNING') {
            console.error('GATEWAY_ALREADY_RUNNING');
            process.exitCode = 1;
            return;
        }
        // An unavailable store may also make the PID lock unwritable. The
        // listener alone can report recovery, with no runtime or admitted work.
        return recover(journalError ?? 'GATEWAY_LOCK_UNAVAILABLE');
    }
    if (journalError) return recover(journalError);

    let { record, locked } = journal.inspect();
    if (process.env.SDK_DEBUG_JOURNAL) console.error('JOURNAL_INSPECT', record, locked);
    if (!locked && record?.phase === 'restart_pending') {
        try { journal.finalize(record.resetId); }
        catch (error) { if (process.env.SDK_DEBUG_JOURNAL) console.error('FINALIZE_FAIL', error?.stack || error); return recover('RESET_RECOVERY_REQUIRED', record); }
        ({ record, locked } = journal.inspect());
    }
    if (locked || record !== null) return recover(record?.code ?? 'RESET_RECOVERY_REQUIRED', record);

    runtime = require('./runtime');
    runtime.start(journal, instance);
}

if (require.main === module) {
    bootstrap().catch(() => {
        console.error('GATEWAY_BOOTSTRAP_FAILED');
        process.exit(1);
    });
}
