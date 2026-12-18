const { DataTypes } = require('sequelize');

// A cache of one AnyHabit habit. AnyHabit stays the source of truth; every
// row says when it was read (synced_at) and for which day (today_date).
module.exports = (sequelize) => {
    const AnyHabitHabit = sequelize.define(
        'AnyHabitHabit',
        {
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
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
            name: {
                type: DataTypes.STRING,
                allowNull: false,
                defaultValue: '',
            },
            // build, quit, boolean, sleep
            kind: {
                type: DataTypes.STRING(16),
                allowNull: false,
            },
            unit: {
                type: DataTypes.STRING(64),
                allowNull: false,
                defaultValue: '',
            },
            color: {
                type: DataTypes.STRING(32),
                allowNull: true,
            },
            // Amount that meets the habit's level (null when not a quantity)
            target_amount: {
                type: DataTypes.FLOAT,
                allowNull: true,
            },
            requirement: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            minimum: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            // ISO weekdays (1 = Monday) the habit is expected, null = every day
            schedule_weekdays: {
                type: DataTypes.JSON,
                allowNull: true,
            },
            stage: {
                type: DataTypes.STRING(32),
                allowNull: true,
            },
            stage_label: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            paused: {
                type: DataTypes.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            },
            archived_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            // The day (as AnyHabit counts it) that `today` describes
            today_date: {
                type: DataTypes.STRING(10),
                allowNull: true,
            },
            today: {
                type: DataTypes.JSON,
                allowNull: true,
            },
            days: {
                type: DataTypes.JSON,
                allowNull: true,
            },
            stats: {
                type: DataTypes.JSON,
                allowNull: true,
            },
            synced_at: {
                type: DataTypes.DATE,
                allowNull: false,
            },
        },
        {
            tableName: 'anyhabit_habits',
            underscored: true,
            indexes: [
                {
                    unique: true,
                    fields: ['user_id', 'habit_id'],
                    name: 'anyhabit_habits_user_habit_idx',
                },
                {
                    fields: ['connection_id'],
                    name: 'anyhabit_habits_connection_idx',
                },
            ],
        }
    );

    return AnyHabitHabit;
};
