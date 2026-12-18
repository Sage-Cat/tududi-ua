> Український переклад. Оригінал англійською: [database.md](../database.md)

# База даних і міграції

[← Назад до змісту](../../CLAUDE.md)

---

## Ключові моделі

Усі моделі Sequelize визначено в `/backend/models/`, а асоціації налаштовано в `/backend/models/index.js`.

### Основні моделі

| Модель | Файл | Призначення | Ключові поля |
|-------|------|---------|------------|
| **User** | `user.js` | Облікові записи користувачів | email, password (bcrypt), settings, preferences, timezone |
| **Role** | `role.js` | Роль користувача | user_id, role (admin/user/guest), is_admin, capabilities |
| **Task** | `task.js` | Задачі з повторюваністю | name, due_date, priority, status, recurrence_type, parent_task_id |
| **Project** | `project.js` | Групування проєктів | name, area_id, goal_id, status, is_maintenance, is_template, user_id |
| **Area** | `area.js` | Категоризація за областями | name, color, user_id |
| **Goal** | `goal.js` | Цілі рівня результату | title, why, horizon, target_date, status, color, area_id |
| **Note** | `note.js` | Нотатки | title, content, project_id, color, public_token, user_id |
| **Tag** | `tag.js` | Теги | name, tag_type (user/system), pinned, color, user_id |
| **Permission** | `permission.js` | Прямий спільний доступ | user_id, resource_type, resource_uid, access_level, status (pending/accepted) |
| **ApiToken** | `api_token.js` | Токени API | user_id, name, token_hash, token_prefix, expires_at, revoked_at |
| **RecurringCompletion** | `recurringCompletion.js` | Історія повторюваних задач | task_id, completed_at, due_date |
| **TaskEvent** | `task_event.js` | Журнал аудиту задач | task_id, user_id, event_type, field_name, old_value, new_value |
| **TaskAttachment** | `task_attachment.js` | Файлові вкладення | task_id, original_filename, stored_filename, mime_type, file_size |
| **Comment** | `comment.js` | Коментарі до задач | task_id, user_id, body, parent_comment_id, mentioned_person_uids, deleted_at |
| **CommentReaction** | `comment_reaction.js` | Реакції на коментарі | comment_id, user_id, reaction_type (like/dislike) |
| **InboxItem** | `inbox_item.js` | Записи «Вхідних» | content, title, status, source, user_id |
| **Notification** | `notification.js` | Сповіщення користувачів | user_id, type, level, title, data, read_at, dismissed_at |
| **View** | `view.js` | Збережені перегляди | name, search_query, filters, is_pinned, user_id |
| **Backup** | `backup.js` | Записи резервних копій | user_id, file_path, file_size, item_counts, version |

### Спільний доступ, люди та групи

| Модель | Файл | Призначення | Ключові поля |
|-------|------|---------|------------|
| **UserGroup** | `userGroup.js` | Група, якою керує адміністратор | name, description, created_by_user_id |
| **UserGroupMember** | `userGroupMember.js` | Членство в групі | group_id, user_id |
| **GroupShare** | `groupShare.js` | Елемент, яким поділено з групою | group_id, resource_type, resource_uid, access_level |
| **GroupPermission** | `groupPermission.js` | Надання для кожного учасника з групового доступу | group_share_id, user_id, resource_uid, access_level, status |
| **Person** | `person.js` | Контакт або картка учасника | name, linked_user_id, relationship_type, email |
| **MemberSignInLink** | `memberSignInLink.js` | Посилання для входу учасників без електронної пошти | user_id, token_hash, expires_at, used_at |
| **UserProjectArea** | `user_project_area.js` | Розміщення спільного проєкту в області окремого користувача | user_id, project_id, area_id |

Читайте спільний доступ через `permissionSources`, ніколи лише через `Permission`: групові надання містяться в `group_permissions` (див. [Групи користувачів](18-user-groups.md)).

### Автентифікація, інтеграції та хмарний режим

| Модель | Файл | Призначення |
|-------|------|---------|
| **OIDCIdentity**, **OIDCStateNonce** | `oidc_identity.js`, `oidc_state_nonce.js` | Пов’язані SSO-ідентичності та стан входу |
| **AuthAuditLog** | `auth_audit_log.js` | Події входу й автентифікації |
| **CalDAVCalendar**, **CalDAVRemoteCalendar**, **CalDAVSyncState**, **CalDAVOccurrenceOverride** | `caldav_*.js` | Сервер CalDAV і синхронізація (див. [CalDAV](11-caldav-sync.md)) |
| **CalendarToken** | `calendar_token.js` | Токени OAuth зовнішніх календарів |
| **BillingAccount**, **BillingEvent**, **UsageCounter** | `billing_account.js`, `billing_event.js`, `usage_counter.js` | Підписки, події вебхуків і облік використання (див. [Хмарний режим](17-hosted-mode.md)) |
| **WaitlistSubscriber** | `waitlist_subscriber.js` | Підписки на примітки до випусків із маркетингової сторінки (раніше — список очікування хмарної версії) |
| **RateLimit** | `rate_limit.js` | Спільне сховище обмежень частоти запитів |
| **Setting**, **Action** | `setting.js`, `action.js` | Налаштування екземпляра у вигляді «ключ-значення»; журнал аудиту дій зі спільним доступом (виконавець, дія, ресурс, ціль) |

---

## Зв’язки моделей

Визначені в `/backend/models/index.js`:

```javascript
// User relationships (one user has many resources)
User.hasMany(Task, { foreignKey: 'user_id' });
User.hasMany(Project, { foreignKey: 'user_id' });
User.hasMany(Area, { foreignKey: 'user_id' });
User.hasMany(Note, { foreignKey: 'user_id' });

// Hierarchical relationships
// Area > Project
Area.hasMany(Project, { foreignKey: 'area_id' });
Project.belongsTo(Area, { foreignKey: 'area_id' });

// Project > Task
Project.hasMany(Task, { foreignKey: 'project_id' });
Task.belongsTo(Project, { foreignKey: 'project_id' });

// Project > Note
Project.hasMany(Note, { foreignKey: 'project_id' });
Note.belongsTo(Project, { foreignKey: 'project_id' });

// Self-referential (subtasks and recurring tasks)
Task.hasMany(Task, { as: 'Subtasks', foreignKey: 'parent_task_id' });
Task.belongsTo(Task, { as: 'ParentTask', foreignKey: 'parent_task_id' });

// Many-to-many relationships (tags)
Task.belongsToMany(Tag, { through: 'tasks_tags' });
Tag.belongsToMany(Task, { through: 'tasks_tags' });

Project.belongsToMany(Tag, { through: 'projects_tags' });
Tag.belongsToMany(Project, { through: 'projects_tags' });

Note.belongsToMany(Tag, { through: 'notes_tags' });
Tag.belongsToMany(Note, { through: 'notes_tags' });
```

---

## Діаграма схеми бази даних

Наведена нижче діаграма показує структуру бази даних і зв’язки:

```mermaid
%%{init: {'theme':'dark'}}%%
erDiagram
    User ||--o{ Task : owns
    User ||--o{ Project : owns
    User ||--o{ Area : owns
    User ||--o{ Note : owns
    User ||--o{ Tag : owns
    User ||--o{ ApiToken : has
    User ||--o{ Notification : receives
    User ||--o{ View : creates
    User ||--o{ InboxItem : has
    User ||--o{ Backup : has
    User ||--o| Role : has_role

    Area ||--o{ Project : contains

    Project ||--o{ Task : contains
    Project ||--o{ Note : contains
    Project }o--o{ Tag : tagged_with
    Project ||--o{ Permission : shared_via

    Task ||--o{ Task : subtasks
    Task ||--o{ TaskEvent : events
    Task ||--o{ TaskAttachment : attachments
    Task ||--o{ RecurringCompletion : completions
    Task }o--o{ Tag : tagged_with
    Task ||--o{ Permission : shared_via

    Note }o--o{ Tag : tagged_with
    Note ||--o{ Permission : shared_via

    User {
        int id PK
        string uid UK
        string email UK
        string password_hash
        string timezone
        json settings
        json preferences
        int role_id FK
        datetime created_at
        datetime updated_at
    }

    Role {
        int id PK
        string name
        boolean is_admin
    }

    Area {
        int id PK
        string uid UK
        string name
        text description
        int user_id FK
        datetime created_at
        datetime updated_at
    }

    Project {
        int id PK
        string uid UK
        string name
        text description
        int status
        date due_date
        int priority
        int area_id FK
        int user_id FK
        datetime created_at
        datetime updated_at
    }

    Task {
        int id PK
        string uid UK
        string name
        text description
        date due_date
        date defer_until
        int priority
        int status
        boolean is_habit
        string recurrence_type
        int recurrence_interval
        date recurrence_end_date
        int parent_task_id FK
        int project_id FK
        int user_id FK
        datetime created_at
        datetime updated_at
    }

    Note {
        int id PK
        string uid UK
        string name
        text text
        string color
        int project_id FK
        int user_id FK
        datetime created_at
        datetime updated_at
    }

    Tag {
        int id PK
        string uid UK
        string name UK
        string color
        int user_id FK
        datetime created_at
        datetime updated_at
    }

    TaskEvent {
        int id PK
        int task_id FK
        int user_id FK
        string action
        json changes
        datetime created_at
    }

    TaskAttachment {
        int id PK
        string uid UK
        int task_id FK
        string filename
        string path
        int size
        string mime_type
        datetime created_at
    }

    RecurringCompletion {
        int id PK
        int task_id FK
        date due_date
        datetime completed_at
        int user_id FK
    }

    Permission {
        int id PK
        int user_id FK
        string resource_type
        string resource_uid
        string access_level
        datetime created_at
    }

    ApiToken {
        int id PK
        string uid UK
        int user_id FK
        string name
        string token_hash
        datetime last_used_at
        datetime expires_at
        datetime created_at
    }

    Notification {
        int id PK
        string uid UK
        int user_id FK
        string type
        string message
        boolean read
        string linked_resource_type
        string linked_resource_uid
        datetime created_at
    }

    View {
        int id PK
        string uid UK
        int user_id FK
        string name
        string resource_type
        json filters
        json sort
        int position
        boolean pinned
        datetime created_at
        datetime updated_at
    }

    InboxItem {
        int id PK
        string uid UK
        int user_id FK
        string name
        text description
        datetime created_at
    }

    Backup {
        int id PK
        int user_id FK
        string filename
        string path
        int size
        datetime created_at
    }
```

**Ключові спостереження:**
- **Ієрархічна структура:** User → Area → Project → Task (з підзадачами)
- **Самопосилання:** задачі можуть мати підзадачі через `parent_task_id`
- **Багато-до-багатьох:** теги спільні для задач, проєктів і нотаток (через сполучні таблиці)
- **Поліморфний спільний доступ:** дозволи працюють для кількох типів ресурсів
- **Повторювані задачі:** історія відстежується записами `RecurringCompletion`
- **Журнал аудиту:** `TaskEvent` фіксує всі зміни задач

---

## Процес міграцій

### Створення нової міграції

```bash
npm run migration:create -- --name add-field-to-tasks
```

Це створює: `/backend/migrations/YYYYMMDDHHMMSS-add-field-to-tasks.js`

Мітка часу гарантує виконання міграцій у хронологічному порядку.

### Шаблон файлу міграції

```javascript
// backend/migrations/20260313120000-add-priority-level-to-tasks.js
'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // Changes to apply
    await queryInterface.addColumn('Tasks', 'priority_level', {
      type: Sequelize.INTEGER,
      allowNull: true,
      defaultValue: null
    });
  },

  async down(queryInterface, Sequelize) {
    // How to reverse the changes
    await queryInterface.removeColumn('Tasks', 'priority_level');
  }
};
```

### Запуск міграцій

```bash
# Apply all pending migrations
npm run migration:run

# Rollback last migration
npm run migration:undo

# Check migration status
npm run db:status

# Rollback all migrations (CAREFUL!)
npm run migration:undo:all
```

---

## Найкращі практики міграцій

### 1. Завжди реалізовуйте метод `down`

Робіть міграції оборотними:

```javascript
// ✅ Good - Reversible
async down(queryInterface, Sequelize) {
  await queryInterface.removeColumn('Tasks', 'priority_level');
}

// ❌ Bad - Not reversible
async down(queryInterface, Sequelize) {
  // Not implemented
}
```

### 2. Перевіряйте обидва напрямки

```bash
# Test up
npm run migration:run

# Test down (rollback)
npm run migration:undo

# Re-apply to verify
npm run migration:run
```

### 3. Ніколи не змінюйте випущені міграції

Щойно міграцію випущено (у головній гілці чи розгорнуто), замість цього створіть нову:

```bash
# ❌ Bad - Modifying existing migration
# Edit: migrations/20260101-create-tasks.js

# ✅ Good - Create new migration
npm run migration:create -- --name modify-tasks-table
```

### 4. Оновлюйте відповідну модель

Після створення міграції оновіть модель Sequelize:

```javascript
// Migration adds field
await queryInterface.addColumn('Tasks', 'estimated_time', {
  type: Sequelize.INTEGER
});

// Update /backend/models/task.js
Task.init({
  // ... existing fields ...
  estimated_time: {
    type: DataTypes.INTEGER,
    allowNull: true
  }
});
```

### 5. Використовуйте транзакції для міграцій даних

```javascript
async up(queryInterface, Sequelize) {
  const transaction = await queryInterface.sequelize.transaction();
  
  try {
    // Multiple operations in transaction
    await queryInterface.addColumn('Tasks', 'new_field', {...}, { transaction });
    
    // Data migration
    await queryInterface.sequelize.query(
      'UPDATE Tasks SET new_field = old_field WHERE old_field IS NOT NULL',
      { transaction }
    );
    
    await queryInterface.removeColumn('Tasks', 'old_field', { transaction });
    
    await transaction.commit();
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}
```

### 6. Додавайте міграції до PR

Коли потрібні зміни схеми, завжди додавайте файл міграції до свого PR.

---

## Типові операції міграцій

### Додавання стовпця

```javascript
await queryInterface.addColumn('TableName', 'column_name', {
  type: Sequelize.STRING,
  allowNull: false,
  defaultValue: 'default'
});
```

### Видалення стовпця

```javascript
await queryInterface.removeColumn('TableName', 'column_name');
```

### Зміна типу стовпця

```javascript
await queryInterface.changeColumn('TableName', 'column_name', {
  type: Sequelize.TEXT,  // Changed from STRING
  allowNull: true
});
```

### Перейменування стовпця

```javascript
await queryInterface.renameColumn('TableName', 'old_name', 'new_name');
```

### Додавання індексу

```javascript
await queryInterface.addIndex('TableName', ['column_name'], {
  name: 'index_name',
  unique: false
});
```

### Видалення індексу

```javascript
await queryInterface.removeIndex('TableName', 'index_name');
```

### Створення таблиці

```javascript
await queryInterface.createTable('NewTable', {
  id: {
    type: Sequelize.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  uid: {
    type: Sequelize.STRING(15),
    allowNull: false,
    unique: true
  },
  name: {
    type: Sequelize.STRING,
    allowNull: false
  },
  user_id: {
    type: Sequelize.INTEGER,
    allowNull: false,
    references: {
      model: 'Users',
      key: 'id'
    },
    onUpdate: 'CASCADE',
    onDelete: 'CASCADE'
  },
  created_at: {
    type: Sequelize.DATE,
    allowNull: false
  },
  updated_at: {
    type: Sequelize.DATE,
    allowNull: false
  }
});
```

### Видалення таблиці

```javascript
await queryInterface.dropTable('TableName');
```

### Додавання зовнішнього ключа

```javascript
await queryInterface.addConstraint('Tasks', {
  fields: ['project_id'],
  type: 'foreign key',
  name: 'tasks_project_fk',
  references: {
    table: 'Projects',
    field: 'id'
  },
  onDelete: 'SET NULL',
  onUpdate: 'CASCADE'
});
```

---

## Конфігурація бази даних

### Підключення

tududi працює на **PostgreSQL** 14 або новішій — єдиному підтримуваному рушії з версії 2.0. Підключення будується зі змінних середовища в `/backend/config/database-settings.js`, і кожен споживач (застосунок у `models/index.js`, sequelize-cli через `config/database.js` і скрипти) будує своє підключення з того самого `buildSequelizeOptions()` у `/backend/config/db.js`. tududi відмовляється запускатися, якщо базу даних не налаштовано.

| Змінна | Призначення |
|----------|---------|
| `DATABASE_URL` | `postgres://user:pass@host:5432/dbname` (обов’язкова, якщо не задано окремі змінні) |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Складники підключення; кожна перевизначає відповідну частину `DATABASE_URL` |
| `DB_SSL` | `true` — підключатися через TLS (його також вмикає `?sslmode=require` в URL) |
| `DB_SSL_REJECT_UNAUTHORIZED` | `false` — приймати самопідписані сертифікати сервера (типово `true`, із перевіркою) |
| `DB_POOL_MAX` | Кількість підключень на процес застосунку (типово 10) |
| `DB_POOL_ACQUIRE_MS` | Скільки запит чекає на вільне підключення, у мс (типово 60000) |
| `DB_POOL_IDLE_MS` | Скільки невикористане підключення лишається відкритим, у мс (типово 10000) |

Кореневий `docker-compose.yml` постачається із сервісом `db`; примітки щодо розгортання, резервного копіювання й налаштування продуктивності наведено в [16-postgresql.md](16-postgresql.md).

### Як створюється схема

`backend/scripts/db-prepare.js` запускається під час кожного старту (з `cmd/start.sh`), перед міграціями:

- **Залишкові дані SQLite:** якщо файл SQLite з версії 1.x ще лежить на томі й містить дані, запуск зупиняється та вказує на [30-moving-to-postgres.md](30-moving-to-postgres.md) (перевизначається через `TUDUDI_ALLOW_DIALECT_SWITCH=true`).
- **Порожня база даних:** `sequelize.sync()` створює таблиці з моделей, після чого кожен файл міграції записується в `SequelizeMeta` як уже застосований (*базова лінія*).
- **Наявна база даних:** вона мусить пройти всі міграції 1.x, інакше запуск зупиняється з повідомленням «This database was last used by an older tududi 1.x release». Далі виконуються відкладені міграції як зазвичай.

Міграції 1.x містяться в `backend/migrations/archive/`. sequelize-cli читає лише верхній рівень `backend/migrations/`, тож вони більше ніколи не запускаються; їх лишено для довідки.

### Узгодження міграцій і моделей

Оскільки нова установка отримує схему з моделей, а наявні установки бачать лише міграції, кожна міграція має створювати саме те, що описує зміна моделі: ті самі типи стовпців, типові значення, допустимість null і унікальні індекси. Перевірте нову міграцію, запустивши її на базі даних, створеній із попередніх моделей, і порівнявши `\d <table>` у `psql` зі свіжим `sequelize.sync()`.


### Написання міграцій

Міграція завжди виконується лише на наявній базі даних PostgreSQL (нові установки отримують для неї базову лінію). Контрольний список:

- Використовуйте допоміжні функції `safe*` з `backend/utils/migration-utils.js` (`safeAddColumns`, `safeCreateTable`, `safeAddIndex`, `safeRemoveColumn`, `safeChangeColumn`), щоб міграцію можна було виконати двічі без збою.
- Порівнюйте й записуйте булеві значення як `true`/`false`, ніколи не `0`/`1`.
- Стовпці JSON повертаються як об’єкти: передавайте об’єкти (або приводьте `::json`), а не попередньо перетворений на рядок текст.
- Беріть у лапки псевдоніми таблиць у сирому SQL (`"Task"."id"`), бо PostgreSQL переводить ненабрані в лапки ідентифікатори в нижній регістр.
- Змінюйте стовпці на місці через `ALTER TABLE` (`safeChangeColumn`); перебудовувати таблицю не потрібно.

### Розташування

`/backend/config/database.js` (sequelize-cli), `/backend/config/db.js` (спільні параметри)

---

## Команди керування базою даних

```bash
# Initialize database (create + migrate)
npm run db:init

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

# Rollback all migrations (CAREFUL!)
npm run migration:undo:all
```

---

## Приклад визначення моделі

```javascript
// /backend/models/task.js
'use strict';
const { Model, DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  class Task extends Model {
    static associate(models) {
      // Defined in models/index.js
    }
  }

  Task.init({
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true
    },
    uid: {
      type: DataTypes.STRING(15),
      allowNull: false,
      unique: true
    },
    name: {
      type: DataTypes.STRING,
      allowNull: false
    },
    due_date: {
      type: DataTypes.DATEONLY,
      allowNull: true
    },
    priority: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      validate: {
        min: 0,
        max: 2
      }
    },
    status: {
      type: DataTypes.INTEGER,
      defaultValue: 0
    },
    // Recurrence fields
    recurrence_type: {
      type: DataTypes.STRING,
      allowNull: true
    },
    recurrence_interval: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    // Foreign keys
    user_id: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    project_id: {
      type: DataTypes.INTEGER,
      allowNull: true
    },
    parent_task_id: {
      type: DataTypes.INTEGER,
      allowNull: true
    }
  }, {
    sequelize,
    modelName: 'Task',
    tableName: 'Tasks',
    underscored: true,
    timestamps: true
  });

  return Task;
};
```

---

## Особливі поля моделі Task

Модель Task має особливі поля для повторюваних задач:

```javascript
// Recurrence pattern
recurrence_type: 'daily' | 'weekly' | 'monthly' | 'monthly_weekday' | 'monthly_last_day'
recurrence_interval: 1, 2, 3, ... (every N days/weeks/months)
recurrence_end_date: Optional end date for series

// Relationships
parent_task_id: Links subtasks to parent task (self-referential)
recurring_parent_id: Links recurring instances to original pattern
```

**Значення статусу задачі:**
- 0: Не розпочато
- 1: У роботі
- 2: Виконано/Завершено
- 3: Архівовано
- 4: Очікування
- 5: Скасовано
- 6: Заплановано

**Значення пріоритету:**
- 0: Низький
- 1: Середній
- 2: Високий

---

[← Назад до змісту](../../CLAUDE.md)
