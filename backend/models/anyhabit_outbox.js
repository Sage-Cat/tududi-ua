const { DataTypes } = require('sequelize');
const crypto = require('crypto');

// A write to AnyHabit that is not yet confirmed. The uid doubles as the
// Idempotency-Key, so a retry never records the same thing twice.
module.exports = (sequelize) => {
    const AnyHabitOutbox = sequelize.define(
        'AnyHabitOutbox',
        {
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            uid: {
                type: DataTypes.STRING,
                allowNull: false,
                unique: true,
                defaultValue: () => crypto.randomUUID(),
            },
            user_id: {
                type: DataTypes.INTEGER,
                allowNull: false,
                references: { model: 'users', key: 'id' },
                onDelete: 'CASCADE',
            },
            connection_id: {
                type: DataTypes.INTEGER,
                allowNull: false,
                references: { model: 'anyhabit_connections', key: 'id' },
                onDelete: 'CASCADE',
            },
            habit_id: {
                type: DataTypes.INTEGER,
                allowNull: false,
            },
            tracker_id: {
                type: DataTypes.INTEGER,
                allowNull: true,
            },
            // log, undo_log, update_log, mark
            kind: {
                type: DataTypes.STRING(16),
                allowNull: false,
            },
            payload: {
                type: DataTypes.JSON,
                allowNull: false,
            },
            // pending, done, failed, cancelled
            status: {
                type: DataTypes.STRING(16),
                allowNull: false,
                defaultValue: 'pending',
            },
            attempts: {
                type: DataTypes.INTEGER,
                allowNull: false,
                defaultValue: 0,
            },
            next_attempt_at: {
                type: DataTypes.DATE,
                allowNull: false,
            },
            locked_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            last_error: {
                type: DataTypes.TEXT,
                allowNull: true,
            },
            // AnyHabit's id of the log this row created
            remote_log_id: {
                type: DataTypes.INTEGER,
                allowNull: true,
            },
            // The row an undo or an edit refers to
            target_uid: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            // ui, api, mcp
            source: {
                type: DataTypes.STRING(16),
                allowNull: false,
                defaultValue: 'ui',
            },
            completed_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
        },
        {
            tableName: 'anyhabit_outbox',
            underscored: true,
            indexes: [
                {
                    fields: ['user_id', 'status'],
                    name: 'anyhabit_outbox_user_status_idx',
                },
                {
                    fields: ['status', 'next_attempt_at'],
                    name: 'anyhabit_outbox_due_idx',
                },
            ],
        }
    );

    return AnyHabitOutbox;
};
