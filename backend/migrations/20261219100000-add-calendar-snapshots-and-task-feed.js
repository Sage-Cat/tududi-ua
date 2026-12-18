'use strict';

const { safeAddColumns, safeCreateTable } = require('../utils/migration-utils');

// The last good copy of each calendar feed is kept in the database, so events
// stay visible while the source is down and across restarts, and a per-user
// secret address for the Tududi task feed. Purely additive.
module.exports = {
    async up(queryInterface, Sequelize) {
        await safeAddColumns(queryInterface, 'calendar_feeds', [
            {
                name: 'snapshot_ics',
                definition: { type: Sequelize.TEXT, allowNull: true },
            },
            {
                name: 'etag',
                definition: { type: Sequelize.STRING(255), allowNull: true },
            },
            {
                name: 'last_modified_header',
                definition: { type: Sequelize.STRING(255), allowNull: true },
            },
            {
                name: 'content_hash',
                definition: { type: Sequelize.STRING(64), allowNull: true },
            },
            {
                name: 'last_attempt_at',
                definition: { type: Sequelize.DATE, allowNull: true },
            },
            {
                name: 'last_changed_at',
                definition: { type: Sequelize.DATE, allowNull: true },
            },
        ]);

        await safeCreateTable(queryInterface, 'calendar_task_feeds', {
            id: {
                type: Sequelize.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            user_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                unique: true,
                references: { model: 'users', key: 'id' },
                onDelete: 'CASCADE',
            },
            token_hash: {
                type: Sequelize.STRING(64),
                allowNull: false,
                unique: true,
            },
            token_hint: { type: Sequelize.STRING(8), allowNull: false },
            include_start_dates: {
                type: Sequelize.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            },
            // Off: only names, dates and a link. On: also the project name.
            include_details: {
                type: Sequelize.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            },
            last_used_at: { type: Sequelize.DATE, allowNull: true },
            created_at: { type: Sequelize.DATE, allowNull: false },
            updated_at: { type: Sequelize.DATE, allowNull: false },
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('calendar_task_feeds');
        for (const column of [
            'snapshot_ics',
            'etag',
            'last_modified_header',
            'content_hash',
            'last_attempt_at',
            'last_changed_at',
        ]) {
            await queryInterface.removeColumn('calendar_feeds', column);
        }
    },
};
