// Production callers must resolve and validate the store before constructing
// the dormant journal. This does not connect it to the gateway bootstrap.
const path = require('node:path');
const { resolveResetJournalStore } = require('./resetJournalPaths');
const { createResetJournal } = require('./resetJournal');

function createResolvedResetJournal(options) {
    const store = resolveResetJournalStore(options);
    return createResetJournal(path.dirname(store.filename), store);
}

module.exports = { createResolvedResetJournal };
