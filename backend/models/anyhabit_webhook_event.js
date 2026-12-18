const { DataTypes } = require('sequelize');

// Events already received from AnyHabit, so a redelivery is not processed
// twice. Old rows are pruned by the sync job.
module.exports = (sequelize) => {
    const AnyHabitWebhookEvent = sequelize.define(
        'AnyHabitWebhookEvent',
        {
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            connection_id: {
                type: DataTypes.INTEGER,
                allowNull: false,
                references: { model: 'anyhabit_connections', key: 'id' },
                onDelete: 'CASCADE',
            },
            event_id: {
                type: DataTypes.STRING(128),
                allowNull: false,
            },
            event: {
                type: DataTypes.STRING(64),
                allowNull: true,
            },
            received_at: {
                type: DataTypes.DATE,
                allowNull: false,
                defaultValue: DataTypes.NOW,
            },
        },
        {
            tableName: 'anyhabit_webhook_events',
            underscored: true,
            timestamps: false,
            indexes: [
                {
                    unique: true,
                    fields: ['connection_id', 'event_id'],
                    name: 'anyhabit_webhook_events_unique_idx',
                },
                {
                    fields: ['received_at'],
                    name: 'anyhabit_webhook_events_received_idx',
                },
            ],
        }
    );

    return AnyHabitWebhookEvent;
};
