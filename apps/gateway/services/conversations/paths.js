// @ts-check
const path = require('node:path');
const { gatewayStatePath } = require('../../lib/repoPaths');

function databasePath() {
    return path.resolve(gatewayStatePath('SDK_CONVERSATIONS_DB_PATH'));
}
function attachmentDirectory() {
    return path.resolve(gatewayStatePath('SDK_ATTACHMENT_DIR'));
}
function statePaths() {
    const db = databasePath();
    return [db, `${db}-wal`, `${db}-shm`];
}
module.exports = { databasePath, attachmentDirectory, statePaths };
