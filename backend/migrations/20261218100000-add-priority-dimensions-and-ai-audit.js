'use strict';

const { safeAddColumns, safeCreateTable } = require('../utils/migration-utils');

async function addIndexOnce(queryInterface, table, fields, options) {
    const indexes = await queryInterface.showIndex(table);
    if (indexes.some((i) => i.name === options.name)) return;
    await queryInterface.addIndex(table, fields, options);
}

// Three-dimensional priority on tasks (importance, urgency, meaningfulness)
// with its overrides, per-user priority settings, and the audit log of AI
// changes. Purely additive: existing tasks stay unrated and keep their
// priority, so the Eisenhower matrix shows them as before.
module.exports = {
    async up(queryInterface, Sequelize) {
        await safeAddColumns(queryInterface, 'tasks', [
            {
                name: 'importance',
                definition: { type: Sequelize.INTEGER, allowNull: true },
            },
            {
                name: 'urgency',
                definition: { type: Sequelize.INTEGER, allowNull: true },
            },
            {
                name: 'meaningfulness',
                definition: { type: Sequelize.INTEGER, allowNull: true },
            },
            {
                name: 'urgency_mode',
                definition: {
                    type: Sequelize.STRING(10),
                    allowNull: false,
                    defaultValue: 'auto',
                },
            },
            {
                name: 'priority_override',
                definition: { type: Sequelize.INTEGER, allowNull: true },
            },
            {
                name: 'is_critical',
                definition: {
                    type: Sequelize.BOOLEAN,
                    allowNull: false,
                    defaultValue: false,
                },
            },
            {
                name: 'hard_deadline',
                definition: {
                    type: Sequelize.BOOLEAN,
                    allowNull: false,
                    defaultValue: false,
                },
            },
            {
                name: 'priority_locked',
                definition: {
                    type: Sequelize.BOOLEAN,
                    allowNull: false,
                    defaultValue: false,
                },
            },
            {
                name: 'priority_source',
                definition: { type: Sequelize.STRING(10), allowNull: true },
            },
            {
                name: 'priority_updated_at',
                definition: { type: Sequelize.DATE, allowNull: true },
            },
            {
                name: 'urgency_effective',
                definition: { type: Sequelize.INTEGER, allowNull: true },
            },
            {
                name: 'priority_score',
                definition: { type: Sequelize.INTEGER, allowNull: true },
            },
        ]);
        await addIndexOnce(
            queryInterface,
            'tasks',
            ['user_id', 'priority_score'],
            {
                name: 'tasks_user_priority_score_idx',
            }
        );

        await safeAddColumns(queryInterface, 'users', [
            {
                name: 'priority_settings',
                definition: { type: Sequelize.JSON, allowNull: true },
            },
        ]);

        await safeCreateTable(queryInterface, 'ai_audit_logs', {
            id: {
                type: Sequelize.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            user_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: 'users', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'CASCADE',
            },
            channel: { type: Sequelize.STRING(16), allowNull: false },
            credential_type: { type: Sequelize.STRING(16), allowNull: true },
            credential_id: { type: Sequelize.INTEGER, allowNull: true },
            client_name: { type: Sequelize.STRING, allowNull: true },
            operation: { type: Sequelize.STRING, allowNull: false },
            outcome: { type: Sequelize.STRING(16), allowNull: false },
            target_type: { type: Sequelize.STRING(32), allowNull: true },
            target_uid: { type: Sequelize.STRING, allowNull: true },
            request: { type: Sequelize.JSON, allowNull: true },
            message: { type: Sequelize.TEXT, allowNull: true },
            created_at: { type: Sequelize.DATE, allowNull: false },
        });
        await addIndexOnce(
            queryInterface,
            'ai_audit_logs',
            ['user_id', 'created_at'],
            {
                name: 'ai_audit_logs_user_created_idx',
            }
        );
    },

    async down(queryInterface) {
        await queryInterface.dropTable('ai_audit_logs');
        await queryInterface.removeIndex(
            'tasks',
            'tasks_user_priority_score_idx'
        );
        for (const column of [
            'importance',
            'urgency',
            'meaningfulness',
            'urgency_mode',
            'priority_override',
            'is_critical',
            'hard_deadline',
            'priority_locked',
            'priority_source',
            'priority_updated_at',
            'urgency_effective',
            'priority_score',
        ]) {
            await queryInterface.removeColumn('tasks', column);
        }
        await queryInterface.removeColumn('users', 'priority_settings');
    },
};
