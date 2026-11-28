'use strict';
// Prepara el lock solo cuando podemos demostrar que pertenece a otro arranque.
const fs = require('fs');
const net = require('net');
const path = require('path');

async function prepare({ lock, marker, bootId, ownerPid, ports }) {
    const read = file => { try { return fs.readFileSync(file, 'utf8').trim(); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } };
    let existing = read(lock);
    let previous;
    try { previous = JSON.parse(read(marker)); } catch { previous = null; }
    if (existing && previous && /^[0-9a-f-]{36}$/i.test(previous.bootId) && Number.isSafeInteger(previous.pid) && previous.pid > 1 && previous.bootId !== bootId && String(previous.pid) === existing) {
        // El PID anterior puede pertenecer ahora a otra aplicación. Nunca se le envía señal.
        for (const port of ports) await new Promise((resolve, reject) => {
            const server = net.createServer();
            server.once('error', () => reject(new Error(`Puerto ${port} ocupado; no se modifica ${lock}`)));
            server.listen(port, '127.0.0.1', () => server.close(resolve));
        });
        if (read(lock) !== existing) throw new Error(`El lock ${lock} cambió durante la comprobación`);
        fs.unlinkSync(lock);
        existing = '';
        console.log(`Lock de un arranque anterior retirado: ${path.basename(lock)}`);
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
