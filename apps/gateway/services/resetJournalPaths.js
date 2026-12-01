'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { GATEWAY_STATE_DIR } = require('../lib/repoPaths');

const JOURNAL_BASENAME = '.reset-journal.json';
const DOCKER_STATE_DIR = '/var/lib/sdk-bot';
const MOUNT_INFO_PATH = '/proc/self/mountinfo';

function fail(code) {
    throw Object.assign(new Error(code), { code });
}

function decodeMountField(value) {
    return value.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
}

function parseMountPoints(mountInfo) {
    const mountPoints = new Set();
    for (const line of String(mountInfo).split('\n')) {
        const separator = line.indexOf(' - ');
        if (separator < 0) continue;
        const fields = line.slice(0, separator).split(' ');
        if (fields.length < 5 || !fields[4].startsWith('/')) continue;
        mountPoints.add(decodeMountField(fields[4]));
    }
    return mountPoints;
}

function assertRealDirectory(directory, fsApi) {
    const absolute = path.resolve(directory);
    const { root } = path.parse(absolute);
    let current = root;

    for (const segment of absolute.slice(root.length).split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        const stat = fsApi.lstatSync(current);
        if (stat.isSymbolicLink() || !stat.isDirectory()) fail('RESET_JOURNAL_STORE_UNAVAILABLE');
    }

    fsApi.accessSync(absolute, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
    return absolute;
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
function resolveResetJournalPath(options = {}) {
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

    let directory;
    try {
        directory = assertRealDirectory(authorizedParent, fsApi);
        if (directory !== path.dirname(candidate)) fail('RESET_JOURNAL_STORE_UNAVAILABLE');
        assertJournalTarget(candidate, fsApi);

        if (production && dockerMode) {
            const mountInfo = fsApi.readFileSync(mountInfoPath, 'utf8');
            if (!parseMountPoints(mountInfo).has(authorizedParent)) {
                fail('RESET_JOURNAL_STORE_UNAVAILABLE');
            }
        }
    } catch (error) {
        if (error.code === 'RESET_JOURNAL_STORE_UNAVAILABLE') throw error;
        fail('RESET_JOURNAL_STORE_UNAVAILABLE');
    }

    // This is a point-in-time check; it cannot prevent component replacement after return.
    return candidate;
}

module.exports = { resolveResetJournalPath };
