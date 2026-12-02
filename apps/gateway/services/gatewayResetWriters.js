const { stopForReset: stopContacts } = require('./contactSyncQueue');
const { stopForReset: stopHistory } = require('./messageSyncQueue');
const { stopForReset: stopSaves } = require('./db');
const { stopForReset: stopReplay } = require('./messageQueue');
const { stopForReset: stopBroadcasts } = require('./broadcastService');

function registerGatewayResetWriters(lifecycle) {
    for (const stop of [stopContacts, stopHistory, stopSaves, stopReplay, stopBroadcasts]) {
        lifecycle.registerQuiescer(stop);
    }
}

function registerGatewayResetRetention(lifecycle, retention) {
    lifecycle.registerQuiescer(() => retention.close());
}

module.exports = { registerGatewayResetWriters, registerGatewayResetRetention };
