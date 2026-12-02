'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { withJournalDirectory } = require('./resetJournalDirectory');
const { GATEWAY_STATE_DIR } = require('../lib/repoPaths');

const JOURNAL_BASENAME = '.reset-journal.json';
const DOCKER_STATE_DIR = '/var/lib/sdk-bot';
const MOUNT_INFO_PATH = '/proc/self/mountinfo';
const VOLATILE_FILESYSTEMS = new Set(['tmpfs', 'ramfs']);

function fail(code) {
    throw Object.assign(new Error(code), { code });
}

function decodeMountField(value) {
    return value.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
}

function parseMountPoints(mountInfo) {
    const mountPoints = new Map();
    for (const line of String(mountInfo).split('\n')) {
        const separator = line.indexOf(' - ');
        if (separator < 0) continue;
        const fields = line.slice(0, separator).split(' ');
        const filesystem = line.slice(separator + 3).split(' ')[0];
        if (fields.length < 5 || !fields[4].startsWith('/') || !filesystem || VOLATILE_FILESYSTEMS.has(filesystem)) continue;
        mountPoints.set(fields[0], decodeMountField(fields[4]));
    }
    return mountPoints;
}

function isPersistentMount(directory, mountId, fsApi = fs, mountInfoPath = MOUNT_INFO_PATH) {
    return parseMountPoints(fsApi.readFileSync(mountInfoPath, 'utf8')).get(mountId) === directory;
}

function assertJournalTarget(filePath, fsApi) {
    try {
        const stat = fsApi.lstatSync(filePath);
        if (stat.isSymbolicLink() || !stat.isFile()) fail('RESET_JOURNAL_STORE_UNAVAILABLE');
    } catch (error) {
        if (error.code === 'ENOENT') return;
        if (error.code === 'RESET_JOURNAL_STORE_UNAVAILABLE') throw error;
        fail('RESET_JOURNAL_STORE_UNAVAILABLE');
    }
}

function detectDocker(fsApi) {
    try { return fsApi.existsSync('/.dockerenv'); } catch { return false; }
}

function declaredDockerMode(options, env, fsApi) {
    const declarations = [options.dockerMode, env.SDK_RESET_JOURNAL_DOCKER];
    const saysDocker = declarations.some(value => value === true || value === '1');
    const saysHost = declarations.some(value => value === false || value === '0');
    // A marker or explicit docker declaration always requires the Docker mount.
    if (detectDocker(fsApi) || saysDocker) return true;
    return saysHost ? false : undefined;
}

/**
 * Resolves the journal file only after validating its fixed parent and storage.
 *
 * Non-Docker production callers must pass an explicit authorizedParent and
 * declare dockerMode: false (or SDK_RESET_JOURNAL_DOCKER=0). Docker can be
 * detected with /.dockerenv or declared with dockerMode: true / the matching
 * environment flag when that marker is unavailable.
 */
function resolveResetJournalStore(options = {}) {
    const {
        env = process.env,
        gatewayStateDir = GATEWAY_STATE_DIR,
        dockerStateDir = DOCKER_STATE_DIR,
        authorizedParent: configuredAuthorizedParent,
        mountInfoPath = MOUNT_INFO_PATH,
        fsApi = fs
    } = options;

    const production = env.NODE_ENV === 'production';
    const configuredPath = env.SDK_RESET_JOURNAL_PATH;
    if (production && (typeof configuredPath !== 'string' || configuredPath.trim() === '')) {
        fail('RESET_JOURNAL_UNCONFIGURED');
    }

    const dockerMode = production ? declaredDockerMode(options, env, fsApi) : false;
    if (production && dockerMode === undefined) fail('RESET_JOURNAL_STORE_UNAVAILABLE');

    let authorizedParent;
    if (!production) {
        authorizedParent = path.resolve(gatewayStateDir);
    } else if (dockerMode) {
        authorizedParent = path.resolve(dockerStateDir);
    } else {
        if (typeof configuredAuthorizedParent !== 'string'
            || !path.isAbsolute(configuredAuthorizedParent)
            || path.normalize(configuredAuthorizedParent) !== configuredAuthorizedParent) {
            fail('RESET_JOURNAL_STORE_UNAVAILABLE');
        }
        authorizedParent = configuredAuthorizedParent;
    }

    const candidate = configuredPath === undefined
        ? path.join(authorizedParent, JOURNAL_BASENAME)
        : configuredPath;

    if (typeof candidate !== 'string' || !path.isAbsolute(candidate)
        || path.normalize(candidate) !== candidate
        || path.basename(candidate) !== JOURNAL_BASENAME
        || path.dirname(candidate) !== authorizedParent) {
        fail('RESET_JOURNAL_STORE_UNAVAILABLE');
    }

    function validateMount(store) {
        if (production && dockerMode) {
            try {
                if (!isPersistentMount(authorizedParent, store.identity.mountId, fsApi, mountInfoPath)) {
                    fail('RESET_JOURNAL_STORE_UNAVAILABLE');
                }
            } catch {
                fail('RESET_JOURNAL_STORE_UNAVAILABLE');
            }
        }
    }

    return withJournalDirectory(authorizedParent, fsApi, store => {
        validateMount(store);
        assertJournalTarget(store.entry(JOURNAL_BASENAME), fsApi);
        store.assertCurrent();
        return { filename: candidate, identity: store.identity, validateMount, fsApi };
    });
}

function resolveResetJournalPath(options) {
    return resolveResetJournalStore(options).filename;
}

module.exports = { isPersistentMount, resolveResetJournalPath, resolveResetJournalStore };
