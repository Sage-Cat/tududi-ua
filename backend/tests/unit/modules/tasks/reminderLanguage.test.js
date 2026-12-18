const { Task, Notification, User } = require('../../../../models');
const {
    checkTaskReminders,
} = require('../../../../modules/tasks/taskReminderService');
const {
    checkDeferredTasks,
} = require('../../../../modules/tasks/deferredTaskService');
const bcrypt = require('bcrypt');

describe('task reminder language', () => {
    const makeUser = async (language) =>
        User.create({
            email: `${language || 'none'}@example.com`,
            password_digest: await bcrypt.hash('password123', 10),
            ...(language ? { language } : {}),
        });

    describe('checkTaskReminders', () => {
        it('writes the reminder in Ukrainian for a ua user', async () => {
            const user = await makeUser('ua');
            await Task.create({
                name: 'Купити хліб',
                user_id: user.id,
                reminder_at: new Date(Date.now() - 1000),
            });

            await checkTaskReminders();

            const note = await Notification.findOne({
                where: { user_id: user.id },
            });
            expect(note.title).toBe('Нагадування про задачу');
            expect(note.message).toBe('Нагадування: «Купити хліб»');
        });

        it('keeps English for other languages', async () => {
            const user = await makeUser('en');
            await Task.create({
                name: 'Buy bread',
                user_id: user.id,
                reminder_at: new Date(Date.now() - 1000),
            });

            await checkTaskReminders();

            const note = await Notification.findOne({
                where: { user_id: user.id },
            });
            expect(note.title).toBe('Task reminder');
            expect(note.message).toBe('Reminder: "Buy bread"');
        });
    });

    describe('checkDeferredTasks', () => {
        it('writes the notification in Ukrainian for a ua user', async () => {
            const user = await makeUser('ua');
            await Task.create({
                name: 'Звіт',
                user_id: user.id,
                defer_until: new Date(Date.now() - 1000),
            });

            await checkDeferredTasks();

            const note = await Notification.findOne({
                where: { user_id: user.id },
            });
            expect(note.title).toBe('Задача знову активна');
            expect(note.message).toBe('Задача «Звіт» доступна для роботи');
        });

        it('keeps English for other languages', async () => {
            const user = await makeUser('en');
            await Task.create({
                name: 'Report',
                user_id: user.id,
                defer_until: new Date(Date.now() - 1000),
            });

            await checkDeferredTasks();

            const note = await Notification.findOne({
                where: { user_id: user.id },
            });
            expect(note.title).toBe('Task is now active');
            expect(note.message).toBe(
                'Your task "Report" is now available to work on'
            );
        });
    });
});
