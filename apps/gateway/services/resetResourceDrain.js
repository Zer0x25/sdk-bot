// Stop only registered resources; completion is not proof of whole-gateway quiescence.
function registerResetResourceDrain(lifecycle, { pumps, adapters }) {
    const resources = [...pumps.map(resource => () => resource.close()),
        ...adapters.map(resource => () => resource.disconnect())];
    return lifecycle.registerQuiescer(async () => {
        const results = await Promise.allSettled(resources.map(stop => Promise.resolve().then(stop)));
        if (results.some(result => result.status === 'rejected')) {
            throw Object.assign(new Error('No se pudieron detener todos los recursos.'), { code: 'RESET_RESOURCE_DRAIN_FAILED' });
        }
    });
}
module.exports = { registerResetResourceDrain };
