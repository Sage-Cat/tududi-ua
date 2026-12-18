# Особисте розгортання tududi

Приватний екземпляр tududi з гілки `sage`: upstream плюс тривимірний пріоритет, аудит дій ШІ, API планування й аналітики. Працює в Docker Compose на одному комп’ютері й доступний лише з tailnet.

## Адреса й доступ

- Канонічна адреса: `https://<host>.<tailnet>.ts.net:8443` (Tailscale Serve, сертифікат Let’s Encrypt). Відкривається лише з пристроїв у tailnet.
- Локально: `http://127.0.0.1:3020`. Порт прив’язано лише до loopback.
- Телефон: увімкніть Tailscale, відкрийте адресу в Chrome, увійдіть і виберіть «Додати на головний екран». Так встановиться PWA.
- Вхід: обліковий запис адміністратора з `~/.config/tududi/tududi.env` (`TUDUDI_USER_EMAIL`, `TUDUDI_USER_PASSWORD`). Пароль змініть у профілі після першого входу.

## Де що лежить

| Що | Де |
| --- | --- |
| Код | цей репозиторій, гілка `sage`; `upstream` = github.com/chrisvel/tududi |
| Розгортання | `deploy/sage/` (`compose.yaml`, `tududictl`, `scripts/`) |
| Налаштування й секрети | `~/.config/tududi/` (0700): `compose.env`, `tududi.env`, `ai-keys/` |
| Дані | `~/.local/share/tududi/`: `uploads/`, `backups/db/`, `backups/app/`; БД — том Docker `tududi_pgdata` |

Секрети не потрапляють у Git: `tududictl init` генерує їх у `~/.config/tududi`.

## Команди

```sh
deploy/sage/tududictl init          # один раз: каталоги, паролі, ключі
deploy/sage/tududictl build [REF]   # образ tududi-sage:<commit> з коміту (типово HEAD)
deploy/sage/tududictl deploy [TAG]  # резервна копія, перемикання образу, запуск, перевірка
deploy/sage/tududictl up|down|restart|ps|logs [service]|health
deploy/sage/tududictl serve on|off  # опублікувати чи прибрати адресу в tailnet
deploy/sage/tududictl seed          # сфери, проєкти, збережені подання (без задач); структура — з ~/.config/tududi/structure.json, інакше з structure.example.json
deploy/sage/tududictl ai-key NAME   # ключ API для ШІ-агента у ~/.config/tududi/ai-keys/NAME.token
```

Усі контейнери мають `restart: unless-stopped`, а служби `docker`, `containerd` і `tailscaled` увімкнено. Тому після перезавантаження стек і адреса в tailnet піднімаються самі. Налаштування `tailscale serve --bg` зберігається між перезапусками.

## Резервні копії й відновлення

- Контейнер `backup` раз на добу записує `pg_dump` у `backups/db/` і зберігає копії 14 днів (`BACKUP_KEEP_DAYS`).
- `tududictl backup` робить копію негайно. `deploy` і `restore` роблять її самі перед зміною.
- Перевірка копії без ризику: `tududictl restore-check FILE.sql.gz`. Команда відновлює копію в окрему базу й порівнює кількість записів із живою.
- Відновлення: `tududictl restore FILE.sql.gz --yes`. Команда замінює живу базу після свіжої резервної копії.
- Вкладення лежать у `uploads/`. Їх копіює звичайне резервування домашнього каталогу.
- Експорт JSON із профілю (Import/Export) містить також поля пріоритету.

## Оновлення з upstream

```sh
git fetch upstream
git switch sage && git rebase upstream/main   # конфлікти розв'язати, зберігши обидві зміни
npm ci && npm run backend:test && npm run frontend:test   # бекенду потрібна PostgreSQL (DATABASE_URL)
deploy/sage/tududictl build && deploy/sage/tududictl deploy
```

Міграції застосовуються під час запуску контейнера. Міграція `20261218100000-add-priority-dimensions-and-ai-audit` лише додає стовпці й таблицю, а `down` їх прибирає. Зміни гілки зосереджено в нових модулях (`backend/modules/{priority,planning,ai-audit}`, `frontend/components/Priority`) і кількох точках підключення. Так rebase зачіпає мало upstream-файлів.

## Тривимірний пріоритет

- Задача має важливість (I), терміновість (U) і значущість (M), кожна від 0 до 5. Бал = `8·I + 5·U + 7·M` (0–100). Ваги, межі смуг і правила терміновості змінюються в «Профіль → Планування → Priority score».
- У режимі `auto` терміновість також виводиться з дати й оцінки часу: береться більше з двох значень. У режимі `manual` діє лише задане значення.
- В інтерфейсі пріоритет задачі задають лише повзунки 1–5 для кожного виміру: у блоці «Пріоритет» на сторінці задачі, у бічній панелі (зберігаються з кнопкою «Оновити») і в розгорнутому рядку (кнопка з балом або «Оцінити»). Повзунок зберігає значення, коли його відпустити; × скидає вимір до «не оцінено». Значення 0 з API показується як 0.
- Старий пріоритет «Низький / Середній / Високий» більше не редагується. Для оціненої задачі сервер виводить його з балу: від межі «високий» (60) — високий, від межі «середній» (40) — середній, нижче — низький. У задачі без оцінки він лишається, як був, і в рядках не показується.
- «Критично» дає бал 100. «Перевизначення» задає бал вручну. «Жорсткий дедлайн» забороняє ШІ переносити дату. Замок забороняє ШІ змінювати пріоритет.
- Матриця Айзенхауера розміщує оцінені задачі за важливістю й терміновістю, а неоцінені — за старим пріоритетом і тегом `urgent`. Перетягування оцінює задачу: важливість стає рівною межі «важливо» або на 1 нижчою, терміновість піднімається до межі «терміново» або, під час виходу з терміновості, ставиться вручну на 1 нижче. Тег `urgent` більше не додається, але знімається, коли задача виходить із терміновості.
- Бал зберігається в БД і щогодини перераховується, бо терміновість залежить від часу. Ранжування, огляди й пояснення рахуються свіжими під час запиту.

## REST і MCP

- REST: `/api/...` (і `/api/v1/...`). Swagger: `/api-docs` (після входу). Нові маршрути:
  - `GET/PUT /priority/settings`, `POST /priority/settings/reset`, `POST /priority/recalculate`
  - `GET /priority/tasks` (сортування й фільтри за виміром), `GET /task/:uid/priority` (пояснення)
  - `GET /planning/{context,daily-brief,daily-review,weekly-review,backlog-review,strategic-review,attention,duplicates}`
  - `GET /reports/life?period=day|week|month|year`, `POST /tasks/batch`, `GET /ai-audit`
  - `GET /tasks?type=overdue|backlog`, `order_by=priority_score|importance|urgency_effective|meaningfulness:desc`, фільтри `min_score`, `importance_min`, `urgency_min`, `meaningfulness_min`
- MCP: `POST /api/mcp`, Streamable HTTP без стану. Автентифікація:
  - OAuth 2.1 з динамічною реєстрацією клієнта й PKCE S256; метадані в `/.well-known/oauth-authorization-server`
  - або `Authorization: Bearer <ключ API>`
- Ключі API: «Профіль → API keys». Позначка «For an AI agent» вмикає правила ШІ й для REST.

## Правила для ШІ

ШІ-клієнтом вважається будь-який виклик MCP, з’єднання OAuth або ключ API з позначкою ШІ. Для нього діють такі обмеження:

- Не видаляє: інструментів `delete_*` і `remove_*` немає, а REST `DELETE` повертає 403. Дозволити можна змінною `TUDUDI_AI_ALLOW_DELETE=true` у `tududi.env`.
- Не надсилає список `subtasks` у `PATCH /task/:uid`, бо він видаляє пропущені підзадачі. Не змінює повторюваної задачі так, щоб це видалило й перегенерувало її майбутні повторення.
- Не створює й не змінює публічних посилань (`public-share`).
- Не змінює налаштувань облікового запису, ключів, резервних копій і адміністрування.
- Не змінює пріоритету під замком і не ставить замка.
- Не переносить і не знімає жорсткий дедлайн, не змінює його розкладу й не пропускає повторення. Ставить жорсткий дедлайн лише з `user_confirmed=true`.
- Оцінки, які поставив користувач, перевизначення й налаштування пріоритету змінює лише з `user_confirmed=true`.
- Кожна спроба запису, зокрема відхилена, потрапляє в журнал аудиту: `GET /api/ai-audit` або MCP `list_ai_audit_log`.

## Відомі обмеження

- Доступ лише з tailnet. Хмарний ChatGPT цю адресу не бачить; варіанти підключення — у `mini-cat/CONNECTION.md`.
- Справжнє перезавантаження комп’ютера не перевірено; перевірено автоматичні перезапуски контейнерів.
- Сповіщення, пошта й зовнішні інтеграції не налаштовані.
