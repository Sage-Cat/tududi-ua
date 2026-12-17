'use strict';

// Creates the life areas, their projects and a few saved views for the
// account named by TUDUDI_USER_EMAIL. Safe to run again: existing items are
// matched by name and left as they are. Creates no tasks and no goals.
// An account still on UTC gets the container's TZ (Europe/Kyiv).
// Run inside the app container: tududictl seed

const { User, Area, Project, View } = require('/app/backend/models');

const STRUCTURE = {
    Professional: ['prplMesh', 'Career', 'DefTech'],
    Academic: ['PhD', 'Publications', 'Teaching', 'University Administration'],
    'Personal Projects': ['AI Tools', 'Home Server', 'PET Projects'],
    Health: ['Medical', 'Nutrition', 'Physical Activity'],
    'Finance & Legal': ['Income', 'Expenses', 'Investments', 'Documents'],
    'Personal Life': ['Family', 'Relationships', 'Home'],
    'Personal Growth': ['Education', 'Skills', 'Long-term Goals'],
};

// Inbox, Today, Upcoming and the Eisenhower board are built in.
const VIEWS = [
    { name: 'Overdue', filters: ['Task'], extras: ['overdue'], is_pinned: true },
    { name: 'Waiting', filters: ['Task'], task_status: 'waiting', is_pinned: true },
    {
        name: 'Backlog',
        filters: ['Task'],
        task_status: 'not_started',
        extras: ['no_due_date', 'not_deferred'],
        is_pinned: true,
    },
    { name: 'Completed', filters: ['Task'], task_status: 'done', is_pinned: true },
];

async function main() {
    const email = process.env.TUDUDI_USER_EMAIL;
    const user = email && (await User.findOne({ where: { email } }));
    if (!user) throw new Error('No user for TUDUDI_USER_EMAIL');
    const created = { areas: 0, projects: 0, views: 0, timezone: null };
    if (process.env.TZ && (!user.timezone || user.timezone === 'UTC')) {
        await user.update({ timezone: process.env.TZ });
        created.timezone = process.env.TZ;
    }

    for (const [areaName, projects] of Object.entries(STRUCTURE)) {
        let area = await Area.findOne({ where: { user_id: user.id, name: areaName } });
        if (!area) {
            area = await Area.create({ user_id: user.id, name: areaName });
            created.areas++;
        }
        for (const projectName of projects) {
            const existing = await Project.findOne({
                where: { user_id: user.id, name: projectName },
            });
            if (!existing) {
                await Project.create({
                    user_id: user.id,
                    name: projectName,
                    area_id: area.id,
                    status: 'in_progress',
                });
                created.projects++;
            }
        }
    }

    for (const view of VIEWS) {
        const existing = await View.findOne({ where: { user_id: user.id, name: view.name } });
        if (!existing) {
            await View.create({ user_id: user.id, ...view });
            created.views++;
        }
    }

    const counts = {
        areas: await Area.count({ where: { user_id: user.id } }),
        projects: await Project.count({ where: { user_id: user.id } }),
        views: await View.count({ where: { user_id: user.id } }),
    };
    console.log(`SEED:${JSON.stringify({ created, counts })}`);
}

main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error(`seed failed: ${error.message}`);
        process.exit(1);
    });
