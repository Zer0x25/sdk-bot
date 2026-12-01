// No portable race-resistant recursive deletion exists in the current JS layer.
// Keep all configured state and locks intact until a reviewed primitive exists.
function failClosedResetWipe() {
    throw Object.assign(new Error('Borrado de fábrica no disponible de forma segura.'), { code: 'RESET_WIPE_UNAVAILABLE' });
}
module.exports = { failClosedResetWipe };
