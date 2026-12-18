const bcrypt = require('bcrypt');
const { Notification, User } = require('../../../../models');
const notificationsService = require('../../../../modules/notifications/service');

describe('test notification language', () => {
    const makeUser = async (language) =>
        User.create({
            email: `${language}@example.com`,
            password_digest: await bcrypt.hash('password123', 10),
            language,
        });

    it('is Ukrainian for a ua user', async () => {
        const user = await makeUser('ua');
        await notificationsService.triggerTestNotification(user.id, 'inApp');
        const note = await Notification.findOne({
            where: { user_id: user.id },
        });
        expect(note.title).toBe('Тестове сповіщення');
        expect(note.message).toBe('Сповіщення в застосунку працюють.');
    });

    it('stays English for an en user', async () => {
        const user = await makeUser('en');
        await notificationsService.triggerTestNotification(user.id, 'inApp');
        const note = await Notification.findOne({
            where: { user_id: user.id },
        });
        expect(note.title).toBe('Test notification');
        expect(note.message).toBe('In-app notifications are working.');
    });
});
