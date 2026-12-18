const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
    // One secret address per user for the Tududi task feed (ICS). Only a hash
    // of the token is kept: the address is shown once, when it is created or
    // rotated.
    const CalendarTaskFeed = sequelize.define(
        'CalendarTaskFeed',
        {
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            user_id: {
                type: DataTypes.INTEGER,
                allowNull: false,
                unique: true,
                references: { model: 'users', key: 'id' },
                onDelete: 'CASCADE',
            },
            token_hash: {
                type: DataTypes.STRING(64),
                allowNull: false,
                unique: true,
            },
            // Last characters of the token, so the user can tell addresses
            // apart without the token being recoverable.
            token_hint: {
                type: DataTypes.STRING(8),
                allowNull: false,
            },
            include_start_dates: {
                type: DataTypes.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            },
            include_details: {
                type: DataTypes.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            },
            last_used_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
        },
        { tableName: 'calendar_task_feeds' }
    );

    return CalendarTaskFeed;
};
