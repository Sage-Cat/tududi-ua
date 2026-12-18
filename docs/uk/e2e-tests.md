> Український переклад. Оригінал англійською: [e2e/README.md](../../e2e/README.md)

## tududi E2E (Playwright)

Наскрізні тести лежать в окремій теці `e2e/`.
Набір використовує Playwright і припускає, що застосунок запущено локально.

### Швидкий старт

`npm run test:ui`

1) Бекенд (із тестовим користувачем):

```bash
TUDUDI_USER_EMAIL=test@tududi.com TUDUDI_USER_PASSWORD=password123 npm run backend:start
```

2) Сервер розробки фронтенду:

```bash
npm run frontend:dev
```

3) E2E-тести:

```bash
cd e2e
npm ci
npm run install-browsers
APP_URL=http://localhost:8080 E2E_EMAIL=test@tududi.com E2E_PASSWORD=password123 npm test
```

- Лише Chromium:

```bash
npx playwright test --project=Chromium
```

- Режим UI:

```bash
npm run test:ui
```

### Примітки
- Базова адреса за замовчуванням — `http://localhost:8080`. Перевизначте через `APP_URL`.
- Smoke-тест входу заповнює Email/Password і очікує переспрямування на `/today`.
- Переконайтеся, що користувач існує. Крок запуску бекенду вище автоматично створює/оновлює користувача через змінні середовища.
