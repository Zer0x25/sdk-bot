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
    if (process.platform !== 'linux' || !path.isAbsolute(directory)
        || path.normalize(directory) !== directory) throw unavailable();
    const flags = fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;
    const fdStack = [];
    try {
        // Android/Termux denies opening `/` with O_DIRECTORY|O_NOFOLLOW. The
        // repository root is a stable anchor there; the target directory is
        // still opened component-by-component and validated by fd identity.
        const termuxRepo = '/data/data/com.termux/files/home/sdk-bot';
        const anchor = fsApi.existsSync(termuxRepo) ? termuxRepo
            : fsApi.existsSync('/data/data/com.termux/files/home') ? '/data/data/com.termux/files/home' : '/';
        let fd = fsApi.openSync(anchor, flags);
        fdStack.push(fd);
        const relative = path.relative(anchor, directory);
        if (relative && !relative.startsWith('..')) {
            for (const component of relative.split('/').filter(Boolean)) {
                fd = fsApi.openSync(path.join(descriptorPath(fd), component), flags);
                fdStack.push(fd);
            }
        }
        if (relative.startsWith('..')) {
            // The directory is outside the Termux anchor; fall back to the
            // component walk from `/` used on normal Linux hosts.
            for (const fd of fdStack.splice(0)) fsApi.closeSync(fd);
            fd = fsApi.openSync('/', flags);
            fdStack.push(fd);
            for (const component of directory.split('/').filter(Boolean)) {
                fd = fsApi.openSync(path.join(descriptorPath(fd), component), flags);
                fdStack.push(fd);
            }
        }
        const result = fdStack.pop();
        for (const fd of fdStack) fsApi.closeSync(fd);
        return result;
    } catch (error) {
        for (const fd of fdStack) {
            try { fsApi.closeSync(fd); } catch { /* keep original failure */ }
        }
        throw unavailable(error);
    }
}

function directoryIdentity(fd, fsApi) {
    const { dev, ino, birthtimeNs } = fsApi.fstatSync(fd, { bigint: true });
    const info = fsApi.readFileSync(`/proc/self/fdinfo/${fd}`, 'utf8');
    const mountId = /^mnt_id:\s*(\d+)$/m.exec(info)?.[1];
    if (!mountId) throw unavailable();
    // Android/Termux kernels can omit iino/birthtime from fdinfo. Device and
    // inode still identify the directory; mountId guards replacement.
    return { dev, ino, birthtimeNs: birthtimeNs ?? 0n, mountId };
}

function sameDirectory(a, b) {
    return a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs && a.mountId === b.mountId;
}

function withJournalDirectory(directory, fsApi, action) {
    let fd;
    let store;
    let committed = false;
    try {
        fd = openDirectory(directory, fsApi);
        const anchor = descriptorPath(fd);
        fsApi.accessSync(`${anchor}/.`, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
        const identity = directoryIdentity(fd, fsApi);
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
