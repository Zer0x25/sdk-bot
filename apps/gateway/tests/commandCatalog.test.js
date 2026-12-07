process.env.SDK_BOT_TEST = '1';
const { test, after } = require('node:test');
const assert = require('node:assert');
const { withTempDbPaths } = require('./helpers/tmpPaths');

const tmp = withTempDbPaths();
after(() => tmp.restore());

const {
    COMMAND_CATALOG, COMMAND_USAGE, buildMenu, listCommandCatalog,
    telegramMenuCommands, findClosest
} = require('../handlers/commandCatalog');

const modules = {
    chatControl: require('../handlers/commands/chatControl'),
    lists: require('../handlers/commands/lists'),
    contacts: require('../handlers/commands/contacts'),
    system: require('../handlers/commands/system'),
    broadcast: require('../handlers/commands/broadcast'),
    tracking: require('../handlers/commands/tracking'),
    profiles: require('../handlers/commands/profiles'),
};

test('catálogo único: todo comando del registro está catalogado y sin alias duplicados', () => {
    const seen = new Set();
    let count = 0;
    for (const [name, defs] of Object.entries(modules)) {
        for (const def of defs) {
            count += 1;
            assert.ok(def.key, `${name}: comando sin clave canónica`);
            assert.ok(COMMAND_USAGE[def.key], `${def.key}: sin uso en el catálogo`);
            for (const alias of def.aliases) {
                assert.ok(!seen.has(alias), `alias duplicado: ${alias}`);
                seen.add(alias);
            }
        }
    }
    assert.strictEqual(count, COMMAND_CATALOG.length, 'el registro y el catálogo tienen el mismo tamaño');
    assert.strictEqual(seen.size, 78, '78 aliases únicos');
});

test('buildMenu se deriva del catálogo: categorías y aliases visibles', () => {
    const menu = buildMenu();
    assert.match(menu, /Conversación e IA/);
    assert.match(menu, /\/ia/);
    assert.match(menu, /auto/);
    assert.match(menu, /Sistema/);
});

test('telegramMenuCommands se deriva del catálogo y respeta el límite de descripción', () => {
    const menu = telegramMenuCommands();
    assert.strictEqual(menu.length, COMMAND_CATALOG.length);
    for (const command of menu) {
        assert.ok(command.command && command.description);
        assert.ok(command.description.length <= 100);
    }
});

test('findClosest sugiere typos cercanos y evita ruido', () => {
    assert.strictEqual(findClosest('/estao'), 'estado');
    assert.strictEqual(findClosest('/reset-clen'), 'reset-clean');
    assert.strictEqual(findClosest('/comandoinexistente'), null);
});

test('listCommandCatalog serializa aliases y marca destructivos', () => {
    const list = listCommandCatalog();
    const reset = list.find(entry => entry.key === 'reset-clean');
    assert.ok(reset);
    assert.strictEqual(reset.destructive, true);
    assert.ok(reset.aliases.includes('/reset-clean'));
    assert.ok(reset.categoryLabel);
});