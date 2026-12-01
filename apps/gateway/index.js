const path = require('node:path');
const { GATEWAY_STATE_DIR } = require('./lib/repoPaths');
const { acquireGatewayInstance } = require('./lib/gatewayInstance');
const { createResolvedResetJournal } = require('./services/resolvedResetJournal');
const { createResetLifecycle } = require('./services/resetLifecycle');

let runtime;
module.exports.getAdapter = channel => runtime?.getAdapter(channel) ?? null;

function recover(code, record) {
    const lifecycle = createResetLifecycle({ recovery: true });
    console.error(JSON.stringify({
        status: lifecycle.phase,
        ready: false,
        code,
        phase: record?.phase ?? null,
        resetId: record?.resetId ?? null,
        purged: record?.purged ?? null
    }));
    require('./services/resetRecoveryServer').startResetRecoveryServer(lifecycle, code);
}

async function bootstrap() {
    let journal;
    let journalError;
    try {
        journal = createResolvedResetJournal({ authorizedParent: GATEWAY_STATE_DIR });
    } catch (error) {
        journalError = error.code === 'RESET_JOURNAL_UNCONFIGURED'
            ? 'RESET_JOURNAL_UNCONFIGURED' : 'RESET_JOURNAL_STORE_UNAVAILABLE';
    }

    try {
        const lock = process.env.SDK_GATEWAY_LOCK_PATH || path.join(GATEWAY_STATE_DIR, '.gateway.lock');
        await acquireGatewayInstance(path.resolve(lock), {
            allowRestart: Boolean(journal) && process.argv.includes('--restart'),
            createParent: Boolean(journal),
            entryFile: __filename
        });
    } catch (error) {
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
    if (!locked && record?.phase === 'restart_pending') {
        try { journal.finalize(record.resetId); }
        catch { return recover('RESET_RECOVERY_REQUIRED', record); }
        ({ record, locked } = journal.inspect());
    }
    if (locked || record !== null) return recover(record?.code ?? 'RESET_RECOVERY_REQUIRED', record);

    runtime = require('./runtime');
    runtime.start();
}

if (require.main === module) {
    bootstrap().catch(() => {
        console.error('GATEWAY_BOOTSTRAP_FAILED');
        process.exit(1);
    });
}
