// Production callers must resolve and validate the store before constructing
// the dormant journal. This does not connect it to the gateway bootstrap.
const path = require('node:path');
const { resolveResetJournalPath } = require('./resetJournalPaths');
const { createResetJournal } = require('./resetJournal');

function createResolvedResetJournal(options) {
    const filename = resolveResetJournalPath(options);
    return createResetJournal(path.dirname(filename));
}

module.exports = { createResolvedResetJournal };
