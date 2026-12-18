# Підключення mini-cat (ChatGPT dots) до tududi

## Що потрібно ChatGPT (за документацією OpenAI, грудень 2026)

- Власний MCP-сервер додають у ChatGPT на вебі. Підтримуються SSE і Streamable HTTP. Доступ залежить від тарифу й дозволів робочого простору. Документація не називає тарифів і не згадує dots.
- Сервер має бути доступний через публічний HTTPS або через Secure MCP Tunnel.
- Автентифікація: OAuth (CIMD або DCR, PKCE S256) чи без неї. Власних ключів API в заголовку ChatGPT не передає.
- Дії без `readOnlyHint` ChatGPT вважає записом і просить підтвердження. tududi ставить цю позначку всім інструментам читання.
- Діапазони вихідних IP OpenAI для конекторів: `https://openai.com/chatgpt-connectors.json`.

Джерела:

- https://developers.openai.com/api/docs/guides/custom-mcp-server.md
- https://developers.openai.com/apps-sdk/build/auth
- https://developers.openai.com/api/docs/guides/secure-mcp-tunnels.md
- https://developers.openai.com/api/docs/guides/ip-addresses

## Що вже є в tududi

- MCP, Streamable HTTP, видалення приховано. Адреси сервера:
  - `https://tududi.<your-domain>/api/mcp` — з приватної мережі (власний центр сертифікації);
  - `https://<host>.<tailnet>.ts.net:<port>/api/mcp` — з tailnet (довірений сертифікат).
- Нові інструменти огляду, лише читання (`readOnlyHint`): `get_daily_agenda` (день: задачі, звички, події, вільні проміжки, накладання, дедлайни), `get_weekly_life_review` (звички й зайняті години календаря за тиждень). Розширено `get_weekly_review` (блок `life`) і `get_daily_brief` (блок `life`). Решта інструментів для звичок (`list_habits_today`, `log_habit_progress`, `undo_habit_progress`, `mark_habit_day`) і календаря (`get_availability`, `find_conflicts`, `schedule_task`) уже були.
- Опис кожного інструмента нагадує ШІ: не вигадувати виконань, зобов’язань і подій; події календаря лише для читання (джерело істини — Proton); звички веде AnyHabit.
- OAuth 2.1: динамічна реєстрація клієнта (`/oauth/register`), PKCE S256, scope `mcp`. Метадані: `/.well-known/oauth-authorization-server` і `/.well-known/oauth-protected-resource/api/mcp`.
- З’єднання OAuth можна відкликати в «Профіль → MCP». Дії клієнта потрапляють в аудит під його назвою.
- Ключ API для ШІ (`tududictl ai-key mini-cat`) підходить клієнтам, які вміють надсилати `Authorization: Bearer`. Це, наприклад, локальні агенти, Codex чи Claude. ChatGPT таких ключів не передає.

## Варіанти для хмарного ChatGPT

Хмарний ChatGPT і далі не дістанеться до tududi: публічно відкрито лише ICS-стрічку задач (власник дозволив тільки її), а `/api/mcp` і OAuth доступні лише з приватної мережі та tailnet. Кожен варіант нижче потребує окремого рішення власника.

1. **Secure MCP Tunnel (без відкриття в інтернет).**
   - На цьому комп’ютері працює `openai/tunnel-client`. Він робить лише вихідні з’єднання до `api.openai.com:443` і пересилає запити на `http://127.0.0.1:3020/api/mcp`.
   - Потрібні організація OpenAI Platform із правами Tunnels (Read + Manage, щоб створити тунель; Read + Use, щоб ним користуватися), ключ Platform API і тариф ChatGPT, на якому можна додавати власні MCP-сервери.
   - За документацією OAuth-сервер не тунелюється автоматично. Чи пройде вхід через адресу tailnet, не перевірено.
   - Увесь вміст запитів і відповідей проходить через OpenAI.
2. **Tailscale Funnel лише для `/api/mcp`, `/oauth/*` і `/.well-known/oauth-*`.**
   - Це публічний HTTPS. Потрібен ваш явний дозвіл на відкриття в інтернет.
   - Додатково варто обмежити доступ діапазонами з `chatgpt-connectors.json`.
3. **Без ChatGPT.** mini-cat працює з tududi через клієнта на комп’ютері в tailnet (Codex, Claude Code або інший MCP-клієнт) із ключем ШІ.

## Налаштування в ChatGPT (після вибору варіанта 1 або 2)

1. ChatGPT на вебі → Settings → Plugins/Apps → Add → Create MCP app (назви пунктів змінюються). Для тунелю виберіть Connection: Tunnel і `tunnel_id`.
2. URL: `https://<адреса>/api/mcp`. Authentication: OAuth. Клієнт зареєструється динамічно.
3. Увійдіть у tududi у вікні авторизації й дозвольте доступ.
4. Додайте застосунок до dot `mini-cat` і вставте інструкцію з `PROMPT.md`.
5. Перевірка: попросіть «Покажи план на сьогодні». Має спрацювати `get_daily_agenda`, а журнал аудиту має бути порожнім, бо це читання.
