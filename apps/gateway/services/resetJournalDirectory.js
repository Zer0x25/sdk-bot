const fs = require('node:fs');
const path = require('node:path');

function unavailable(cause) {
    return Object.assign(new Error('RESET_JOURNAL_STORE_UNAVAILABLE', { cause }),
        { code: 'RESET_JOURNAL_STORE_UNAVAILABLE' });
}

function descriptorPath(fd) {
    return `/proc/self/fd/${fd}`;
}

// Walk each component relative to an open directory. O_NOFOLLOW applies to
// the component being opened, including components above the state directory.
function openDirectory(directory, fsApi = fs) {
    if (!['linux', 'android'].includes(process.platform) || !path.isAbsolute(directory)
        || path.normalize(directory) !== directory) throw unavailable();
    const flags = fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;
    const fdStack = [];
    const close = fd => { try { fsApi.closeSync(fd); } catch { /* best effort */ } };
    if (process.env.SDK_DEBUG_JOURNAL) console.error('JOURNAL_FLAGS', flags, 'anchor_exists', fsApi.existsSync('/data/data/com.termux/files/home/sdk-bot'));
    try {
        // Android/Termux denies opening `/` with O_DIRECTORY|O_NOFOLLOW. Prefer
        // the repository root as anchor there; other directories fall back to
        // the normal component walk from `/`.
        const termuxRepo = '/data/data/com.termux/files/home/sdk-bot';
        const anchor = fsApi.existsSync(termuxRepo) ? termuxRepo : '/';
        const relative = path.relative(anchor, directory);
        if (!relative.startsWith('..')) {
            if (process.env.SDK_DEBUG_JOURNAL) console.error('JOURNAL_WALK', anchor, relative);
            let fd = fsApi.openSync(anchor, flags);
            fdStack.push(fd);
            for (const component of relative.split('/').filter(Boolean)) {
                fd = fsApi.openSync(path.join(descriptorPath(fd), component), flags);
                fdStack.push(fd);
            }
        } else {
            let fd = fsApi.openSync('/', flags);
            fdStack.push(fd);
            for (const component of directory.split('/').filter(Boolean)) {
                fd = fsApi.openSync(path.join(descriptorPath(fd), component), flags);
                fdStack.push(fd);
            }
        }
        const result = fdStack.pop();
        for (const fd of fdStack) close(fd);
        if (process.env.SDK_DEBUG_JOURNAL) console.error('JOURNAL_OPEN_DIR_OK', directory, result);
        return result;
    } catch (error) {
        if (process.env.SDK_DEBUG_JOURNAL) console.error('JOURNAL_OPEN_DIR_FAIL', directory, error?.stack || error);
        for (const fd of fdStack) close(fd);
        throw unavailable(error);
    }
}

function directoryIdentity(fd, fsApi) {
    const { dev, ino, birthtimeNs } = fsApi.fstatSync(fd, { bigint: true });
    const info = fsApi.readFileSync(`/proc/self/fdinfo/${fd}`, 'utf8');
    const mountId = /^mnt_id:\s*(\d+)$/m.exec(info)?.[1];
    if (!mountId) {
        if (process.env.SDK_DEBUG_JOURNAL) console.error('JOURNAL_NO_MNT_ID', fsApi.readFileSync(`/proc/self/fdinfo/${fd}`, 'utf8'));
        throw unavailable();
    }
    // Android/Termux kernels can omit iino/birthtime from fdinfo. Device and
    // inode still identify the directory; mountId guards replacement.
    return { dev, ino, birthtimeNs: birthtimeNs ?? 0n, mountId };
}

function sameDirectory(a, b) {
    // Android/Termux birthtime is not stable across opens; device, inode and
    // mount id identify the directory there.
    const birth = process.platform === 'android' ? true : a.birthtimeNs === b.birthtimeNs;
    return a.dev === b.dev && a.ino === b.ino && birth && a.mountId === b.mountId;
}

function withJournalDirectory(directory, fsApi, action) {
    let fd;
    let store;
    let committed = false;
    try {
        fd = openDirectory(directory, fsApi);
        if (process.env.SDK_DEBUG_JOURNAL) console.error('JOURNAL_FD', fd);
        const anchor = descriptorPath(fd);
        const identity = directoryIdentity(fd, fsApi);
        if (process.env.SDK_DEBUG_JOURNAL) console.error('JOURNAL_IDENTITY', identity);
        try {
            fsApi.accessSync(`${anchor}/.`, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
            if (process.env.SDK_DEBUG_JOURNAL) console.error('JOURNAL_ACCESS_OK');
        } catch (error) {
            if (process.platform !== 'android') throw error;
            // Android can deny access(2) on /proc/self/fd; the directory fd was
            // opened read-only and fdinfo remains readable.
            fsApi.readFileSync(`/proc/self/fdinfo/${fd}`, 'utf8');
        }
        store = {
            fd,
            identity,
            entry: name => path.join(anchor, name),
            commit(change) {
                change();
                committed = true;
            },
            assertCurrent() {
                let check;
                try {
                    check = openDirectory(directory, fsApi);
                    if (!sameDirectory(identity, directoryIdentity(check, fsApi))) throw unavailable();
                } catch (error) {
                    throw unavailable(error);
                } finally {
                    if (check !== undefined) fsApi.closeSync(check);
                }
            }
        };
    } catch (error) {
        if (process.env.SDK_DEBUG_JOURNAL) console.error('JOURNAL_WITH_DIR_FAIL', directory, error?.stack || error, 'cause=', error?.cause?.stack || error?.cause);
        if (fd !== undefined) fsApi.closeSync(fd);
        throw unavailable(error);
    }
    let result;
    let closeError;
    try { result = action(store); }
    finally {
        try { fsApi.closeSync(fd); }
        catch (error) { closeError = error; }
    }
    // A cleanup failure on the read-only descriptor cannot undo a mutation
    // already synchronized and committed by the caller.
    if (closeError && !committed) throw closeError;
    return result;
}

module.exports = { openDirectory, sameDirectory, unavailable, withJournalDirectory };
