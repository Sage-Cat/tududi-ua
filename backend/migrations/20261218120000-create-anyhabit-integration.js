'use strict';

const { safeCreateTable } = require('../utils/migration-utils');

async function addIndexOnce(queryInterface, table, fields, options) {
    const indexes = await queryInterface.showIndex(table);
    if (indexes.some((i) => i.name === options.name)) return;
    await queryInterface.addIndex(table, fields, options);
}

const reference = (table) => ({
    model: table,
    key: 'id',
});

// The AnyHabit integration: one connection per user, a cache of its habits,
// the queue of writes that are not yet confirmed, and the webhook events
// already seen. Purely additive.
module.exports = {
    async up(queryInterface, Sequelize) {
        await safeCreateTable(queryInterface, 'anyhabit_connections', {
            id: {
                type: Sequelize.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            uid: { type: Sequelize.STRING, allowNull: false, unique: true },
            user_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                unique: true,
                references: reference('users'),
                onUpdate: 'CASCADE',
                onDelete: 'CASCADE',
            },
            base_url: { type: Sequelize.STRING(500), allowNull: false },
            browser_url: { type: Sequelize.STRING(500), allowNull: true },
            token_encrypted: { type: Sequelize.TEXT, allowNull: false },
            webhook_secret_encrypted: { type: Sequelize.TEXT, allowNull: true },
            webhook_id: { type: Sequelize.INTEGER, allowNull: true },
            webhook_url: { type: Sequelize.STRING(1000), allowNull: true },
            remote_version: { type: Sequelize.STRING(32), allowNull: true },
            status: {
                type: Sequelize.STRING(16),
                allowNull: false,
                defaultValue: 'ok',
            },
            last_sync_at: { type: Sequelize.DATE, allowNull: true },
            last_error: { type: Sequelize.TEXT, allowNull: true },
            last_error_at: { type: Sequelize.DATE, allowNull: true },
            last_webhook_at: { type: Sequelize.DATE, allowNull: true },
            created_at: { type: Sequelize.DATE, allowNull: false },
            updated_at: { type: Sequelize.DATE, allowNull: false },
        });

        await safeCreateTable(queryInterface, 'anyhabit_habits', {
            id: {
                type: Sequelize.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            user_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: reference('users'),
                onUpdate: 'CASCADE',
                onDelete: 'CASCADE',
            },
            connection_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: reference('anyhabit_connections'),
                onUpdate: 'CASCADE',
                onDelete: 'CASCADE',
            },
            habit_id: { type: Sequelize.INTEGER, allowNull: false },
            tracker_id: { type: Sequelize.INTEGER, allowNull: true },
            name: {
                type: Sequelize.STRING,
                allowNull: false,
                defaultValue: '',
            },
            kind: { type: Sequelize.STRING(16), allowNull: false },
            unit: {
                type: Sequelize.STRING(64),
                allowNull: false,
                defaultValue: '',
            },
            color: { type: Sequelize.STRING(32), allowNull: true },
            target_amount: { type: Sequelize.FLOAT, allowNull: true },
            requirement: { type: Sequelize.STRING, allowNull: true },
            minimum: { type: Sequelize.STRING, allowNull: true },
            schedule_weekdays: { type: Sequelize.JSON, allowNull: true },
            stage: { type: Sequelize.STRING(32), allowNull: true },
            stage_label: { type: Sequelize.STRING, allowNull: true },
            paused: {
                type: Sequelize.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            },
            archived_at: { type: Sequelize.DATE, allowNull: true },
            today_date: { type: Sequelize.STRING(10), allowNull: true },
            today: { type: Sequelize.JSON, allowNull: true },
            days: { type: Sequelize.JSON, allowNull: true },
            stats: { type: Sequelize.JSON, allowNull: true },
            synced_at: { type: Sequelize.DATE, allowNull: false },
            created_at: { type: Sequelize.DATE, allowNull: false },
            updated_at: { type: Sequelize.DATE, allowNull: false },
        });
        await addIndexOnce(
            queryInterface,
            'anyhabit_habits',
            ['user_id', 'habit_id'],
            { name: 'anyhabit_habits_user_habit_idx', unique: true }
        );
        await addIndexOnce(
            queryInterface,
            'anyhabit_habits',
            ['connection_id'],
            { name: 'anyhabit_habits_connection_idx' }
        );

        await safeCreateTable(queryInterface, 'anyhabit_outbox', {
            id: {
                type: Sequelize.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            uid: { type: Sequelize.STRING, allowNull: false, unique: true },
            user_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: reference('users'),
                onUpdate: 'CASCADE',
                onDelete: 'CASCADE',
            },
            connection_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: reference('anyhabit_connections'),
                onUpdate: 'CASCADE',
                onDelete: 'CASCADE',
            },
            habit_id: { type: Sequelize.INTEGER, allowNull: false },
            tracker_id: { type: Sequelize.INTEGER, allowNull: true },
            kind: { type: Sequelize.STRING(16), allowNull: false },
            payload: { type: Sequelize.JSON, allowNull: false },
            status: {
                type: Sequelize.STRING(16),
                allowNull: false,
                defaultValue: 'pending',
            },
            attempts: {
                type: Sequelize.INTEGER,
                allowNull: false,
                defaultValue: 0,
            },
            next_attempt_at: { type: Sequelize.DATE, allowNull: false },
            locked_at: { type: Sequelize.DATE, allowNull: true },
            last_error: { type: Sequelize.TEXT, allowNull: true },
            remote_log_id: { type: Sequelize.INTEGER, allowNull: true },
            target_uid: { type: Sequelize.STRING, allowNull: true },
            source: {
                type: Sequelize.STRING(16),
                allowNull: false,
                defaultValue: 'ui',
            },
            completed_at: { type: Sequelize.DATE, allowNull: true },
            created_at: { type: Sequelize.DATE, allowNull: false },
            updated_at: { type: Sequelize.DATE, allowNull: false },
        });
        await addIndexOnce(
            queryInterface,
            'anyhabit_outbox',
            ['user_id', 'status'],
            { name: 'anyhabit_outbox_user_status_idx' }
        );
        await addIndexOnce(
            queryInterface,
            'anyhabit_outbox',
            ['status', 'next_attempt_at'],
            { name: 'anyhabit_outbox_due_idx' }
        );

        await safeCreateTable(queryInterface, 'anyhabit_webhook_events', {
            id: {
                type: Sequelize.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            connection_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: reference('anyhabit_connections'),
                onUpdate: 'CASCADE',
                onDelete: 'CASCADE',
            },
            event_id: { type: Sequelize.STRING(128), allowNull: false },
            event: { type: Sequelize.STRING(64), allowNull: true },
            received_at: { type: Sequelize.DATE, allowNull: false },
        });
        await addIndexOnce(
            queryInterface,
            'anyhabit_webhook_events',
            ['connection_id', 'event_id'],
            { name: 'anyhabit_webhook_events_unique_idx', unique: true }
        );
        await addIndexOnce(
            queryInterface,
            'anyhabit_webhook_events',
            ['received_at'],
            { name: 'anyhabit_webhook_events_received_idx' }
        );
    },

    async down(queryInterface) {
        await queryInterface.dropTable('anyhabit_webhook_events');
        await queryInterface.dropTable('anyhabit_outbox');
        await queryInterface.dropTable('anyhabit_habits');
        await queryInterface.dropTable('anyhabit_connections');
    },
};
