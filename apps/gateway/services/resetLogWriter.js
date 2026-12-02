const fs = require('node:fs');
const { sameDirectory, withJournalDirectory } = require('./resetJournalDirectory');

const GATEWAY_LOG_FILE = 'gateway.log';
const writers = new WeakMap();

function isGatewayLogFile(name) {
    // pino-roll appends the number before the extension in this configuration.
    return name === GATEWAY_LOG_FILE || /^gateway\.[1-9]\d*\.log$/.test(name);
}

function createGatewayLogWriter(directory, transport) {
    let identity;
    if (directory && process.platform === 'linux') {
        try {
            identity = withJournalDirectory(directory, fs, root => root.identity);
        } catch {
            // Keep normal logging behavior for local layouts unsupported by reset.
        }
    }
    let closing;
    let closed = false;
    const sink = {
        write(line) {
            if (!closing) return transport.write(line);
        },
        flush(callback) {
            if (!closing) transport.flush(callback);
            else if (callback) closing.then(() => callback(), callback);
        }
    };
    const control = Object.freeze({
        close() {
            if (closing) return closing;
            closing = Promise.resolve().then(() => new Promise((resolve, reject) => {
                let failed = false;
                const fail = () => {
                    failed = true;
                    reject(new Error('RESET_LOG_WRITER_CLOSE_FAILED'));
                };
                if (!transport.writable) {
                    fail();
                    return;
                }
                transport.on('error', fail);
                transport.once('close', () => {
                    transport.off('error', fail);
                    if (failed || !transport.writableFinished || transport.writableErrored) return fail();
                    closed = true;
                    resolve();
                });
                const drain = () => {
                    transport.ref();
                    transport.flush(error => {
                        if (error) return fail();
                        transport.end();
                    });
                };
                // Pino unrefs the worker on ready. Ref it again before awaiting
                // the flush acknowledgement and the worker's terminal close.
                transport.ref();
                if (transport.ready) drain();
                else transport.once('ready', drain);
            }));
            return closing;
        }
    });
    if (identity) {
        writers.set(control, (root, expectedIdentity, requireClosed) =>
            root === directory && sameDirectory(identity, expectedIdentity)
            && (requireClosed ? closed && !transport.writableErrored : !closing && transport.writable));
    }
    return { sink, control };
}

function verifyGatewayLogWriter(control, root, identity, requireClosed) {
    return writers.get(control)?.(root, identity, requireClosed) === true;
}

module.exports = { createGatewayLogWriter, GATEWAY_LOG_FILE, isGatewayLogFile, verifyGatewayLogWriter };
