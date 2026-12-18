> Український переклад. Оригінал англійською: [code-conventions.md](../code-conventions.md)

# Конвенції коду та шаблони

[← Назад до змісту](../../CLAUDE.md)

---

## Використання мов

- **Фронтенд:** TypeScript (файли `.tsx`, `.ts`)
- **Бекенд:** JavaScript з необов'язковими типами JSDoc (файли `.js`)
- **tsconfig.json:** лише для фронтенду, `"strict": false`

---

## Шаблони бекенду

### 1. Async/Await (без колбеків)

```javascript
// ✅ Good - Use async/await
async function getTasks(userId) {
  const tasks = await Task.findAll({ where: { user_id: userId } });
  return tasks;
}

// ❌ Bad - No callbacks
function getTasks(userId, callback) {
  Task.findAll({ where: { user_id: userId } })
    .then(tasks => callback(null, tasks))
    .catch(err => callback(err));
}
```

### 2. Шаблон «Репозиторій»

```javascript
// ✅ Good - Use repository
// In routes.js
const repository = require('./repository');
const task = await repository.findTaskById(req.params.id, req.currentUser.id);

// ❌ Bad - Don't access Model directly in routes
const { Task } = require('../../models');
const task = await Task.findByPk(req.params.id);
```

**Чому:** шаблон «Репозиторій» відокремлює доступ до даних від бізнес-логіки, спрощує тестування й централізує логіку запитів.

### 3. Обробка помилок

```javascript
// In routes.js
router.get('/task/:id', async (req, res, next) => {
  try {
    const task = await repository.findTaskById(req.params.id, req.currentUser.id);
    
    if (!task) {
      return res.status(404).json({ error: 'Task not found' });
    }
    
    res.json(task);
  } catch (error) {
    next(error); // Pass to global error handler
  }
});
```

**Завжди:**
- Використовуйте try/catch в обробниках маршрутів
- Передавайте помилки до `next(error)` для глобального обробника помилок
- Повертайте належні коди статусу HTTP
- Використовуйте власні класи помилок з `/backend/shared/errors/`

### 4. Шаблон «Сервіс»

```javascript
// Create singleton service or class
class TaskService {
  async create(data, userId) {
    // Validation
    if (!data.name) {
      throw new ValidationError('Task name is required');
    }

    // Business logic
    const task = await Task.create({ ...data, user_id: userId });

    // Additional operations
    await taskEventService.logEvent(task.id, 'created');

    return task;
  }
}

module.exports = new TaskService(); // Export singleton
```

---

## Шаблони фронтенду

### 1. Функціональні компоненти з хуками

```typescript
// ✅ Good - Functional component
import React, { useState, useEffect } from 'react';

interface TaskItemProps {
  task: Task;
  onUpdate: (task: Task) => void;
}

export const TaskItem: React.FC<TaskItemProps> = ({ task, onUpdate }) => {
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    // Side effects here
  }, [task]);

  return <div>{task.name}</div>;
};

// ❌ Bad - Class components (legacy pattern)
class TaskItem extends React.Component { ... }
```

### 2. Керування станом

```typescript
// Global state - Zustand
import { useStore } from '../store/useStore';

const TaskList = () => {
  const tasks = useStore(state => state.tasks);
  const setTasks = useStore(state => state.setTasks);
  // ...
};

// Server state - SWR
import useSWR from 'swr';
import { getTasks } from '../utils/tasksService';

const TaskList = () => {
  const { data: tasks, error, mutate } = useSWR('/api/tasks', getTasks);
  // ...
};

// Local component state - useState
const [isOpen, setIsOpen] = useState(false);
```

### 3. Стилізація — Tailwind CSS

```typescript
// ✅ Good - Tailwind utility classes
<div className="flex items-center justify-between p-4 bg-white dark:bg-gray-800 rounded-lg shadow">
  <h2 className="text-xl font-semibold text-gray-900 dark:text-white">
    {task.name}
  </h2>
</div>

// Conditional classes
<div className={`p-4 ${task.completed ? 'opacity-50 line-through' : ''}`}>
  {task.name}
</div>

// Complex conditionals - use clsx or classnames
import clsx from 'clsx';

<div className={clsx(
  'p-4 rounded-lg',
  task.completed && 'opacity-50 line-through',
  task.priority === 2 && 'border-l-4 border-red-500'
)}>
```

---

### 4. Кольори та елементи форм

- **Одна палітра.** Кожен вибраний користувачем колір (області, проєкти, цілі, теги, нотатки, люди, календарі, звички) береться з `PALETTE` у `frontend/constants/colorPalette.ts` через спільний `ColorPicker`. Автоматичні кольори (аватари коментарів, акценти шаблонів) використовують `hashColor(seed)` з тієї самої палітри. Не додавайте локальних масивів кольорів.
- Кожен колір палітри має збережене `value` (відтінок для світлого режиму) і світліший відтінок `dark`. Щоб пофарбувати компонент кольором користувача, задайте `accentVars(resolveColor(value))` як його `style` і використовуйте класи `ACCENT.*` (`ACCENT.bg`, `ACCENT.text`, `ACCENT.solid`, `ACCENT.surface`, ...), які перемикають відтінок у темному режимі.
- **Елементи форм** використовують спільні класи з `frontend/constants/formClasses.ts`: `FORM.select`, `FORM.input`, `FORM.textarea`, `FORM.label`, а також класи розмітки, як-от `w-full`. Базова стилізація `select` (стрілка, темні рідні списки опцій) міститься в `@layer base` у `frontend/styles/tailwind.css`, тож утилітарні класи завжди мають над нею перевагу.

## Конвенції найменування

| Тип | Конвенція | Приклад |
|------|------------|---------|
| **Файли бекенду** | camelCase для сервісів, kebab-case в `operations/` і `queries/` | `recurringTaskService.js`, `query-builders.js` |
| **Компоненти React** | PascalCase | `TaskItem.tsx`, `ProjectModal.tsx` |
| **Функції** | camelCase | `findTaskById`, `createTask`, `handleSubmit` |
| **Класи** | PascalCase | `TaskService`, `BaseRepository` |
| **Константи** | UPPER_SNAKE_CASE | `API_VERSION`, `MAX_FILE_SIZE` |
| **Змінні** | camelCase | `userId`, `taskList`, `isCompleted` |
| **Таблиці бази даних** | snake_case малими літерами, множина | `tasks`, `projects`, `user_groups` |
| **Стовпці бази даних** | snake_case | `user_id`, `due_date`, `created_at` |
| **Інтерфейси (TS)** | PascalCase | `TaskProps`, `User`, `ApiResponse` |
| **Псевдоніми типів (TS)** | PascalCase | `TaskStatus`, `Priority` |

---

## Конвенції маршрутів API

```javascript
// Singular for single resource operations, addressed by uid
POST   /api/task                 // Create new task
GET    /api/task/:uid            // Get task
PATCH  /api/task/:uid            // Update task (partial)
DELETE /api/task/:uid            // Delete task

// Plural for collection operations, filtered by query parameters
GET    /api/tasks                // List tasks
GET    /api/tasks?type=today     // Filtered list
GET    /api/tasks?type=upcoming&groupBy=day

// Nested resources
GET    /api/task/:uid/subtasks   // Subtasks of a task
GET    /api/task/:uid/comments   // Comments on a task
```

Маршрути ресурсів також змонтовано під `/api/v1` (наприклад, `/api/v1/tasks`); вебінтерфейс використовує `/api`. Оновлення використовують `PATCH`, а не `PUT`. Теги задаються через масив `tags` у тілі задачі, а не окремим ендпоїнтом, а задачі проєкту надходять із `GET /api/tasks?project_uid=<uid>`.

Маршрути `:uid` для задач, проєктів і областей (наприклад, `/api/task/:uid`) також приймають числовий `id`, що з'являється в корисних навантаженнях API. `backend/middleware/numericIdParam.js` підміняє його на uid рядка, і лише коли викликач уже має доступ до цього рядка, тож неіснуючий id і id, що належить комусь іншому, дають однакову відповідь 404. Канонічним ідентифікатором лишається uid: саме за ним маршрутизує вебінтерфейс. Щоб підтримати числові id для іншого ресурсу, зареєструйте допоміжну функцію через `router.param` у маршрутизаторі цього модуля.

---

## Коди статусу HTTP

Використовуйте відповідні коди статусу:

```javascript
// Success
200 OK                    // Successful GET, PUT
201 Created              // Successful POST
204 No Content           // Successful DELETE

// Client errors
400 Bad Request          // Invalid input
401 Unauthorized         // Not authenticated
403 Forbidden            // Not authorized
404 Not Found            // Resource doesn't exist
409 Conflict             // Duplicate resource

// Server errors
500 Internal Server Error // Unexpected error
```

**Приклад:**
```javascript
// Success cases
res.json(task);                              // 200 (default)
res.status(201).json(task);                  // 201 for create
res.status(204).send();                      // 204 for delete

// Error cases
res.status(400).json({ error: 'Invalid input' });
res.status(404).json({ error: 'Not found' });
```

---

## Стиль повідомлень комітів

На основі історії git log:

```bash
# Use imperative mood
git commit -m "Fix sidebar toggle causing unnecessary reload"
git commit -m "Add priority level field to tasks"
git commit -m "Update database migration for recurring tasks"

# Reference issues (if applicable)
git commit -m "Fix subtask completion not persisting (#920)"

# Prefix releases
git commit -m "release: v0.89.0"

# Multi-line for complex changes
git commit -m "Add estimated time feature

- Add database migration for estimated_time field
- Update Task model and serializers
- Update Swagger documentation
- Add UI field in TaskForm component
- Add validation for positive values
- Add integration tests"
```

**Рекомендації:**
- Починайте з дієслова в наказовому способі (Add, Fix, Update, Remove)
- Тримайте перший рядок коротшим за 72 символи
- Посилайтеся на номери звернень за допомогою (#123)
- Використовуйте тіло для докладних пояснень (за потреби)

---

## Документування коду

### JSDoc для функцій бекенду

```javascript
/**
 * Find all tasks for a user with optional filtering
 * 
 * @param {number} userId - The user ID
 * @param {Object} filters - Optional filters
 * @param {string} [filters.status] - Filter by status
 * @param {string} [filters.priority] - Filter by priority
 * @returns {Promise<Task[]>} Array of tasks
 */
async function findAllTasks(userId, filters = {}) {
  // ...
}
```

### Інтерфейси TypeScript

```typescript
/**
 * Task entity representing a single task
 */
export interface Task {
  /** Unique numeric ID */
  id: number;
  
  /** Unique string identifier */
  uid: string;
  
  /** Task name/title */
  name: string;
  
  /** Optional due date */
  due_date: string | null;
  
  /** Priority: 0 (low), 1 (medium), 2 (high) */
  priority: 0 | 1 | 2;
  
  /** Current status */
  status: TaskStatus;
}
```

---

## Організація файлів

### Файли модуля бекенду

```
/backend/modules/[module]/
├── routes.js           # Keep routes simple, delegate to operations
├── repository.js       # Only database queries
├── operations/         # Complex business logic
├── core/
│   ├── serializers.js  # Only formatting
│   ├── builders.js     # Only object construction
│   └── parsers.js      # Only parsing
└── utils/
    └── validation.js   # Only validation
```

**Принцип:** єдина відповідальність — кожен файл має одне чітке призначення

### Файли компонентів фронтенду

```
/frontend/components/Task/
├── TaskItem.tsx        # Single task display
├── TaskList.tsx        # List of tasks
├── TaskForm/           # One component per form section (TaskDueDateSection.tsx, ...)
├── TaskDetails/        # Task detail sidebar cards
└── __tests__/          # Component tests
```

**Принцип:** організація за функціональністю, компоненти лишаються сфокусованими

---

## Конвенції тестування

### Іменування файлів тестів

```
// Backend
/backend/tests/unit/services/permissionsService.test.js
/backend/tests/integration/tasks.test.js        // flat, one file per feature

// Frontend
/frontend/components/Task/__tests__/TaskRow.test.tsx
```

### Структура тесту

```javascript
describe('Feature or Component', () => {
  // Setup
  beforeEach(() => {
    // Arrange common setup
  });

  // Cleanup
  afterEach(() => {
    // Clean up
  });

  it('should do specific thing', () => {
    // Arrange
    const input = 'test';
    
    // Act
    const result = functionUnderTest(input);
    
    // Assert
    expect(result).toBe('expected');
  });
});
```

---

## Найкращі практики безпеки

### Валідація вводу

```javascript
// ✅ Always validate user input
if (!data.name || typeof data.name !== 'string') {
  throw new ValidationError('Name is required');
}

if (data.priority !== undefined) {
  const priority = parseInt(data.priority, 10);
  if (isNaN(priority) || priority < 0 || priority > 2) {
    throw new ValidationError('Invalid priority');
  }
}
```

### Запобігання SQL-ін'єкціям

```javascript
// ✅ Good - Sequelize handles parameterization
const tasks = await Task.findAll({
  where: { user_id: userId, name: { [Op.like]: `%${searchTerm}%` } }
});

// ❌ Bad - Raw queries (if absolutely necessary, use replacements)
await sequelize.query(
  'SELECT * FROM Tasks WHERE user_id = :userId',
  {
    replacements: { userId },
    type: QueryTypes.SELECT
  }
);
```

### Обробка паролів

```javascript
// ✅ Always hash passwords with bcrypt
const bcrypt = require('bcrypt');
const hashedPassword = await bcrypt.hash(password, 10);

// ❌ Never store plain text passwords
user.password = password; // NEVER DO THIS
```

### Запобігання XSS

```typescript
// ✅ React automatically escapes content
<div>{task.name}</div>

// ⚠️ Only use dangerouslySetInnerHTML for trusted, sanitized content
import DOMPurify from 'dompurify';
<div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }} />
```

---

## Найкращі практики продуктивності

### Запити до бази даних

```javascript
// ✅ Good - Use includes for associations
const tasks = await Task.findAll({
  where: { user_id: userId },
  include: [Project, Tag]  // Eager loading
});

// ❌ Bad - N+1 queries
const tasks = await Task.findAll({ where: { user_id: userId } });
for (const task of tasks) {
  task.project = await Project.findByPk(task.project_id); // N+1!
}
```

### Рендеринг React

```typescript
// ✅ Good - Memoize expensive computations
const sortedTasks = useMemo(
  () => tasks.sort((a, b) => a.priority - b.priority),
  [tasks]
);

// ✅ Good - Prevent unnecessary re-renders
const TaskItem = React.memo(({ task }) => {
  return <div>{task.name}</div>;
});
```

---

[← Назад до змісту](../../CLAUDE.md)
