> Український переклад. Оригінал англійською: [27-webhooks.md](../27-webhooks.md)

# Вебхуки

Вебхук — це адреса, на яку tududi надсилає POST із JSON, коли щось відбувається: спрацьовує нагадування, задачу завершено, почався день. Спрямуйте його на n8n, Home Assistant, вхідний вебхук Slack чи Discord або власний сервер. Кожен користувач може мати до 10 вебхуків, і кожен обирає власні події.

## Налаштування

1. Відкрийте **Профіль → Сповіщення** і натисніть **Додати вебхук** у картці «Вебхуки».
2. Дайте йому назву, вставте адресу й оберіть події.
3. Скопіюйте секрет підпису, що з’явився. Його показано один раз; **Новий секрет** створює інший.
4. Натисніть **Перевірити**. Картка покаже, чи прийняв одержувач повідомлення, а **Історія** перелічує останні 20 доставок.

У tududi Cloud вебхуки входять до платного тарифу, а не до безкоштовної пробної версії.

## Події

| Подія | Коли |
|---|---|
| `task.due_soon`, `task.overdue` | Термін задачі настає протягом доби або вже минув |
| `task.reminder` | Настає час нагадування про задачу |
| `task.deferred_ready` | Відкладена задача стає активною |
| `task.assigned` | Хтось призначає вам задачу |
| `project.due_soon`, `project.overdue` | Те саме, але для проєктів |
| `habit.reminder` | Спрацьовує нагадування про звичку |
| `comment.added`, `comment.mention` | Коментар до вашої задачі або згадка |
| `share.invitation` | Хтось ділиться з вами чимось |
| `task.created`, `task.updated`, `task.completed`, `task.deleted` | Одна з ваших задач змінюється з будь-якого джерела (веб, API, MCP, вхідні) |
| `daily_summary` | Раз на день у вибрану вами годину, у вашому часовому поясі: прострочені, ті, що на сьогодні, і ті, що в роботі |

Події нагадувань і сповіщень підпорядковуються тим самим налаштуванням сповіщень, що й дзвінок у застосунку: якщо стовпчик застосунку для типу вимкнено, вебхук для нього також не надсилається. `task.updated` спрацьовує лише на зміни, важливі поза tududi (назва, нотатка, статус, пріоритет, дати, проєкт, батьківська задача, оцінка, теги), і перелічує їх у `data.changed`. Відмітки звичок не вважаються змінами задачі. Зміни багатьох задач одразу через масове оновлення не надсилаються.

## Корисне навантаження

```json
{
  "id": "k3j2h1g0f9e8",
  "event": "task.completed",
  "created_at": "2026-10-24T08:00:00.000Z",
  "text": "Completed: Buy milk",
  "content": "Completed: Buy milk",
  "data": {
    "task": {
      "uid": "a1b2c3d4e5f6",
      "name": "Buy milk",
      "note": null,
      "status": "done",
      "priority": "high",
      "due_date": "2026-10-24T20:59:59.999Z",
      "due_has_time": false,
      "defer_until": null,
      "completed_at": "2026-10-24T08:00:00.000Z",
      "project_uid": null,
      "parent_task_uid": null,
      "tags": ["groceries"],
      "url": "https://tududi.example.com/task/a1b2c3d4e5f6"
    }
  }
}
```

`text` і `content` містять те саме повідомлення, придатне для читання, тож вхідний вебхук Slack (`text`) або Discord (`content`) показує його без жодних посередників. Події сповіщень розміщують сповіщення в `data.notification` поруч із його власними полями (`taskUid`, `taskName` тощо). `daily_summary` надсилає `data.date`, `data.timezone`, `data.overdue`, `data.due_today` і `data.in_progress`, кожне з яких — список задач у наведеній вище формі.

## Перевірка запиту

Кожен запит має такі заголовки:

| Заголовок | Значення |
|---|---|
| `X-Tududi-Event` | Назва події |
| `X-Tududi-Delivery` | `id` корисного навантаження; однаковий для кожної повторної спроби |
| `X-Tududi-Timestamp` | Unix-секунди, коли було надіслано цю спробу |
| `X-Tududi-Signature` | `sha256=` + hex HMAC-SHA256 від `<timestamp>.<raw body>` із секретом |

```js
const crypto = require('crypto');

function verify(req, rawBody, secret) {
    const ts = req.headers['x-tududi-timestamp'];
    const expected = crypto
        .createHmac('sha256', secret)
        .update(`${ts}.${rawBody}`)
        .digest('hex');
    const given = String(req.headers['x-tududi-signature'] || '').replace('sha256=', '');
    const fresh = Math.abs(Date.now() / 1000 - Number(ts)) < 300;
    return (
        fresh &&
        given.length === expected.length &&
        crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))
    );
}
```

## Доставка й повторні спроби

- Події ставляться в чергу в `webhook_deliveries` і надсилаються одразу. Відповідь 2xx вважається доставкою.
- Тайм-аут, помилка мережі, 5xx, 408 або 429 повторюються через 1, 5, 30 і 120 хвилин (5 спроб). Будь-яка інша 4xx завершується невдачею одразу.
- Після 10 невдалих доставок поспіль вебхук вимикається сам, і картка про це повідомляє. Повторне ввімкнення скидає лічильник.
- Доставлені й невдалі записи зберігаються 7 днів.

## Безпека

- Адреса й секрет шифруються у сховищі тим самим ключем, що й стрічки календарів та Apprise. Перед збереженням задайте `TUDUDI_ENCRYPTION_KEY` (або `TUDUDI_SESSION_SECRET`). Назад показується лише хост.
- Адреси проходять ті самі перевірки вихідних запитів, що й CalDAV, стрічки календарів та Apprise. Адреси приватної мережі (n8n у вашій локальній мережі) потребують `CALDAV_ALLOW_PRIVATE_HOSTS=true`. Адреси link-local і метадані хмари завжди відхиляються, зокрема й після перенаправлень.

## API

| Метод | Шлях | Призначення |
|---|---|---|
| `GET` | `/api/webhooks` | Перелік вебхуків (без адреси й секрету) |
| `POST` | `/api/webhooks` | Створити `{ name, url, events, summary_hour }`; секрет повертається один раз |
| `PATCH` | `/api/webhooks/:uid` | Змінити `name`, `url`, `events`, `summary_hour` або `enabled` |
| `DELETE` | `/api/webhooks/:uid` | Видалити його разом із доставками |
| `POST` | `/api/webhooks/:uid/secret` | Створити новий секрет; повертає його один раз |
| `POST` | `/api/webhooks/:uid/test` | Надіслати подію `test` зараз і повідомити відповідь |
| `GET` | `/api/webhooks/:uid/deliveries` | Останні 20 доставок |

## Код

- `backend/modules/webhooks/events.js`: назви подій і відповідність сповіщень подіям
- `backend/modules/webhooks/dispatcher.js`: черга, підпис, надсилання, повторні спроби (`processDue`, щохвилини)
- `backend/modules/webhooks/taskEvents.js`: хуки моделі Task для подій зміни задач
- `backend/modules/webhooks/summary.js`: щоденне зведення (`sendDueSummaries`, кожні 5 хвилин)
- `backend/models/notification.js`: передає кожне сповіщення диспетчеру
- `frontend/components/Profile/tabs/WebhooksCard.tsx`: картка налаштувань
