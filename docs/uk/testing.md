> Український переклад. Оригінал англійською: [testing.md](../testing.md)

# Вимоги до тестування

[← Назад до змісту](../../CLAUDE.md)

---

## Організація тестів

```
/backend/tests/
├── unit/                      # Unit tests for isolated logic
│   ├── models/               # Model tests
│   │   ├── task.test.js
│   │   ├── project.test.js
│   │   ├── user.test.js
│   │   └── ...
│   ├── middleware/           # Middleware tests
│   │   ├── auth.test.js
│   │   └── authorize.test.js
│   ├── services/             # Service tests
│   │   ├── permissionsService.test.js
│   │   ├── applyPerms.test.js
│   │   └── ...
│   └── utils/                # Utility tests
│       ├── timezone-utils.test.js
│       ├── slug-utils.test.js
│       ├── attachment-utils.test.js
│       └── migration-utils.test.js
│
├── integration/              # Integration tests for API endpoints (flat, 110+ files)
│   ├── tasks.test.js
│   ├── projects.test.js
│   ├── areas.test.js
│   ├── comments.test.js
│   ├── mcp/                  # MCP tool tests
│   └── ...
│

/e2e/tests/                   # E2E tests (Playwright)
├── caldav-client.spec.ts
├── inbox.spec.ts
├── notes-editor.spec.ts
├── registration.spec.ts
├── share-target.spec.ts
└── today-view.spec.ts

/frontend/__tests__/          # Frontend tests
├── setup.ts                 # Test configuration
└── components/
    └── ... (component tests)
```

---

## Запуск тестів

### Бекенд-тести

Для набору бекенд-тестів потрібен сервер PostgreSQL. Задайте `DATABASE_URL` (у `backend/.env` або в оболонці); з нього автоматично створюється одна база даних на кожного воркера Jest.

```bash
# Run all backend tests
npm test
# or
npm run backend:test

# Run specific test file
npm test -- backend/tests/unit/models/task.test.js

# Run with coverage
npm run test:coverage

# Watch mode (re-run on file changes)
npm run test:watch

```

### Фронтенд-тести

```bash
# Run frontend tests
npm run frontend:test

# Watch mode
npm run frontend:test -- --watch
```

### E2E-тести

E2E-тести також працюють із PostgreSQL: скрипти в `e2e/bin` використовують `DATABASE_URL`, типово з базою даних `tududi_e2e`, і очищають її перед кожним запуском.

```bash
# Headless mode (default)
npm run test:ui

# Headed mode (see browser)
npm run test:ui:headed

# Specific test file
npx playwright test e2e/tests/inbox.spec.ts

# Debug mode
npx playwright test --debug
```

### Перевірки перед push

```bash
# Run all checks before committing/pushing
npm run pre-push

# This runs:
# - ESLint checks
# - Prettier formatting
# - Backend tests
# - Type checking (if applicable)
```

---

## Вимоги до тестування

### Для виправлень помилок

**ОБОВ’ЯЗКОВО додайте тест**, який виявив би цю помилку.

**Порядок дій:**
1. Напишіть тест, що падає й демонструє помилку
2. Виправте помилку
3. Переконайтеся, що тест тепер проходить
4. Надішліть PR і з тестом, і з виправленням

**Приклад:**
```javascript
// Test for bug: completed tasks showing in Today view
it('should not return completed tasks in Today view', async () => {
  // Arrange - Create completed task
  await Task.create({
    name: 'Completed Task',
    status: 2, // completed
    due_date: new Date().toISOString().split('T')[0],
    user_id: user.id
  });

  // Act - Get today's tasks
  const response = await request(app)
    .get('/api/v1/tasks/today')
    .set('Cookie', authCookie);

  // Assert - No completed tasks
  expect(response.status).toBe(200);
  const completedTasks = response.body.filter(t => t.status === 2);
  expect(completedTasks.length).toBe(0);
});
```

### Для нових можливостей

**БАЖАНО додати відповідні тести**, що покривають:
- Щасливий шлях (успішний випадок)
- Типові крайні випадки
- Умови помилок

**Тестувати не обов’язково:**
- Кожну можливу комбінацію
- Внутрішню будову фреймворків
- Поведінку сторонніх бібліотек

---

## Шаблони тестів

### Інтеграційний бекенд-тест

**Шаблон Arrange-Act-Assert (підготувати — виконати — перевірити):**

```javascript
// /backend/tests/integration/tasks.test.js
const request = require('supertest');
const app = require('../../../app');
const { Task, User } = require('../../../models');

describe('Task API', () => {
  let user;
  let authCookie;

  beforeEach(async () => {
    // Setup: Create user and authenticate
    user = await User.create({
      email: 'test@example.com',
      password: 'password123'
    });

    const res = await request(app)
      .post('/api/login')
      .send({ email: 'test@example.com', password: 'password123' });
    authCookie = res.headers['set-cookie'];
  });

  afterEach(async () => {
    // Cleanup
    await Task.destroy({ where: {} });
    await User.destroy({ where: {} });
  });

  it('should create task with valid data', async () => {
    // Arrange
    const taskData = {
      name: 'Test Task',
      priority: 1,
      due_date: '2026-03-15'
    };

    // Act
    const response = await request(app)
      .post('/api/v1/task')
      .set('Cookie', authCookie)
      .send(taskData);

    // Assert
    expect(response.status).toBe(201);
    expect(response.body.name).toBe('Test Task');
    expect(response.body.priority).toBe(1);

    // Verify in database
    const task = await Task.findOne({ where: { name: 'Test Task' } });
    expect(task).not.toBeNull();
    expect(task.user_id).toBe(user.id);
  });

  it('should return 400 for missing name', async () => {
    // Arrange
    const invalidData = { priority: 1 };

    // Act
    const response = await request(app)
      .post('/api/v1/task')
      .set('Cookie', authCookie)
      .send(invalidData);

    // Assert
    expect(response.status).toBe(400);
    expect(response.body.error).toBeDefined();
  });

  it('should return 404 for non-existent task', async () => {
    // Act
    const response = await request(app)
      .get('/api/v1/task/99999')
      .set('Cookie', authCookie);

    // Assert
    expect(response.status).toBe(404);
  });
});
```

### Модульний бекенд-тест

```javascript
// /backend/tests/unit/utils/timezone-utils.test.js
const { getTodayBoundsInUTC } = require('../../../utils/timezone-utils');

describe('timezone-utils', () => {
  describe('getTodayBoundsInUTC', () => {
    it('should return UTC bounds for today in given timezone', () => {
      // Arrange
      const timezone = 'America/New_York';

      // Act
      const { startOfDay, endOfDay } = getTodayBoundsInUTC(timezone);

      // Assert
      expect(startOfDay).toBeInstanceOf(Date);
      expect(endOfDay).toBeInstanceOf(Date);
      expect(endOfDay.getTime()).toBeGreaterThan(startOfDay.getTime());
    });

    it('should handle invalid timezone gracefully', () => {
      // Arrange
      const invalidTimezone = 'Invalid/Timezone';

      // Act & Assert
      expect(() => getTodayBoundsInUTC(invalidTimezone)).not.toThrow();
    });
  });
});
```

### Тест фронтенд-компонента

```typescript
// /frontend/components/Task/__tests__/TaskItem.test.tsx (illustrative; see TaskRow.test.tsx for a real one)
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskItem } from '../TaskItem';
import { Task } from '../../../entities/Task';

describe('TaskItem', () => {
  const mockTask: Task = {
    id: 1,
    uid: 'test-uid-123',
    name: 'Test Task',
    completed: false,
    priority: 1,
    due_date: '2026-03-15'
  };

  it('renders task name', () => {
    // Act
    render(<TaskItem task={mockTask} onUpdate={jest.fn()} />);

    // Assert
    expect(screen.getByText('Test Task')).toBeInTheDocument();
  });

  it('shows priority badge', () => {
    // Act
    render(<TaskItem task={mockTask} onUpdate={jest.fn()} />);

    // Assert
    expect(screen.getByText('Medium')).toBeInTheDocument();
  });

  it('calls onUpdate when checkbox is clicked', () => {
    // Arrange
    const mockOnUpdate = jest.fn();
    render(<TaskItem task={mockTask} onUpdate={mockOnUpdate} />);

    // Act
    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);

    // Assert
    expect(mockOnUpdate).toHaveBeenCalledWith({
      ...mockTask,
      completed: true
    });
  });

  it('applies completed styling when task is done', () => {
    // Arrange
    const completedTask = { ...mockTask, completed: true };

    // Act
    render(<TaskItem task={completedTask} onUpdate={jest.fn()} />);

    // Assert
    const taskElement = screen.getByText('Test Task').closest('div');
    expect(taskElement).toHaveClass('line-through');
    expect(taskElement).toHaveClass('opacity-50');
  });
});
```

### E2E-тест (Playwright)

```typescript
// /e2e/tests/tasks.spec.ts (illustrative; see inbox.spec.ts for a real one)
import { test, expect } from '@playwright/test';

test.describe('Task Management', () => {
  test.beforeEach(async ({ page }) => {
    // Login before each test
    await page.goto('http://localhost:8080/login');
    await page.fill('input[name="email"]', 'test@example.com');
    await page.fill('input[name="password"]', 'password123');
    await page.click('button[type="submit"]');
    await page.waitForURL('**/tasks');
  });

  test('should create new task', async ({ page }) => {
    // Arrange
    await page.click('button:has-text("New Task")');

    // Act
    await page.fill('input[name="name"]', 'E2E Test Task');
    await page.selectOption('select[name="priority"]', '1');
    await page.fill('input[name="due_date"]', '2026-03-15');
    await page.click('button:has-text("Save")');

    // Assert
    await expect(page.locator('text=E2E Test Task')).toBeVisible();
  });

  test('should complete task', async ({ page }) => {
    // Arrange - Create a task first
    await page.click('button:has-text("New Task")');
    await page.fill('input[name="name"]', 'Task to Complete');
    await page.click('button:has-text("Save")');

    // Act - Complete the task
    const taskItem = page.locator('text=Task to Complete').locator('..');
    await taskItem.locator('input[type="checkbox"]').check();

    // Assert
    await expect(taskItem).toHaveClass(/line-through/);
  });

  test('should filter tasks by priority', async ({ page }) => {
    // Arrange - Create tasks with different priorities
    await createTask(page, 'High Priority Task', 2);
    await createTask(page, 'Low Priority Task', 0);

    // Act - Filter by high priority
    await page.selectOption('select[name="priority_filter"]', '2');

    // Assert
    await expect(page.locator('text=High Priority Task')).toBeVisible();
    await expect(page.locator('text=Low Priority Task')).not.toBeVisible();
  });
});

async function createTask(page, name: string, priority: number) {
  await page.click('button:has-text("New Task")');
  await page.fill('input[name="name"]', name);
  await page.selectOption('select[name="priority"]', priority.toString());
  await page.click('button:has-text("Save")');
  await page.waitForSelector(`text=${name}`);
}
```

---

## Тестова база даних

Бекенд-тести ніколи не чіпають базу даних розробки. `backend/tests/helpers/setup.js` виконується раз на кожен тестовий файл і:

- Використовує одну базу даних на кожного воркера Jest, названу `<db>_w<workerId>` за базою даних у `DATABASE_URL` і створену `tests/helpers/globalSetup.js`
- Створює схему через `sequelize.sync({ force: true })` у `beforeAll` (міграції в тестах не виконуються)
- Очищає всі таблиці між тестами в `beforeEach` (`truncateTables` з `utils/db-dialect.js`)

Запустіть набір тестів локально так:

```bash
docker run -d -p 5432:5432 -e POSTGRES_USER=tududi -e POSTGRES_PASSWORD=tududi -e POSTGRES_DB=tududi_test postgres:16-alpine
DATABASE_URL=postgres://tududi:tududi@localhost:5432/tududi_test npm run backend:test
```

Два одночасні запуски з тим самим `DATABASE_URL` спільно використовують бази даних воркерів і скидають таблиці один одному. Для другого запуску використайте іншу назву бази даних.

CI запускає набір тестів проти служби `postgres:16-alpine` у `.github/workflows/ci.yml`.

### Перевірки запуску

Два тести охоплюють те, як `cmd/start.sh` поводиться з наявними даними:

- `tests/unit/scripts/legacy-sqlite-guard.test.js` запускає `scripts/db-prepare.js` і `scripts/with-db-lock.js` та перевіряє, що заповнений файл SQLite версії 1.x зупиняє запуск до будь-якого підключення до PostgreSQL, якщо не задано `TUDUDI_ALLOW_DIALECT_SWITCH=true`.
- `tests/integration/db-prepare-upgrade-gate.test.js` запускає `scripts/db-prepare.js` проти наявної бази даних і перевіряє, що базу без найновішої архівованої міграції 1.x відхиляють, а ту, що її має, беруть у роботу.

**Приклад очищення:**
```javascript
afterEach(async () => {
  // Clean up test data
  await Task.destroy({ where: {} });
  await Project.destroy({ where: {} });
  await User.destroy({ where: {} });
});
```

---

## Мокування

### Мокування зовнішніх служб

```javascript
// Mock email service in tests
jest.mock('../../../services/emailService', () => ({
  sendEmail: jest.fn().mockResolvedValue(true)
}));

it('should send notification email', async () => {
  const emailService = require('../../../services/emailService');
  
  await taskService.create({ name: 'Task', notify: true }, userId);
  
  expect(emailService.sendEmail).toHaveBeenCalled();
});
```

### Мокування викликів API у фронтенді

```typescript
import { rest } from 'msw';
import { setupServer } from 'msw/node';

const server = setupServer(
  rest.get('/api/v1/tasks', (req, res, ctx) => {
    return res(ctx.json([
      { id: 1, name: 'Mocked Task' }
    ]));
  })
);

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
```

---

## Цілі покриття

Хоч це й не вимагається суворо, прагніть до:
- **Критичні шляхи:** покриття 80%+
- **Бізнес-логіка:** покриття 70%+
- **Компоненти інтерфейсу:** покриття 50%+

**Автентифікацію й авторизацію підтримують на 100%** (рядки й гілки):
`middleware/{auth,authorize,csrf,roles,uploadsAccess,rateLimiter,captcha}.js`,
`modules/auth`, `modules/oidc`, `modules/users/apiTokenService.js`,
`modules/mcp/middleware.js`, сервіси адміністратора, учасників, посилань для входу,
спільного доступу й груп, а також `services/{permissions*,permissionSources,roles,accounts,session,workspaceMembers,groupSharing,applyPerms}`.
Їхні крайні випадки містяться у файлах `*-edge-cases.test.js` поруч з іншими
модульними тестами. Jest відображає пакет `jose`, що є лише ESM, на заглушку
(`tests/mocks/jose.js`), тож підписи токенів Bearer по-справжньому перевіряє
`tests/helpers/oidcRealTokenCheck.js`, який `service-tokens.test.js` запускає
у звичайному процесі Node. Перевірте зміну так:

```bash
cd backend && NODE_ENV=test npx jest --coverage \
  --collectCoverageFrom='modules/auth/*.js' --collectCoverageFrom='modules/oidc/*.js' # add the files you touched
```

**Запуск звіту про покриття:**
```bash
npm run test:coverage

# Open HTML report
open coverage/index.html
```

---

## Перед надсиланням PR

✅ Усі тести проходять:
```bash
npm test
npm run test:ui
```

✅ Немає помилок лінтингу:
```bash
npm run lint
```

✅ Код відформатовано:
```bash
npm run format:fix
```

✅ Виконано перевірки перед push:
```bash
npm run pre-push
```

---

[← Назад до змісту](../../CLAUDE.md)
