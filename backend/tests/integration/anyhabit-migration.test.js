'use strict';

const { Sequelize } = require('sequelize');
const { sequelize } = require('../../models');
const migration = require('../../migrations/20261218120000-create-anyhabit-integration');

const TABLES = [
    'anyhabit_connections',
    'anyhabit_habits',
    'anyhabit_outbox',
    'anyhabit_webhook_events',
];

async function describeAll(queryInterface) {
    const out = {};
    for (const table of TABLES) {
        const columns = await queryInterface.describeTable(table);
        out[table] = Object.fromEntries(
            Object.entries(columns).map(([name, c]) => [
                name,
                {
                    type: c.type,
                    allowNull: c.allowNull,
                    primaryKey: c.primaryKey,
                    default:
                        c.defaultValue === null ? null : String(c.defaultValue),
                },
            ])
        );
        const indexes = await queryInterface.showIndex(table);
        out[`${table}:indexes`] = indexes
            .filter((i) => !i.primary)
            .map(
                (i) =>
                    `${i.name}:${i.unique}:${i.fields.map((f) => f.attribute).join(',')}`
            )
            .sort();
    }
    return out;
}

describe('AnyHabit migration', () => {
    it('creates the tables exactly as the models do', async () => {
        const queryInterface = sequelize.getQueryInterface();
        // The test database was built by sync(): that is the model's shape.
        const fromModels = await describeAll(queryInterface);

        for (const table of [...TABLES].reverse()) {
            await queryInterface.dropTable(table);
        }
        await migration.up(queryInterface, Sequelize);
        const fromMigration = await describeAll(queryInterface);
        expect(fromMigration).toEqual(fromModels);

        // Idempotent, and reversible
        await migration.up(queryInterface, Sequelize);
        await migration.down(queryInterface);
        const tables = await queryInterface.showAllTables();
        for (const table of TABLES) expect(tables).not.toContain(table);

        // Leave the schema as the other tests expect it
        await sequelize.sync();
        expect(await describeAll(queryInterface)).toEqual(fromModels);
    });
});
