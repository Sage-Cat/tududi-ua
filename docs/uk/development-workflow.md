> Український переклад. Оригінал англійською: [development-workflow.md](../development-workflow.md)

# Процес розробки

[← Назад до змісту](../../CLAUDE.md)

---

## Початкове налаштування

### Вимоги

- **Node.js** v22+ (рекомендовано; перевірте поле engines у package.json)
- **npm** (постачається з Node.js)
- **Git**
- **PostgreSQL** 14+ (файл compose для розробки запускає його в Docker, див. нижче)

### Клонування та встановлення

```bash
# Clone repository
git clone https://github.com/chrisvel/tududi.git
cd tududi

# Install all dependencies
# This installs both frontend and backend dependencies (monorepo setup)
npm install
```

### Запуск PostgreSQL

```bash
# A local postgres:16-alpine on :5432 (user/password tududi, database tududi_dev)
docker compose -f docker-compose.dev.yml up -d db
```

Якщо 5432 уже слухає щось інше, запустіть базу командою `DEV_DB_PORT=5433 docker compose -f docker-compose.dev.yml up -d db` і далі використовуйте цей порт. Підійде будь-який PostgreSQL 14+. Вкажіть її в `backend/.env`:

```bash
DATABASE_URL=postgres://tududi:tududi@localhost:5432/tududi_dev
```

### Ініціалізація бази даних

```bash
# Create the schema in the database DATABASE_URL points at
npm run db:init

# This command:
# 1. Connects to DATABASE_URL (it must exist; it may be empty)
# 2. Creates every table, index and relationship from the models
```

### Створення тестового користувача (необов'язково)

```bash
npm run user:create

# Interactive prompts:
# - Email address
# - Password
# - Timezone (defaults to system timezone)
```

---

## Щоденна розробка

Під час розробки Tududi запускає два окремі процеси:

### Розробка з двома серверами

**Термінал 1 — бекенд (Express):**
```bash
npm run backend:dev

# Details:
# - Runs: nodemon backend/app.js
# - Server: http://localhost:3002
# - Auto-reloads: Yes (on file changes)
# - API endpoints: /api/v1/*
# - Swagger docs: /api-docs (after login)
```

**Термінал 2 — фронтенд (Webpack Dev Server):**
```bash
npm run frontend:dev

# Details:
# - Runs: webpack serve --mode development
# - Server: http://localhost:8080
# - Hot reload: Yes (React Fast Refresh)
# - Proxies /api/* to backend:3002
# - Proxies /locales/* to backend:3002
```

**Або запустіть обидва одночасно:**
```bash
npm start

# Runs both backend:dev and frontend:dev in parallel
# Uses 'concurrently' package
# Logs from both processes interleaved
```

### Доступ до застосунку

Відкрийте http://localhost:8080 у браузері.

**Увійдіть з такими даними:**
- Електронна пошта: та, яку ви задали під час db:init або user:create
- Пароль: той, який ви задали

---

## Змінні середовища

Створіть файл `/backend/.env` (його не відстежує git):

```bash
# Required
TUDUDI_SESSION_SECRET=your-random-secret-here-use-openssl-rand-hex-64
TUDUDI_USER_EMAIL=admin@example.com
TUDUDI_USER_PASSWORD=your-secure-password
# The admin user is created on startup if missing. An existing user's
# password is not overwritten (see scripts/user-create.js --update-password).

# Optional - Server config
NODE_ENV=development
# Required: the database (see docs/16-postgresql.md)
DATABASE_URL=postgres://tududi:tududi@localhost:5432/tududi_dev
FRONTEND_URL=http://localhost:8080
BACKEND_URL=http://localhost:3002
PORT=3002
HOST=0.0.0.0
FILE_UPLOAD_LIMIT_MB=10

# Optional - Email
ENABLE_EMAIL=false
EMAIL_SMTP_HOST=smtp.example.com
EMAIL_SMTP_PORT=587
EMAIL_SMTP_SECURE=false
EMAIL_FROM_ADDRESS=noreply@example.com
EMAIL_FROM_NAME=Tududi
# EMAIL_SMTP_USERNAME and EMAIL_SMTP_PASSWORD are optional. Leave both unset
# to use a passwordless SMTP relay (auth is skipped entirely in that case).
EMAIL_SMTP_USERNAME=user
EMAIL_SMTP_PASSWORD=pass

# Optional - AI Assistant (any OpenAI-compatible provider)
LLM_API_KEY=sk-...            # or OPENAI_API_KEY as fallback
LLM_BASE_URL=http://localhost:11434/v1  # omit to use OpenAI; set for Ollama etc.
LLM_MODEL=gpt-4o-mini         # model name for the chosen provider
LLM_MAX_TOKENS_DAILY_BRIEF=1500      # per-feature completion token caps,
LLM_MAX_TOKENS_TASK_INSIGHTS=1000    # raise if a reasoning model exhausts
LLM_MAX_TOKENS_PROJECT_INSIGHTS=600  # its budget before answering
LLM_DISABLE_THINKING=false    # true to send chat_template_kwargs.enable_thinking=false

# Optional - Integrations
DISABLE_TELEGRAM=false
TELEGRAM_ENABLED=false        # true turns Telegram on and shows it
# VAPID_PUBLIC_KEY=             # Web Push keys, generated and stored on
# VAPID_PRIVATE_KEY=            # first use when unset (docs/15-pwa.md)
# VAPID_SUBJECT=mailto:you@example.com
GOOGLE_CLIENT_ID=your-google-oauth-client-id
GOOGLE_CLIENT_SECRET=your-google-oauth-secret
GOOGLE_REDIRECT_URI=http://localhost:8080/auth/google/callback

# Optional - Features
DISABLE_SCHEDULER=false
SWAGGER_ENABLED=true
RATE_LIMITING_ENABLED=true

# Optional - Proxy (if behind reverse proxy)
TUDUDI_TRUST_PROXY=false
TUDUDI_ALLOWED_ORIGINS=http://localhost:8080

# Optional - Registration
REGISTRATION_TOKEN_EXPIRY_HOURS=24
# Refuse signups whose email domain cannot receive mail (MX lookup)
# REGISTRATION_MX_CHECK=true
# Password reset links stay valid this long
PASSWORD_RESET_TOKEN_EXPIRY_MINUTES=60
```

**Згенеруйте надійний секрет сеансу:**
```bash
openssl rand -hex 64
```

---

## Додавання нової функції (повний приклад)

**Приклад: додати до задач поле "estimated_time"**

Цей покроковий приклад показує всі файли, які потрібно змінити, щоб додати нове поле до наявної моделі.

### Крок 1: створення міграції бази даних

```bash
npm run migration:create -- --name add-estimated-time-to-tasks
```

Відредагуйте створений файл `/backend/migrations/YYYYMMDDHHMMSS-add-estimated-time-to-tasks.js`:

```javascript
'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('Tasks', 'estimated_time', {
      type: Sequelize.INTEGER, // minutes
      allowNull: true,
      defaultValue: null
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.removeColumn('Tasks', 'estimated_time');
  }
};
```

**Виконайте міграцію:**
```bash
npm run migration:run
```

### Крок 2: оновлення моделі Sequelize

Відредагуйте `/backend/models/task.js`:

```javascript
Task.init({
  // ... existing fields ...
  estimated_time: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: 'Estimated time in minutes'
  },
  // ... rest of fields ...
}, {
  sequelize,
  modelName: 'Task',
  tableName: 'Tasks'
});
```

### Крок 3: оновлення серіалізатора (відповідь API)

Відредагуйте `/backend/modules/tasks/core/serializers.js`:

```javascript
function serializeTask(task) {
  return {
    // ... existing fields ...
    estimated_time: task.estimated_time,
    // ... rest of fields ...
  };
}
```

### Крок 4: оновлення білдера (вхідні дані API)

Відредагуйте `/backend/modules/tasks/core/builders.js`:

```javascript
function buildTaskAttributes(data, userId) {
  const attributes = {
    // ... existing fields ...
    estimated_time: data.estimated_time ? parseInt(data.estimated_time, 10) : null,
    // ... rest of fields ...
  };
  
  return attributes;
}
```

### Крок 5: додавання валідації (необов'язково)

Якщо потрібна валідація, відредагуйте `/backend/modules/tasks/routes.js`:

```javascript
router.put('/task/:id', async (req, res, next) => {
  try {
    // Validate estimated_time
    if (req.body.estimated_time !== undefined) {
      const time = parseInt(req.body.estimated_time, 10);
      if (isNaN(time) || time < 0) {
        return res.status(400).json({
          error: 'Estimated time must be a positive number'
        });
      }
    }
    
    // ... rest of route handler ...
  } catch (error) {
    next(error);
  }
});
```

### Крок 6: оновлення документації Swagger

Відредагуйте `/backend/config/swagger.js`:

```javascript
// Find Task schema
components: {
  schemas: {
    Task: {
      type: 'object',
      properties: {
        // ... existing properties ...
        estimated_time: {
          type: 'integer',
          description: 'Estimated time in minutes',
          nullable: true,
          example: 30
        }
      }
    }
  }
}
```

### Крок 7: оновлення інтерфейсу TypeScript на фронтенді

Якщо інтерфейс TypeScript існує, відредагуйте `/frontend/entities/Task.ts`:

```typescript
export interface Task {
  // ... existing fields ...
  estimated_time: number | null;
  // ... rest of fields ...
}
```

### Крок 8: оновлення компонента фронтенду

Додайте секцію в `/frontend/components/Task/TaskForm/` (наприклад, `TaskEstimatedTimeSection.tsx`, за зразком `TaskDueDateSection.tsx`):

```typescript
// Add input field
<div className="mb-4">
  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
    Estimated Time (minutes)
  </label>
  <input
    type="number"
    min="0"
    value={task.estimated_time || ''}
    onChange={(e) => updateTask({
      ...task,
      estimated_time: e.target.value ? parseInt(e.target.value) : null
    })}
    className="mt-1 block w-full rounded-md border-gray-300 shadow-sm"
  />
</div>
```

### Крок 9: написання тестів

Додайте тести в `/backend/tests/integration/tasks.test.js`:

```javascript
it('should create task with estimated_time', async () => {
  const response = await request(app)
    .post('/api/v1/task')
    .set('Cookie', authCookie)
    .send({
      name: 'Task with estimate',
      estimated_time: 60
    });

  expect(response.status).toBe(201);
  expect(response.body.estimated_time).toBe(60);
});

it('should reject negative estimated_time', async () => {
  const response = await request(app)
    .post('/api/v1/task')
    .set('Cookie', authCookie)
    .send({
      name: 'Invalid task',
      estimated_time: -10
    });

  expect(response.status).toBe(400);
});
```

### Крок 10: запуск тестів і перевірок

```bash
# Run backend tests
npm run backend:test

# Run linting
npm run lint:fix

# Format code
npm run format:fix

# Run all pre-push checks
npm run pre-push
```

### Крок 11: коміт змін

```bash
git add .
git commit -m "Add estimated_time field to tasks

- Add database migration for estimated_time
- Update Task model and serializers
- Update Swagger documentation
- Add validation for positive values
- Add UI field in TaskForm component
- Add integration tests"
```

---

## Керування базою даних

Усі команди використовують `DATABASE_URL` з `backend/.env`.

```bash
# Verify the connection and create the schema if the database is empty
# (what cmd/start.sh runs before migrations)
npm run db:prepare

# Reset database (WIPES ALL DATA!)
npm run db:reset

# Seed development data
npm run db:seed

# Check migration status
npm run db:status

# Create new migration
npm run migration:create -- --name description

# Run pending migrations
npm run migration:run

# Rollback last migration
npm run migration:undo
```

---

## Якість коду

```bash
# Check linting
npm run lint

# Auto-fix linting issues
npm run lint:fix

# Format code with Prettier
npm run format:fix

# Run all pre-push checks
# (lint + format + tests)
npm run pre-push
```

---

## Тестування

```bash
# Backend tests
npm test
# or
npm run backend:test

# Frontend tests
npm run frontend:test

# E2E tests
npm run test:ui           # Headless
npm run test:ui:headed    # With browser visible

# Coverage report
npm run test:coverage

# Watch mode (during development)
npm run test:watch
```

---

## Стратегія гілок

За угодами з CONTRIBUTING.md:

```bash
# Feature branches
git checkout -b feature/description

# Bug fix branches
git checkout -b fix/description

# Refactoring branches
git checkout -b refactor/description

# Documentation branches
git checkout -b docs/description

# Test branches
git checkout -b test/description
```

### Приклад робочого процесу

```bash
# Create feature branch from main
git checkout main
git pull origin main
git checkout -b feature/estimated-time

# Make changes, run tests
npm run pre-push

# Commit changes
git add .
git commit -m "Add estimated time feature"

# Before PR: rebase on main
git checkout main
git pull origin main
git checkout feature/estimated-time
git rebase main

# Push and create PR
git push origin feature/estimated-time
```

---

## Збірка для продакшену

```bash
# Build frontend
npm run build

# Builds to: /dist/
# - Minified JavaScript
# - Optimized CSS
# - Hashed filenames for cache busting
```

### Docker для продакшену

```bash
# Build Docker image
docker build -t tududi:latest .

# Run container
docker run \
  -e DATABASE_URL=postgres://tududi:secret@your-db-host:5432/tududi \
  -e TUDUDI_USER_EMAIL=admin@example.com \
  -e TUDUDI_USER_PASSWORD=secure-password \
  -e TUDUDI_SESSION_SECRET=$(openssl rand -hex 64) \
  -v ~/tududi_uploads:/app/uploads \
  -v ~/tududi_backups:/app/backups \
  -p 3002:3002 \
  -d tududi:latest
```

---

## Усунення несправностей

### Порт уже зайнято

```bash
# Find process using port 3002
lsof -ti:3002

# Kill process
kill -9 $(lsof -ti:3002)

# Or use different port
PORT=3003 npm run backend:dev
```

### Починаємо спочатку з порожньою базою даних

```bash
# Stop all servers, then wipe and recreate the schema
npm run db:reset
```

Або видаліть і створіть базу даних заново (`dropdb`/`createdb`) та виконайте `npm run db:prepare`.

### Не вдається під'єднатися до бази даних

`ECONNREFUSED` під час запуску означає, що PostgreSQL не запущено або `DATABASE_URL` указує на неправильний хост чи порт. Запустіть його командою `docker compose -f docker-compose.dev.yml up -d db`.

### Модуль не знайдено

```bash
# Clean install
rm -rf node_modules package-lock.json
npm install
```

### Помилки збірки Webpack

```bash
# Clear webpack cache
rm -rf node_modules/.cache

# Rebuild
npm run frontend:dev
```

---

[← Назад до змісту](../../CLAUDE.md)
