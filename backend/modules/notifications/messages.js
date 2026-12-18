'use strict';

// Texts of the reminder notifications, in the language of the user who
// receives them. English is the default; 'ua' is Ukrainian.

function isUa(language) {
    return language === 'ua';
}

// Ukrainian plural form: [one, few, many] for 1 / 2-4 / 5+ (and 11-14).
function pluralUa(n, one, few, many) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
}

const KINDS = {
    task: {
        en: { Name: 'Task', name: 'task', plural: 'Tasks' },
        ua: {
            overdueTitle: 'Задача прострочена',
            dueSoonTitle: 'Термін задачі скоро',
            overdueOf: 'Термін задачі',
            dueSoonVerb: 'Задачу',
            doIt: 'треба виконати',
            overdueHeader: '🔴 Прострочені задачі:',
            dueSoonHeader: '⚠️ Скоро термін задач:',
        },
    },
    project: {
        en: { Name: 'Project', name: 'project', plural: 'Projects' },
        ua: {
            overdueTitle: 'Проєкт прострочений',
            dueSoonTitle: 'Термін проєкту скоро',
            overdueOf: 'Термін проєкту',
            dueSoonVerb: 'Проєкт',
            doIt: 'треба завершити',
            overdueHeader: '🔴 Прострочені проєкти:',
            dueSoonHeader: '⚠️ Скоро термін проєктів:',
        },
    },
};

// "due today" / "due yesterday" / "due N days ago" (Telegram batch lines).
function overdueAge(daysOverdue, language) {
    if (isUa(language)) {
        if (daysOverdue === 0) return 'термін був сьогодні';
        if (daysOverdue === 1) return 'термін був учора';
        return `термін був ${daysOverdue} ${pluralUa(daysOverdue, 'день', 'дні', 'днів')} тому`;
    }
    if (daysOverdue === 0) return 'due today';
    if (daysOverdue === 1) return 'due yesterday';
    return `due ${daysOverdue} days ago`;
}

function overdueContent(kind, name, daysOverdue, language) {
    const k = KINDS[kind];
    if (isUa(language)) {
        let when;
        if (daysOverdue === 0) when = 'сьогодні';
        else if (daysOverdue === 1) when = 'учора';
        else
            when = `${daysOverdue} ${pluralUa(daysOverdue, 'день', 'дні', 'днів')} тому`;
        return {
            title: k.ua.overdueTitle,
            message: `${k.ua.overdueOf} «${name}» був ${when}`,
        };
    }
    let when;
    if (daysOverdue === 0) when = 'today';
    else if (daysOverdue === 1) when = 'yesterday';
    else when = `${daysOverdue} days ago`;
    return {
        title: `${k.en.Name} is overdue`,
        message: `Your ${k.en.name} "${name}" was due ${when}`,
    };
}

function dueSoonContent(kind, name, hoursUntilDue, language) {
    const k = KINDS[kind];
    if (isUa(language)) {
        let when;
        if (hoursUntilDue < 1) when = 'менш ніж за годину';
        else if (hoursUntilDue < 24)
            when = `за ${hoursUntilDue} ${pluralUa(hoursUntilDue, 'годину', 'години', 'годин')}`;
        else when = 'завтра';
        return {
            title: k.ua.dueSoonTitle,
            message: `${k.ua.dueSoonVerb} «${name}» ${k.ua.doIt} ${when}`,
        };
    }
    let when;
    if (hoursUntilDue < 1) when = 'in less than 1 hour';
    else if (hoursUntilDue < 24) when = `in ${hoursUntilDue} hours`;
    else when = 'tomorrow';
    return {
        title: `${k.en.Name} due soon`,
        message: `Your ${k.en.name} "${name}" is due ${when}`,
    };
}

function overdueHeader(kind, language) {
    return isUa(language)
        ? KINDS[kind].ua.overdueHeader
        : `🔴 Overdue ${KINDS[kind].en.plural}:`;
}

function dueSoonHeader(kind, language) {
    return isUa(language)
        ? KINDS[kind].ua.dueSoonHeader
        : `⚠️ ${KINDS[kind].en.plural} Due Soon:`;
}

function deferredContent(name, language) {
    return isUa(language)
        ? {
              title: 'Задача знову активна',
              message: `Задача «${name}» доступна для роботи`,
          }
        : {
              title: 'Task is now active',
              message: `Your task "${name}" is now available to work on`,
          };
}

function deferredHeader(language) {
    return isUa(language) ? '✅ Задачі знову активні:' : '✅ Tasks Now Active:';
}

function taskReminderContent(name, language) {
    return isUa(language)
        ? {
              title: 'Нагадування про задачу',
              message: `Нагадування: «${name}»`,
          }
        : { title: 'Task reminder', message: `Reminder: "${name}"` };
}

function habitReminderContent(name, isQuit, streak, language) {
    if (isUa(language)) {
        return {
            title: isQuit ? 'Перевірка звички' : 'Нагадування про звичку',
            message: isQuit
                ? `Так тримати: «${name}» — серія без зривів: ${streak}.`
                : `Час для «${name}».`,
        };
    }
    return {
        title: isQuit ? 'Habit check' : 'Habit reminder',
        message: isQuit
            ? `Keep it going: ${streak} clean so far for "${name}".`
            : `Time for "${name}".`,
    };
}

const TEST_TEXTS = {
    inApp: {
        en: 'In-app notifications are working.',
        ua: 'Сповіщення в застосунку працюють.',
    },
    push: {
        en: 'Push notifications are working on this device.',
        ua: 'Push-сповіщення працюють на цьому пристрої.',
    },
    telegram: {
        en: 'Telegram notifications are working.',
        ua: 'Telegram-сповіщення працюють.',
    },
    apprise: {
        en: 'Apprise notifications are working.',
        ua: 'Apprise-сповіщення працюють.',
    },
};

function testContent(channel, language) {
    const lang = isUa(language) ? 'ua' : 'en';
    return {
        title: lang === 'ua' ? 'Тестове сповіщення' : 'Test notification',
        message: TEST_TEXTS[channel][lang],
    };
}

module.exports = {
    pluralUa,
    overdueAge,
    overdueContent,
    dueSoonContent,
    overdueHeader,
    dueSoonHeader,
    deferredContent,
    deferredHeader,
    taskReminderContent,
    habitReminderContent,
    testContent,
};
