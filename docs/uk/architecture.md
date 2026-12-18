> Український переклад. Оригінал англійською: [architecture.md](../architecture.md)

# Огляд архітектури

[← Назад до змісту](../../CLAUDE.md)

---

## Технологічний стек

### Стек фронтенда

- **Фреймворк:** React 18.3.1
- **Мова:** TypeScript 5.6.2
- **Інструмент збирання:** Webpack 5 з гарячою заміною модулів
- **Стилізація:** Tailwind CSS 3.4.13 + Heroicons
- **Керування станом:** Zustand 5.0.3 (глобальний стан), SWR 2.2.5 (стан сервера)
- **Маршрутизація:** React Router DOM 6.26.2
- **Інтернаціоналізація:** i18next + react-i18next (26 мов)
- **Діаграми й аналітика:** Recharts 2.15.4
- **Перетягування:** @dnd-kit (задачі з сортуванням)
- **Розробка:** webpack-dev-server із налаштуванням проксі

### Стек бекенда

- **Фреймворк:** Express.js 4.21.2
- **ORM:** Sequelize 6.37.7
- **База даних:** PostgreSQL 14+ через `DATABASE_URL` (обов'язково, дивіться [database.md](database.md))
- **Автентифікація:** bcrypt + express-session + connect-session-sequelize
- **Безпека:** Helmet, CORS, express-rate-limit
- **Документація API:** Swagger (swagger-jsdoc + swagger-ui-express)
- **Завантаження файлів:** Multer
- **Електронна пошта:** Nodemailer 7.0.10
- **Планування:** node-cron 4.1.0 (для повторюваних задач)
- **Дата й час:** date-fns 4.1.0 + date-fns-tz

### Стек тестування

- **Бекенд:** Jest + Supertest + supertest-session
- **Фронтенд:** Jest + React Testing Library
- **E2E:** Playwright
- **Лінтинг:** ESLint 8 + Prettier 3.6.2

---

## Потік запитів

### Режим розробки

```mermaid
graph TD
    Browser["Browser<br>http://localhost:8080"] --> WebpackDev["Webpack Dev Server<br>Port: 8080<br>- Hot reload<br>- Proxy /api/*<br>- Proxy /locales/*"]
    WebpackDev -->|Proxies requests| Express["Express Server<br>Port: 3002<br>- API endpoints<br>- Session auth<br>- Rate limiting"]
    Express --> Sequelize["Sequelize ORM<br>- Model layer<br>- Relationships<br>- Migrations"]
    Sequelize --> Database["PostgreSQL<br>via DATABASE_URL"]

    style Browser fill:#1e3a5f,stroke:#4a9eff,color:#fff
    style WebpackDev fill:#5f4a1e,stroke:#ffa94a,color:#fff
    style Express fill:#5f1e4a,stroke:#ff4a9e,color:#fff
    style Sequelize fill:#1e5f1e,stroke:#4aff4a,color:#fff
    style Database fill:#4a1e5f,stroke:#9e4aff,color:#fff
```

### Робочий режим

```mermaid
graph LR
    Browser["Browser"] --> Express["Express Server<br>Port 3002"]
    Express -->|Static files| Dist["/dist<br>compiled React app"]
    Express -->|/api routes| API["API Layer"]
    API --> Sequelize["Sequelize"]
    Sequelize --> Database["PostgreSQL"]

    style Browser fill:#1e3a5f,stroke:#4a9eff,color:#fff
    style Express fill:#5f1e4a,stroke:#ff4a9e,color:#fff
    style Dist fill:#5f4a1e,stroke:#ffa94a,color:#fff
    style API fill:#1e5f1e,stroke:#4aff4a,color:#fff
    style Sequelize fill:#1e5f1e,stroke:#4aff4a,color:#fff
    style Database fill:#4a1e5f,stroke:#9e4aff,color:#fff
```

З'єднання береться з `DATABASE_URL` (або з окремих змінних `DB_*`), і tududi відмовляється запускатися без нього; дивіться [База даних (PostgreSQL)](16-postgresql.md) та [database.md](database.md).

---

## Ієрархія моделі даних

```mermaid
graph TD
    User["User<br>Authentication, Settings, Timezone"]
    Area["Area<br>Work, Personal, Health"]
    Project["Project<br>Website Redesign, Marketing Campaign"]
    Task["Task<br>Design Homepage, Write Blog Post"]
    Subtask["Subtask<br>Create mockup, Get feedback"]
    Tag["Tag<br>urgent, design, bug"]
    Note["Note"]
    RecurringCompletion["RecurringCompletion<br>Completion history"]
    TaskEvent["TaskEvent<br>Audit log"]
    TaskAttachment["TaskAttachment<br>File attachments"]

    User -->|1:N| Area
    Area -->|1:N| Project
    Project -->|1:N| Task
    Task -->|1:N| Subtask

    Project -.->|N:M| Tag
    Task -.->|N:M| Tag
    Note -.->|N:M| Tag

    Project -->|1:N| Note

    Task -->|1:N| RecurringCompletion
    Task -->|1:N| TaskEvent
    Task -->|1:N| TaskAttachment

    Task -.->|"parent_task_id<br>self-referential"| Task
    Task -.->|"recurring_parent_id<br>self-referential"| Task

    style User fill:#1e3a5f,stroke:#4a9eff,color:#fff
    style Area fill:#5f4a1e,stroke:#ffa94a,color:#fff
    style Project fill:#5f1e4a,stroke:#ff4a9e,color:#fff
    style Task fill:#1e5f1e,stroke:#4aff4a,color:#fff
    style Subtask fill:#1e5f1e,stroke:#4aff4a,color:#fff
    style Tag fill:#4a1e5f,stroke:#9e4aff,color:#fff
    style Note fill:#5f4a1e,stroke:#ffa94a,color:#fff
    style RecurringCompletion fill:#2a2a2a,stroke:#666,color:#ccc
    style TaskEvent fill:#2a2a2a,stroke:#666,color:#ccc
    style TaskAttachment fill:#2a2a2a,stroke:#666,color:#ccc
```

**Умовні позначення зв'язків:**
- Суцільні лінії (→) позначають зв'язки «один до багатьох» (1:N)
- Пунктирні лінії (-.→) позначають зв'язки «багато до багатьох» (N:M) або особливі зв'язки

**Особливі зв'язки задач:**
- `parent_task_id`: пов'язує підзадачі з батьківською задачею (самопосилання)
- `recurring_parent_id`: пов'язує екземпляри повторень із початковим шаблоном (самопосилання)

---

## Автентифікація й авторизація

### Два методи автентифікації

**1. На основі сесій (основний — вебінтерфейс)**

- Сесія Express зі сховищем Sequelize
- Cookie HttpOnly (термін дії 30 днів)
- Дані сесії зберігаються в таблиці бази даних
- SameSite: 'lax' для захисту від CSRF
- Реалізація: `/backend/middleware/auth.js`

**Потік:**
```
1. User logs in with email/password
2. bcrypt verifies password hash
3. Session created and stored in database
4. Session cookie sent to browser
5. Subsequent requests include cookie
6. Middleware validates session and attaches user
```

**2. Токен Bearer (доступ до API)**

- Персональні токени API для автоматизації та інтеграцій
- Формат: `Authorization: Bearer YOUR_TOKEN`
- Префікс токена: `tt_` + 64 шістнадцяткові символи
- Зберігається в базі даних як хеш bcrypt
- Необов'язковий строк дії та можливості (JSON)
- Генерується у вебінтерфейсі: Профіль > Токени API

**Потік:**
```
1. User generates token in web interface
2. Token hash stored with prefix (first 12 chars)
3. API requests include: Authorization: Bearer tt_xxx...
4. Middleware validates token hash
5. Updates last_used_at timestamp
6. Attaches user to request
```

**3. OAuth2 JWT Bearer (сервер ресурсів)**

- Приймає токени доступу JWT, видані налаштованим провайдером OIDC
- Вмикається, коли `OIDC_ENABLED=true` і задано `OIDC_ISSUER_URL`
- Токен перевіряється за кінцевою точкою JWKS провайдера
- Твердження суб'єкта (`sub`) зіставляється з пов'язаним записом `OIDCIdentity`
- Документ виявлення RFC 9728 віддається за адресою `/.well-known/oauth-protected-resource`, коли вбудований сервер OAuth нижче вимкнено

**4. Токени доступу OAuth для MCP (вбудований сервер авторизації)**

- Власний сервер OAuth 2.1 tududi для клієнтів MCP (конектори claude.ai, ChatGPT, застосунки Claude): `/oauth/register`, `/oauth/authorize`, `/oauth/token`, `/oauth/revoke`, побудований на обробниках MCP SDK (`backend/modules/oauth/`)
- Увімкнений, коли публічна URL-адреса — https або localhost і задано ключ шифрування; `TUDUDI_MCP_OAUTH=false` вимикає його
- Токени доступу (`tto_`, 1 година) і токени оновлення (`ttr_`, 90 днів, з ротацією) зберігаються як хеші SHA-256 в `oauth_grants`
- Дійсні лише на `/api/mcp`; будь-який інший шлях відповідає 403
- `WWW-Authenticate` у відповіді 401 вказує на `/.well-known/oauth-protected-resource/api/mcp`
- Дивіться [Інтеграція MCP](14-mcp-integration.md#підключення-через-oauth-claudeai-chatgpt-застосунки-claude)

### Система дозволів

**Рівні дозволів:**
- `NONE` (0) — немає доступу
- `RO` (1) — доступ лише для читання
- `RW` (2) — доступ для читання й запису
- `ADMIN` (3) — повний адміністративний доступ

**Правила доступу:**

1. **Володіння** → автоматичний доступ RW
   - Користувач має RW до ресурсів, які створив

2. **Спільний доступ** → надається через модель Permission (прямий доступ) і `group_permissions` (доступ для груп)
   - Спільний доступ надає RO або RW; `ADMIN` є в переліку доступів, але API спільного доступу його не видає
   - Спільний доступ — це запрошення в очікуванні, доки отримувач його не прийме
   - resource_type: 'project', 'task', 'note', 'area', 'goal'
   - resource_uid: унікальний ідентифікатор
   - Читайте спільний доступ через `permissionSources`, ніколи через самий лише `Permission` (дивіться [Групи користувачів](18-user-groups.md))

3. **Успадкування**
   - Задачі успадковують доступ від батьківського проєкту
   - Нотатки успадковують доступ від батьківського проєкту
   - Підзадачі успадковують доступ від батьківської задачі

**Проміжне ПЗ авторизації:**
```javascript
// Location: /backend/middleware/authorize.js

hasAccess(requiredAccess, resourceType, getResourceUid, options)

// Usage in routes:
router.get('/task/:id',
  hasAccess('ro', 'task', (req) => req.params.id),
  async (req, res) => { ... }
);
```

---

## Огляд основних модулів

### Модулі бекенда (усього 36)

Розташовані в `/backend/modules/`, кожен дотримується однакової архітектури:

| Модуль | Призначення | Складність |
|--------|---------|------------|
| **tasks** | Керування задачами, підзадачі, повторення, списки «Сьогодні»/«Майбутні» | Висока — найскладніший модуль |
| **projects** | CRUD та організація проєктів | Середня |
| **areas** | Категоризація за областями | Низька |
| **goals** | Цілі рівня результатів між областями та проєктами | Середня |
| **notes** | Система нотаток, публічні посилання на нотатки | Середня |
| **tags** | Система тегів, системні теги `today`/`someday` | Низька |
| **comments** | Коментарі до задач, відповіді, @згадки, реакції | Середня |
| **templates** | Шаблони проєктів і необов'язковий маркетплейс | Середня |
| **habits** | Відстеження звичок | Середня |
| **inbox** | Вхідні для швидкого захоплення | Низька |
| **views** | Збережені власні перегляди | Низька |
| **search** | Універсальний пошук | Середня |
| **reports** | Звіт GTD (`/api/reports/gtd`) | Низька |
| **everyone** | Дошка «Усі» для всіх учасників | Середня |
| **people** | Контакти та люди, яких можна призначати | Середня |
| **members** | Учасники робочого простору, посилання для входу для учасників без електронної пошти | Середня |
| **groups** | Групи користувачів, якими керує адміністратор | Середня |
| **shares** | Спільний доступ, запрошення та дозволи | Висока |
| **users** | Профіль і налаштування користувача | Середня |
| **auth** | Автентифікація (вхід/реєстрація/скидання пароля) | Середня |
| **oidc** | Вхід через OIDC/SSO, провайдери налаштовуються в базі даних | Висока |
| **oauth** | Метадані захищеного ресурсу OAuth2 для токенів JWT bearer | Низька |
| **admin** | Адміністративні операції (користувачі, ролі, панель) | Середня |
| **admin-ai-usage** | Перегляд адміністратором використання токенів ШІ (хмарний режим) | Низька |
| **ai-assistant** | Щоденний брифінг, інсайти щодо задач і проєктів | Середня |
| **mcp** | Сервер Model Context Protocol (62 інструменти) | Висока |
| **caldav** | Сервер CalDAV і синхронізація віддалених календарів | Висока |
| **telegram** | Інтеграція з ботом Telegram | Середня |
| **notifications** | Сповіщення в застосунку | Середня |
| **backup** | Функціональність резервного копіювання й відновлення | Висока |
| **billing** | Підписки та ліміти тарифів (хмарний режим) | Середня |
| **landing** | Маркетингові сторінки, що віддаються для `TUDUDI_LANDING_HOSTS` | Низька |
| **demo** | Публічна демонстраційна пісочниця | Низька |
| **feature-flags** | Керування прапорцями функцій | Низька |
| **quotes** | Щоденні цитати | Низька |
| **url** | Отримання заголовків за URL (із захистом від SSRF) | Низька |

---

## Основні моменти схеми бази даних

**Понад 20 моделей Sequelize** у `/backend/models/`

**Основні таблиці:**
- **Users** — автентифікація, налаштування, уподобання
- **Areas** — організаційні категорії
- **Projects** — групування проєктів
- **Tasks** — головна сутність задачі (11 індексів для продуктивності)
- **Notes** — нотатки проєктів
- **Tags** — гнучке тегування
- **Permissions** — спільний доступ і контроль доступу
- **ApiTokens** — автентифікація API
- **RecurringCompletions** — історія повторюваних задач
- **TaskEvents** — журнал аудиту
- **TaskAttachments** — завантаження файлів
- **InboxItems** — швидке захоплення
- **Notifications** — сповіщення користувачів
- **Roles** — система ролей користувачів
- **Views** — збережені власні перегляди
- **Backups** — записи резервних копій
- **Settings** — конфігурація застосунку
- **Actions** — слід аудиту

**З'єднувальні таблиці (багато до багатьох):**
- tasks_tags
- notes_tags
- projects_tags

**Особливі поля в Tasks:**
- `recurrence_type`: daily, weekly, monthly, monthly_weekday, monthly_last_day
- `recurrence_interval`: власні інтервали (кожні 2 тижні тощо)
- `parent_task_id`: пов'язує підзадачі з батьківською (самопосилання)
- `recurring_parent_id`: пов'язує екземпляри повторень із початковим шаблоном

**Продуктивність:**
- Індекси таблиці Tasks для типових фільтрів (користувач, статус, термін, проєкт)
- Пул з'єднань через Sequelize (про розмір пулу та налаштування дивіться [16-postgresql.md](16-postgresql.md))

---

## Архітектура фронтенда

**Організація компонентів:**
- Структура за функціями в `/frontend/components/`
- Спільні компоненти в `/frontend/components/Shared/`
- Кожна функція має окремий каталог (Task/, Project/, Area/ тощо)

**Керування станом:**
- **Глобальний стан:** сховище Zustand (`/frontend/store/useStore.ts`)
  - Кеш задач
  - Кеш проєктів
  - Стан інтерфейсу (модальні вікна, фільтри, вибір)
- **Стан сервера:** SWR для отримання даних
  - Автоматична повторна перевірка
  - Оптимістичні оновлення
  - Керування кешем
- **Локальний стан:** React useState для даних окремих компонентів

**Ключові шаблони фронтенда:**
- Функціональні компоненти з хуками (без класових компонентів)
- Інтерфейси TypeScript у `/frontend/entities/`
- Сервіси API в `/frontend/utils/[resource]Service.ts`
- Власні хуки в `/frontend/hooks/`
- Провайдери контексту в `/frontend/contexts/`

---

## Архітектура PWA й офлайн-режиму

Tududi постачається як Progressive Web App, яку можна встановити. Повну специфікацію дивіться в [docs/15-pwa.md](15-pwa.md); ключові моменти з погляду архітектури:

- **`public/sw.js`** — це сервісний воркер. `CopyWebpackPlugin` копіює його до `dist/` без змін, і він віддається з кореневої області.
- **`public/manifest.json`** оголошує оболонку застосунку (назва, піктограми, режим відображення). Тег `<link rel="manifest">` міститься в `public/index.html`.
- Сервісний воркер реєструється **лише у робочому режимі** (`NODE_ENV === 'production'`) з `frontend/index.tsx`. Збірки для розробки активно скасовують реєстрацію будь-яких залишкових сервісних воркерів, щоб уникнути плутанини з кешем.
- `frontend/utils/swUtils.ts` надає `notifySwSession(userId)` і `notifySwClearCache()` — їх викликають під час входу й виходу відповідно, щоб підтримувати кеші в межах сесії.

**Стратегія кешування за типом запиту:**

| Запит | Стратегія |
|---------|----------|
| Статичні ресурси (JS, CSS, шрифти, зображення) | Спершу кеш, наповнення під час першого звернення до мережі |
| Запити API `GET` | Спершу мережа, резервний застарілий кеш офлайн |
| API `POST / PUT / DELETE` | Мережа; офлайн — додається в чергу IndexedDB і відтворюється через Background Sync |
| Навігація (`mode: navigate`) | Спершу мережа, резервна кешована оболонка `/` |

**Безпека сесії:** записи кешу API очищаються за 401/403, явного виходу або повідомлення `CLEAR_CACHE` через postMessage. Мутації в черзі позначаються числовим ID користувача; під час відтворення розбіжність ID сесії призводить до відкидання запису, а не до виконання під іншим суб'єктом.

---

[← Назад до змісту](../../CLAUDE.md)
