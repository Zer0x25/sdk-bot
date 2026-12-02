async function closeGatewayResetResources({ adapters, pumps, retention, attachments, archive }) {
    // Stop producers before closing the stores they use. A rejected close
    // still leaves the remaining resources to be closed in the same order.
    const closeSteps = [
        ...Array.from(adapters, adapter => () => adapter.disconnect()),
        ...pumps.map(pump => () => pump?.close()),
        () => retention.close(),
        () => attachments.close(),
        () => archive.close(),
    ];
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
