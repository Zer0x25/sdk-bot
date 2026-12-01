// Resolve and validate the store before constructing the journal.
const path = require('node:path');
const { resolveResetJournalStore } = require('./resetJournalPaths');
const { createResetJournal } = require('./resetJournal');

function createResolvedResetJournal(options) {
    const store = resolveResetJournalStore(options);
    return createResetJournal(path.dirname(store.filename), store);
}

module.exports = { createResolvedResetJournal };
