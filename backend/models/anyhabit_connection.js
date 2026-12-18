const { DataTypes } = require('sequelize');
const { uid } = require('../utils/uid');

// One AnyHabit connection per user. The access token and the webhook secret
// are encrypted at rest and never returned by the API.
module.exports = (sequelize) => {
    const AnyHabitConnection = sequelize.define(
        'AnyHabitConnection',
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
                defaultValue: uid,
            },
            user_id: {
                type: DataTypes.INTEGER,
                allowNull: false,
                unique: true,
                references: { model: 'users', key: 'id' },
                onDelete: 'CASCADE',
            },
            // Where the server reaches AnyHabit (may be an internal host)
            base_url: {
                type: DataTypes.STRING(500),
                allowNull: false,
            },
            // Where the user's browser opens AnyHabit, if different
            browser_url: {
                type: DataTypes.STRING(500),
                allowNull: true,
            },
            token_encrypted: {
                type: DataTypes.TEXT,
                allowNull: false,
            },
            webhook_secret_encrypted: {
                type: DataTypes.TEXT,
                allowNull: true,
            },
            webhook_id: {
                type: DataTypes.INTEGER,
                allowNull: true,
            },
            webhook_url: {
                type: DataTypes.STRING(1000),
                allowNull: true,
            },
            remote_version: {
                type: DataTypes.STRING(32),
                allowNull: true,
            },
            // ok, error
            status: {
                type: DataTypes.STRING(16),
                allowNull: false,
                defaultValue: 'ok',
            },
            last_sync_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            last_error: {
                type: DataTypes.TEXT,
                allowNull: true,
            },
            last_error_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            last_webhook_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
        },
        {
            tableName: 'anyhabit_connections',
            underscored: true,
        }
    );

    return AnyHabitConnection;
};
