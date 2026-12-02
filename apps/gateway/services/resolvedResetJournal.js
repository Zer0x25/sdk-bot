// Resolve and validate the store before constructing the journal.
const path = require('node:path');
const { resolveResetJournalStore } = require('./resetJournalPaths');
const { createResetJournal } = require('./resetJournal');

const stores = new WeakMap();

function createResolvedResetJournal(options) {
    const store = resolveResetJournalStore(options);
    const journal = createResetJournal(path.dirname(store.filename), store);
    stores.set(journal, store);
    return journal;
}

function getResolvedResetJournalStore(journal) {
    return stores.get(journal);
}

module.exports = { createResolvedResetJournal, getResolvedResetJournalStore };
