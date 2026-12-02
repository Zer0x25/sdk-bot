const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createResetRestartDispatcher } = require('../services/resetRestartDispatcher');

test('el dispatcher solo programa una vez un RESET_RESTART_PENDING completo', () => {
    let restarts = 0;
    const dispatch = createResetRestartDispatcher(() => { restarts++; });

    assert.equal(dispatch({ success: false, code: 'RESET_PARTIAL' }), false);
    assert.equal(dispatch({ success: true, code: 'RESET_PARTIAL' }), false);
    assert.equal(dispatch({ success: true, code: 'RESET_RESTART_PENDING' }), true);
    assert.equal(dispatch({ success: true, code: 'RESET_RESTART_PENDING' }), false);
    assert.equal(restarts, 1);
});

test('si el envío de reinicio falla sincrónicamente, el dispatcher permite reintentar', () => {
    let attempts = 0;
    const dispatch = createResetRestartDispatcher(() => {
        attempts++;
        if (attempts === 1) throw Error('fixture');
    });
    const completed = { success: true, code: 'RESET_RESTART_PENDING' };

    assert.throws(() => dispatch(completed), /fixture/);
    assert.equal(dispatch(completed), true);
    assert.equal(attempts, 2);
});
