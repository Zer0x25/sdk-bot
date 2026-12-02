async function closeGatewayResetResources({ adapters, pumps, retention, attachments, archive, logWriter }) {
    // Stop producers before closing the stores they use. A rejected close
    // still leaves the remaining resources to be closed in the same order.
    const closeSteps = [
        ...Array.from(adapters, adapter => () => adapter.disconnect()),
        ...pumps.map(pump => () => pump?.close()),
        () => retention.close(),
        () => attachments.close(),
        () => archive.close(),
    ];
    // The log transport is the final writer into the gateway logs inventory.
    // Close it only after every producer and store has stopped, and before the
    // wipe bridge verifies that the log tree is safe to remove.
    if (logWriter) closeSteps.push(() => logWriter.close());
    let failed = false;
    for (const close of closeSteps) {
        try { await close(); }
        catch { failed = true; }
    }
    if (failed) {
        throw Object.assign(new Error('No se pudieron cerrar todos los recursos.'), { code: 'RESET_CLOSE_FAILED' });
    }
}

module.exports = { closeGatewayResetResources };
