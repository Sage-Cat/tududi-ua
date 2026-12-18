const messages = require('../../../../modules/notifications/messages');

describe('notification messages', () => {
    describe('pluralUa', () => {
        const days = (n) => messages.pluralUa(n, 'день', 'дні', 'днів');

        it('picks the Ukrainian plural form', () => {
            expect(days(1)).toBe('день');
            expect(days(2)).toBe('дні');
            expect(days(4)).toBe('дні');
            expect(days(5)).toBe('днів');
            expect(days(11)).toBe('днів');
            expect(days(12)).toBe('днів');
            expect(days(14)).toBe('днів');
            expect(days(21)).toBe('день');
            expect(days(22)).toBe('дні');
            expect(days(25)).toBe('днів');
        });
    });

    describe('overdueContent', () => {
        it('keeps the English text unchanged', () => {
            expect(messages.overdueContent('task', 'A', 0, 'en')).toEqual({
                title: 'Task is overdue',
                message: 'Your task "A" was due today',
            });
            expect(
                messages.overdueContent('project', 'A', 1, undefined)
            ).toEqual({
                title: 'Project is overdue',
                message: 'Your project "A" was due yesterday',
            });
            expect(messages.overdueContent('task', 'A', 3, 'de').message).toBe(
                'Your task "A" was due 3 days ago'
            );
        });

        it('writes Ukrainian with plural forms', () => {
            expect(messages.overdueContent('task', 'A', 0, 'ua')).toEqual({
                title: 'Задача прострочена',
                message: 'Термін задачі «A» був сьогодні',
            });
            expect(messages.overdueContent('task', 'A', 1, 'ua').message).toBe(
                'Термін задачі «A» був учора'
            );
            expect(messages.overdueContent('task', 'A', 2, 'ua').message).toBe(
                'Термін задачі «A» був 2 дні тому'
            );
            expect(messages.overdueContent('task', 'A', 5, 'ua').message).toBe(
                'Термін задачі «A» був 5 днів тому'
            );
            expect(messages.overdueContent('project', 'P', 21, 'ua')).toEqual({
                title: 'Проєкт прострочений',
                message: 'Термін проєкту «P» був 21 день тому',
            });
        });
    });

    describe('dueSoonContent', () => {
        it('keeps the English text unchanged', () => {
            expect(messages.dueSoonContent('task', 'A', 0, 'en')).toEqual({
                title: 'Task due soon',
                message: 'Your task "A" is due in less than 1 hour',
            });
            expect(
                messages.dueSoonContent('project', 'A', 5, 'en').message
            ).toBe('Your project "A" is due in 5 hours');
            expect(messages.dueSoonContent('task', 'A', 30, 'en').message).toBe(
                'Your task "A" is due tomorrow'
            );
        });

        it('writes Ukrainian with plural forms', () => {
            const msg = (h) =>
                messages.dueSoonContent('task', 'A', h, 'ua').message;
            expect(msg(0)).toBe('Задачу «A» треба виконати менш ніж за годину');
            expect(msg(1)).toBe('Задачу «A» треба виконати за 1 годину');
            expect(msg(2)).toBe('Задачу «A» треба виконати за 2 години');
            expect(msg(5)).toBe('Задачу «A» треба виконати за 5 годин');
            expect(msg(21)).toBe('Задачу «A» треба виконати за 21 годину');
            expect(msg(24)).toBe('Задачу «A» треба виконати завтра');
            expect(messages.dueSoonContent('task', 'A', 1, 'ua').title).toBe(
                'Термін задачі скоро'
            );
            expect(messages.dueSoonContent('project', 'P', 3, 'ua')).toEqual({
                title: 'Термін проєкту скоро',
                message: 'Проєкт «P» треба завершити за 3 години',
            });
        });
    });

    describe('Telegram batch texts', () => {
        it('keeps the English headers and ages unchanged', () => {
            expect(messages.overdueHeader('task', 'en')).toBe(
                '🔴 Overdue Tasks:'
            );
            expect(messages.dueSoonHeader('project', 'en')).toBe(
                '⚠️ Projects Due Soon:'
            );
            expect(messages.deferredHeader('en')).toBe('✅ Tasks Now Active:');
            expect(messages.overdueAge(0, 'en')).toBe('due today');
            expect(messages.overdueAge(1, 'en')).toBe('due yesterday');
            expect(messages.overdueAge(4, 'en')).toBe('due 4 days ago');
        });

        it('writes the Ukrainian headers and ages', () => {
            expect(messages.overdueHeader('task', 'ua')).toBe(
                '🔴 Прострочені задачі:'
            );
            expect(messages.dueSoonHeader('task', 'ua')).toBe(
                '⚠️ Скоро термін задач:'
            );
            expect(messages.overdueHeader('project', 'ua')).toBe(
                '🔴 Прострочені проєкти:'
            );
            expect(messages.deferredHeader('ua')).toBe(
                '✅ Задачі знову активні:'
            );
            expect(messages.overdueAge(0, 'ua')).toBe('термін був сьогодні');
            expect(messages.overdueAge(3, 'ua')).toBe('термін був 3 дні тому');
        });
    });

    describe('other reminders', () => {
        it('keeps English unchanged', () => {
            expect(messages.deferredContent('A', 'en')).toEqual({
                title: 'Task is now active',
                message: 'Your task "A" is now available to work on',
            });
            expect(messages.taskReminderContent('A', 'en')).toEqual({
                title: 'Task reminder',
                message: 'Reminder: "A"',
            });
            expect(messages.habitReminderContent('A', true, 3, 'en')).toEqual({
                title: 'Habit check',
                message: 'Keep it going: 3 clean so far for "A".',
            });
            expect(messages.habitReminderContent('A', false, 0, 'en')).toEqual({
                title: 'Habit reminder',
                message: 'Time for "A".',
            });
            expect(messages.testContent('push', 'en')).toEqual({
                title: 'Test notification',
                message: 'Push notifications are working on this device.',
            });
        });

        it('writes Ukrainian', () => {
            expect(messages.deferredContent('A', 'ua')).toEqual({
                title: 'Задача знову активна',
                message: 'Задача «A» доступна для роботи',
            });
            expect(messages.taskReminderContent('A', 'ua')).toEqual({
                title: 'Нагадування про задачу',
                message: 'Нагадування: «A»',
            });
            expect(
                messages.habitReminderContent('A', true, 3, 'ua').title
            ).toBe('Перевірка звички');
            expect(messages.testContent('telegram', 'ua')).toEqual({
                title: 'Тестове сповіщення',
                message: 'Telegram-сповіщення працюють.',
            });
        });
    });
});
