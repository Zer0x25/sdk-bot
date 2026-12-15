'use strict';
// Prepara el lock solo cuando podemos demostrar que su dueño ya no puede usarlo.
const fs = require('fs');
const net = require('net');
const path = require('path');

function isPidAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        if (error.code === 'ESRCH') return false;
        // EPERM también significa que existe un proceso con ese PID.
        if (error.code === 'EPERM') return true;
        throw error;
    }
}

async function assertPortsFree(ports, lock) {
    for (const port of ports) {
        await new Promise((resolve, reject) => {
            const server = net.createServer();
            server.once('error', () => reject(new Error(`Puerto ${port} ocupado; no se modifica ${lock}`)));
            server.listen(port, '127.0.0.1', () => server.close(resolve));
        });
    }
}

async function prepare({ lock, marker, bootId, ownerPid, ports }) {
    const read = file => { try { return fs.readFileSync(file, 'utf8').trim(); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } };
    let existing = read(lock);
    const previousRaw = read(marker);
    let previous;
    try { previous = JSON.parse(previousRaw); } catch { previous = null; }
    const validOwner = previous
        && /^[0-9a-f-]{36}$/i.test(previous.bootId)
        && Number.isSafeInteger(previous.pid)
        && previous.pid > 1
        && String(previous.pid) === existing;
    const previousBoot = validOwner && previous.bootId !== bootId;
    const deadOwner = validOwner && previous.bootId === bootId && !isPidAlive(previous.pid);

    if (existing && (previousBoot || deadOwner)) {
        // El PID anterior puede pertenecer ahora a otra aplicación. Nunca se le envía señal.
        // En el mismo arranque exigimos además que el PID no exista. En otro
        // arranque puede haberse reutilizado, así que la barrera son los puertos.
        await assertPortsFree(ports, lock);
        if (read(lock) !== existing) throw new Error(`El lock ${lock} cambió durante la comprobación`);
        if (read(marker) !== previousRaw) throw new Error(`El marcador ${marker} cambió durante la comprobación`);
        if (deadOwner && isPidAlive(previous.pid)) throw new Error(`El PID ${previous.pid} reapareció; no se modifica ${lock}`);
        fs.unlinkSync(lock);
        existing = '';
        console.log(`Lock obsoleto retirado tras comprobar PID y puertos: ${path.basename(lock)}`);
    }
    if (!existing) {
        fs.mkdirSync(path.dirname(marker), { recursive: true, mode: 0o700 });
        const temp = `${marker}.${ownerPid}.tmp`;
        fs.writeFileSync(temp, JSON.stringify({ bootId, pid: ownerPid }), { mode: 0o600 });
        fs.renameSync(temp, marker);
    }
}

if (require.main === module) {
    const [lock, marker, ownerPid, ...ports] = process.argv.slice(2);
    const bootId = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    if (!bootId || !lock || !marker || !Number(ownerPid)) throw new Error('Datos del lock incompletos');
    prepare({ lock, marker, bootId, ownerPid: Number(ownerPid), ports: ports.map(Number) })
        .catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { prepare };
