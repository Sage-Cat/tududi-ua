> Український переклад. Оригінал англійською: [common-tasks.md](../common-tasks.md)

# Довідник типових задач

[← Назад до змісту](../../CLAUDE.md)

Короткий довідник із задач розробки, що виконуються найчастіше, з повними переліками файлів.

---

## Задача 1: додати нове поле до наявної моделі

**Приклад: додати поле `estimated_time` до задачі**

### Файли для зміни

1. **Створіть міграцію**
   ```bash
   npm run migration:create -- --name add-estimated-time-to-tasks
   ```
   
   Відредагуйте `/backend/migrations/YYYYMMDDHHMMSS-add-estimated-time-to-tasks.js`

2. **Оновіть модель**
   - `/backend/models/task.js` - додайте визначення поля

3. **Оновіть серіалізатор**
   - `/backend/modules/tasks/core/serializers.js` - додайте до `serializeTask()`

4. **Оновіть білдер**
   - `/backend/modules/tasks/core/builders.js` - додайте до `buildTaskAttributes()`

5. **Додайте валідацію (за потреби)**
   - `/backend/modules/tasks/routes.js` - додайте логіку валідації

6. **Оновіть документацію API**
   - `/backend/config/swagger.js` - оновіть схему Task

7. **Оновіть типи фронтенду**
   - `/frontend/entities/Task.ts` - додайте до інтерфейсу (якщо існує)

8. **Оновіть інтерфейс**
   - `/frontend/components/Task/TaskForm/` - додайте компонент секції (наприклад, поруч із `TaskDueDateSection.tsx`)
   - `/frontend/components/Task/TaskItem.tsx` - відобразіть поле (за потреби)

9. **Додайте тести**
   - `/backend/tests/integration/tasks.test.js` - перевірте CRUD із новим полем

### Команди

```bash
npm run migration:create -- --name add-estimated-time-to-tasks
# Edit migration file
npm run migration:run
npm run backend:test
npm run lint:fix
npm run format:fix
```

---

## Задача 2: створити новий модуль бекенду

**Приклад: створити модуль «labels»**

### Кроки

1. **Створіть структуру каталогів**
   ```bash
   mkdir -p /backend/modules/labels
   ```

2. **Створіть файли**
   - `/backend/modules/labels/routes.js` - маршрути Express
   - `/backend/modules/labels/repository.js` - доступ до даних

3. **Створіть модель**
   - `/backend/models/label.js` - модель Sequelize
   - Оновіть `/backend/models/index.js` - додайте асоціації

4. **Створіть міграцію**
   ```bash
   npm run migration:create -- --name create-labels-table
   ```
   - Відредагуйте `/backend/migrations/YYYYMMDDHHMMSS-create-labels-table.js`

5. **Зареєструйте маршрути**
   - Відредагуйте `/backend/app.js`:
   ```javascript
   app.use('/api/v1', require('./modules/labels/routes'));
   app.use('/api', require('./modules/labels/routes'));
   ```

6. **Додайте документацію Swagger**
   - Відредагуйте `/backend/config/swagger.js` - додайте схему Label

7. **Напишіть тести**
   - Створіть `/backend/tests/integration/labels/labels.test.js`

8. **Інтеграція з фронтендом (необов'язково)**
   - `/frontend/entities/Label.ts` - інтерфейс TypeScript
   - `/frontend/utils/labelsService.ts` - клієнт API
   - `/frontend/components/Label/` - компоненти

### Команди

```bash
npm run migration:create -- --name create-labels-table
npm run migration:run
npm run backend:test
```

---

## Задача 3: додати новий компонент React

**Приклад: створити компонент `TaskPriorityBadge`**

### Файли для створення

1. **Файл компонента**
   - `/frontend/components/Task/TaskPriorityBadge.tsx`

2. **Файл тесту (необов'язково)**
   - `/frontend/components/Task/__tests__/TaskPriorityBadge.test.tsx`

3. **Імпортуйте в батьківському компоненті**
   - `/frontend/components/Task/TaskItem.tsx` - імпортуйте й використайте

### Приклад компонента

```typescript
// TaskPriorityBadge.tsx
import React from 'react';

interface TaskPriorityBadgeProps {
  priority: number;
}

export const TaskPriorityBadge: React.FC<TaskPriorityBadgeProps> = ({ priority }) => {
  const configs = {
    0: { label: 'Low', className: 'bg-gray-200 text-gray-800' },
    1: { label: 'Medium', className: 'bg-yellow-200 text-yellow-800' },
    2: { label: 'High', className: 'bg-red-200 text-red-800' }
  };

  const config = configs[priority] || configs[0];

  return (
    <span className={`px-2 py-1 rounded text-xs font-semibold ${config.className}`}>
      {config.label}
    </span>
  );
};
```

### Команди

```bash
npm run frontend:test
npm run lint:fix
```

---

## Задача 4: оновити схему бази даних

**Приклад: додати індекс до таблиці Tasks**

### Кроки

1. **Створіть міграцію**
   ```bash
   npm run migration:create -- --name add-index-to-tasks-due-date
   ```

2. **Відредагуйте файл міграції**
   `/backend/migrations/YYYYMMDDHHMMSS-add-index-to-tasks-due-date.js`
   ```javascript
   const { safeAddIndex } = require('../utils/migration-utils');

   async up(queryInterface, Sequelize) {
     await safeAddIndex(queryInterface, 'tasks', ['due_date'], {
       name: 'tasks_due_date_index'
     });
   }

   async down(queryInterface, Sequelize) {
     await queryInterface.removeIndex('tasks', 'tasks_due_date_index');
   }
   ```
   Міграції виконуються лише на PostgreSQL, а свіжі встановлення створюють схему з моделей і записують кожну міграцію як застосовану, тож міграція будь-коли виконується лише на наявній базі даних. Робіть її ідемпотентною: використовуйте допоміжні функції `safe*`, назви таблиць малими літерами та `true`/`false` для булевих значень. Повний контрольний список: [database.md](database.md#написання-міграцій).

3. **Перевірте міграцію**
   ```bash
   npm run migration:run
   npm run migration:undo  # Test rollback
   npm run migration:run   # Re-apply
   # Same against PostgreSQL (needs a local server, see docs/16-postgresql.md)
   DATABASE_URL=postgres://tududi:tududi@localhost:5432/tududi_dev npm run migration:run
   ```

4. **Оновіть модель**
   - Додайте індекс також до опції `indexes` моделі: нові бази даних отримують схему з моделей, і там застосовується лише визначення моделі

### Команди

```bash
npm run migration:create -- --name add-index-to-tasks-due-date
npm run migration:run
npm run backend:test
```

---

## Задача 5: виправити помилку (процес TDD)

**Приклад: виправити помилку, коли завершені задачі показуються в перегляді «Сьогодні»**

### Кроки

1. **Спершу напишіть тест, що не проходить**
   
   Відредагуйте `/backend/tests/integration/tasks.test.js`:
   ```javascript
   it('should not return completed tasks in Today view', async () => {
     // Arrange - Create completed task
     await Task.create({
       name: 'Completed Task',
       status: 2,
       due_date: new Date().toISOString().split('T')[0],
       user_id: user.id
     });

     // Act
     const response = await request(app)
       .get('/api/v1/tasks/today')
       .set('Cookie', authCookie);

     // Assert
     expect(response.status).toBe(200);
     const completedTasks = response.body.filter(t => t.status === 2);
     expect(completedTasks.length).toBe(0);
   });
   ```

2. **Запустіть тест — переконайтеся, що він не проходить**
   ```bash
   npm run backend:test
   ```

3. **Виправте помилку**
   
   Відредагуйте `/backend/modules/tasks/queries/query-builders.js` або `/backend/modules/tasks/operations/list.js`:
   ```javascript
   // Add status filter to Today query
   where.status = { [Op.ne]: 2 }; // Exclude completed
   ```

4. **Запустіть тест — переконайтеся, що він проходить**
   ```bash
   npm run backend:test
   ```

5. **Запустіть усі перевірки**
   ```bash
   npm run pre-push
   ```

6. **Закоміть**
   ```bash
   git add .
   git commit -m "Fix completed tasks appearing in Today view (#123)

   - Add status filter to Today query
   - Add test to prevent regression"
   ```

---

## Задача 6: додати ключ перекладу

### Переклади бекенду

Бекенд зазвичай не використовує перекладів (відповіді API англійською).

### Переклади фронтенду

1. **Додайте ключ до англійського джерела**
   
   Відредагуйте `/public/locales/en/translation.json`:
   ```json
   {
     "task": {
       "estimatedTime": "Estimated Time",
       "estimatedTimePlaceholder": "Enter time in minutes",
       "estimatedTimeUnit": "minutes"
     }
   }
   ```

2. **Використайте в компоненті**
   
   ```typescript
   import { useTranslation } from 'react-i18next';

   const TaskForm = () => {
     const { t } = useTranslation();

     return (
       <div>
         <label>{t('task.estimatedTime')}</label>
         <input
           type="number"
           placeholder={t('task.estimatedTimePlaceholder')}
         />
         <span>{t('task.estimatedTimeUnit')}</span>
       </div>
     );
   };
   ```

3. **Додайте ключ до кожної локалі**
   - Додайте його до `public/locales/<code>/translation.json` для всіх 26 мов
   - Скрипта синхронізації немає: скопіюйте англійський текст до інших файлів (або перекладіть його), щоб жодна локаль не перемикалася на запасний варіант непомітно

---

## Задача 7: додати документацію ендпоїнта API

### Оновлення схеми Swagger

Відредагуйте `/backend/config/swagger.js`:

```javascript
// Update existing schema
components: {
  schemas: {
    Task: {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        uid: { type: 'string' },
        name: { type: 'string' },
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

### Документування нового ендпоїнта за допомогою JSDoc

У `/backend/modules/tasks/routes.js`:

```javascript
/**
 * @swagger
 * /api/v1/task/{id}/estimate:
 *   put:
 *     summary: Update task estimated time
 *     tags: [Tasks]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               estimated_time:
 *                 type: integer
 *                 description: Time in minutes
 *     responses:
 *       200:
 *         description: Task updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Task'
 *       404:
 *         description: Task not found
 */
router.put('/task/:id/estimate', async (req, res, next) => {
  // Implementation
});
```

### Перегляд документації Swagger

1. Запустіть сервер: `npm run backend:dev`
2. Увійдіть у застосунок
3. Відвідайте: http://localhost:3002/api-docs

---

## Задача 8: додати підзадачу до задачі

**Приклад: додати підзадачі до задачі**

Це вже реалізовано в tududi, але ось шаблон:

### Задіяні файли

1. **Міграція**
   - Уже існує: поле `parent_task_id` у таблиці Tasks

2. **Модель**
   - `/backend/models/task.js` - самопосилальна асоціація
   - `/backend/models/index.js` - визначте зв'язок:
   ```javascript
   Task.hasMany(Task, { as: 'Subtasks', foreignKey: 'parent_task_id' });
   Task.belongsTo(Task, { as: 'ParentTask', foreignKey: 'parent_task_id' });
   ```

3. **Операції бекенду**
   - `/backend/modules/tasks/operations/subtasks.js` - CRUD підзадач

4. **Фронтенд**
   - `/frontend/components/Task/SubtaskList.tsx` - відображення підзадач
   - `/frontend/components/Task/TaskDetails.tsx` - показ підзадач

---

## Задача 9: додати дозволи/спільний доступ до ресурсу

**Приклад: додати спільний доступ до нового типу ресурсу**

### Кроки

1. **Переконайтеся, що модель Permission підтримує тип ресурсу**
   
   Перевірте `/backend/models/permission.js`:
   ```javascript
   resource_type: {
     type: DataTypes.STRING,
     allowNull: false,
     // Should support your resource type
   }
   ```

2. **Використайте middleware `hasAccess` у маршрутах**
   
   ```javascript
   const { hasAccess } = require('../../middleware/authorize');

   router.get('/myresource/:id',
     hasAccess('ro', 'myresource', (req) => req.params.id),
     async (req, res, next) => {
       // Handler
     }
   );
   ```

3. **Реалізуйте ендпоїнти спільного доступу**
   
   Орієнтуйтеся на `/backend/modules/shares/`

4. **Інтерфейс спільного доступу у фронтенді**
   
   Орієнтуйтеся на `/frontend/components/Project/ProjectSharing.tsx`

---

## Задача 10: додати шаблон повторення до задачі

**Приклад: додати новий тип повторення**

### Файли для перевірки/зміни

1. **Модель задачі**
   - `/backend/models/task.js` - поля повторення

2. **Сервіс повторюваних задач**
   - `/backend/modules/tasks/recurringTaskService.js` - додайте логіку нового шаблону

3. **Планувальник задач**
   - `/backend/modules/tasks/taskScheduler.js` - переконайтеся, що завдання cron обробляє новий шаблон

4. **Фронтенд**
   - `/frontend/components/Task/TaskForm/TaskRecurrenceSection.tsx` - додайте інтерфейс для нового шаблону

---

## Задача 11: експорт даних (резервна копія)

**Приклад: створити резервну копію бази даних**

Уже реалізовано в tududi:

```bash
# Via API (after login)
POST /api/backup/export

# Returns JSON file with all user data
# Related: GET /api/backup/list, POST /api/backup/import, POST /api/backup/validate
```

Подробиці реалізації дивіться в `/backend/modules/backup/`.

---

## Короткий довідник команд

```bash
# Database
npm run db:init                    # Initialize database
npm run db:reset                   # Reset database
npm run migration:create -- --name # Create migration
npm run migration:run              # Run migrations
npm run migration:undo             # Rollback migration

# Development
npm start                          # Run both frontend + backend
npm run backend:dev                # Backend only
npm run frontend:dev               # Frontend only

# Testing
npm test                           # Backend tests
npm run frontend:test              # Frontend tests
npm run test:ui                    # E2E tests
npm run test:coverage              # Coverage report

# Code Quality
npm run lint                       # Check linting
npm run lint:fix                   # Fix linting
npm run format:fix                 # Format code
npm run pre-push                   # All checks

# Build
npm run build                      # Production build
```

---

[← Назад до змісту](../../CLAUDE.md)
