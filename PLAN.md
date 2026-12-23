# План создания TS-агента для мониторинга вакансий на GitHub Actions

## Цель
Создать простого агента на TypeScript, который каждый час запускается в GitHub Actions, собирает вакансии с `justjoin.it` и `nofluffjobs.com/pl`, фильтрует их по файлу инструкций (`QA`, `Krakow`), запоминает уже просмотренные вакансии в SQLite и отправляет новые релевантные вакансии в Telegram.

---

## 1. Структура проекта

```text
simple-agent/
├── .github/
│   └── workflows/
│       └── job-monitor.yml      # Cron-запуск каждый час + коммит обновлённой SQLite
├── data/
│   └── jobs.db                  # SQLite-база (хранится в репозитории / ветке state)
├── instructions.md              # Инструкции для агента (QA, Krakow и критерии отбора)
├── src/
│   ├── index.ts                 # Точка входа и оркестрация цикла агента
│   ├── config.ts                # Загрузка env-переменных и флагов запуска
│   ├── instructions.ts          # Чтение и парсинг instructions.md
│   ├── db/
│   │   ├── client.ts            # Инициализация SQLite и схема таблиц
│   │   └── repository.ts        # Дедупликация, сохранение вакансий, лог запусков
│   ├── scrapers/
│   │   ├── types.ts             # Единый интерфейс JobPosting
│   │   ├── justjoin.ts          # Сбор вакансий с justjoin.it
│   │   └── nofluffjobs.ts       # Сбор вакансий с nofluffjobs.com/pl
│   ├── agent/
│   │   └── filter.ts            # Оценка/фильтрация вакансий по instructions.md
│   └── notify/
│       └── telegram.ts          # Форматирование и отправка в Telegram Bot API
├── package.json
├── tsconfig.json
└── .env.example
```

---

## 2. Стек и зависимости

- **Runtime:** Node.js 22+ + TypeScript (`tsx` для запуска в CI и локально, или сборка через `tsc`).
- **SQLite:** `better-sqlite3` (`@types/better-sqlite3`).
- **Сбор данных:**
  - Нативный `fetch` для JSON API.
  - `playwright` (опционально / как fallback), если потребуется обходить JS-рендеринг или защиту от ботов.
- **Фильтрация агента:**
  - LLM-оценка по `instructions.md` (например, через `openai` SDK / GitHub Models с `GITHUB_TOKEN` или `LLM_API_KEY`) + детерминированный fallback по ключевым словам.
- **Telegram:** нативный `fetch` к Telegram Bot API (`sendMessage`).

---

## 3. Этапы реализации

### Этап 1. Инициализация проекта и конфигурация
1. Инициализировать `package.json` (`"type": "module"`) и `tsconfig.json` (`strict: true`, `NodeNext`).
2. Настроить скрипты: `start`, `dev`, `typecheck`, `test`.
3. Добавить `.env.example` с переменными:
   - `TELEGRAM_BOT_TOKEN`
   - `TELEGRAM_CHAT_ID`
   - `LLM_API_KEY` (опционально)
   - `DRY_RUN` (`true`/`false`)

### Этап 2. Файл инструкций (`instructions.md`)
1. Описать в `instructions.md` критерии поиска:
   - **Роль:** QA, Quality Assurance, Test Engineer, SDET, Automation QA, Manual QA.
   - **Локация:** Krakow / Kraków (плюс правила для remote/hybrid).
   - **Дополнительные правила:** исключения, язык, предпочтения по стеку и уровню.
2. Реализовать `src/instructions.ts` для чтения файла при каждом запуске.

### Этап 3. Память на SQLite (`src/db/`)
1. Создать таблицы при инициализации:
   - `seen_jobs`:
     - `id TEXT PRIMARY KEY` (например, `justjoin:<slug>` или `nfj:<id>`)
     - `source TEXT NOT NULL`
     - `title TEXT NOT NULL`
     - `company TEXT`
     - `location TEXT`
     - `salary TEXT`
     - `url TEXT NOT NULL`
     - `is_relevant INTEGER NOT NULL` (`0` / `1`)
     - `reason TEXT`
     - `first_seen_at TEXT NOT NULL`
     - `notified_at TEXT`
   - `runs`:
     - `id INTEGER PRIMARY KEY AUTOINCREMENT`
     - `started_at TEXT`, `finished_at TEXT`, `fetched_count INTEGER`, `new_count INTEGER`, `notified_count INTEGER`, `status TEXT`, `error TEXT`
2. Сохранять в `seen_jobs` все новые вакансии (включая отклонённые с `is_relevant = 0`), чтобы не проверять их повторно каждый час.

### Этап 4. Сборщики вакансий (`src/scrapers/`)
1. Определить общий интерфейс `JobPosting` (`id`, `source`, `title`, `company`, `location`, `salary`, `url`, `tags`, `descriptionSnippet`).
2. **JustJoin.it (`justjoin.ts`):** забирать вакансии для категории `Testing` и города `Kraków` (через JSON/Next.js endpoint или Playwright при блокировке).
3. **NoFluffJobs (`nofluffjobs.ts`):** забирать вакансии с `nofluffjobs.com/pl` для категории `testing` и города `krakow` (через поисковый API или Playwright).
4. Изолировать ошибки: сбой одного сайта не должен прерывать обработку второго.

### Этап 5. Логика фильтрации агента (`src/agent/filter.ts`)
1. Отсеять вакансии, уже присутствующие в `seen_jobs`.
2. Применить базовую проверку по локации/категории.
3. Оценить новые вакансии на соответствие `instructions.md` (через LLM с structured JSON output или rule-based matcher).

### Этап 6. Уведомления в Telegram (`src/notify/telegram.ts`)
1. Форматировать сообщение в HTML (`<b>`, `<a href="...">`) с экранированием спецсимволов.
2. Отправлять: источник, название, компанию, локацию, зарплату (если указана), ссылку и краткое пояснение.
3. Добавить задержку ~300–500 мс между сообщениями и режим первичной инициализации (`--seed` / лимит), чтобы не заспамить чат при первом запуске.

### Этап 7. GitHub Actions Workflow (`.github/workflows/job-monitor.yml`)
1. Настроить триггеры:
   - `schedule: - cron: '0 * * * *'` (каждый час)
   - `workflow_dispatch` (ручной запуск)
2. Настроить сохранение SQLite между запусками:
   - Выдать `permissions: contents: write`.
   - После успешного прогона коммитить и пушить `data/jobs.db` (в отдельную ветку `state` или в `main` с `[skip ci]`, чтобы не триггерить повторный workflow).
3. Добавить секреты в настройках репозитория: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, опционально `LLM_API_KEY`.

---

## 4. Проверка и запуск

1. **Юнит-тесты:** дедупликация в SQLite, чтение `instructions.md`, экранирование HTML для Telegram.
2. **Локальный тест (`DRY_RUN=true`):** убедиться, что оба источника возвращают вакансии, а повторный запуск не находит новых дублей.
3. **Тестовая отправка в Telegram:** проверить доставку и форматирование сообщений на реальном чате.
4. **Проверка в GitHub Actions:** запустить вручную через `workflow_dispatch` и убедиться, что `data/jobs.db` сохраняется между запусками.
