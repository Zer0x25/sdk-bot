function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function validCount(value) { return Number.isSafeInteger(value) && value >= 0; }

// Persist only the primitive receipt fields needed to prove the Brain purge.
// Provider names, paths, response text, checkpoint details and other payloads
// are deliberately excluded from the journal.
function sanitizeMemoryReceipt(value, resetId) {
    if (!isPlainObject(value) || value.resetId !== resetId || !validCount(value.epoch) || value.epoch < 1
        || !isPlainObject(value.cleared) || !validCount(value.cleared.messages) || !validCount(value.cleared.generations)
        || !isPlainObject(value.checkpoint) || value.checkpoint.busy !== false
        || !isPlainObject(value.providers) || value.providers.policy !== 'preserve' || value.providers.reset !== false) {
        throw Object.assign(new Error('RESET_BRAIN_RECEIPT_INVALID'), { code: 'RESET_BRAIN_RECEIPT_INVALID' });
    }
    return {
        resetId,
        epoch: value.epoch,
        cleared: { messages: value.cleared.messages, generations: value.cleared.generations },
        checkpoint: { busy: false },
        providers: { policy: 'preserve', reset: false }
    };
}

module.exports = { isPlainObject, validCount, sanitizeMemoryReceipt };
