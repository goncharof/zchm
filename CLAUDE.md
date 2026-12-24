# Заклятье Чёрного мага — браузерная версия

Воспроизведение в браузере настольной ролевой игры «Заклятье Чёрного мага» (ЗАО «Камелот», 1997,
автор-составитель Ж. Г. Багдасаров). Формат — «цифровой ведущий»: движок берёт на себя
механику (персонажи, кубики, бой, магия, лавка, опыт), а Книга Жизни подаётся как книга-игра
по локациям. Играть можно без ведущего и с ведущим (режим ведущего прячет текст параграфов).

## Где что лежит (читать в первую очередь)
- `docs/PROGRESS.md` — текущее состояние и следующие шаги. **Начинать сессию отсюда.**
- `docs/DECISIONS.md` — журнал решений (стек, хаусрулы, трактовки правил). Новые решения дописывать туда.
- `docs/ARCHITECTURE.md` — модули, поток данных, форма состояния.
- `docs/RULES.md` — конспект правил игры со ссылками на страницы Инструкции и список неоднозначностей.
- `docs/SOURCES.md` — происхождение материалов, разрешение автора, что можно и нельзя.
- `docs/BOOK_STRUCTURE.md` — как устроена Книга Жизни и как её размечать для ИИ- и сценарного ведущего; `docs/book-review/` — найденные ошибки разметки по главам.
- `docs/DEPLOY.md` — как вывести игру в сеть: бесплатно (Render + Neon, `render.yaml`), туннель на вечер, VPS с Docker, Fly.io; переменные окружения.

## Стек
Фронтенд: Vue 3 + Vite + TypeScript + Pinia + vue-router (hash-режим); одиночная игра работает без сервера
(localStorage, экспорт/импорт JSON, PWA). Сетевая игра: сервер Node.js + socket.io в `server/`, игровая
логика общая (`src/game/session.ts`), ведущий — цепочка моделей (бесплатные через OpenAI-совместимый API,
Claude через `@anthropic-ai/sdk`) с запасным сценарным ведущим без ИИ. Тесты — Vitest.
Пакетный менеджер — pnpm.

## Команды
```bash
pnpm dev            # dev-сервер
pnpm test           # тесты движка (tests/**/*.test.ts)
pnpm typecheck      # vue-tsc --noEmit
pnpm build          # typecheck + vite build → dist/
#   VITE_ONLINE_URL=https://сайт-с-сервером pnpm build — сборка без сервера (GitHub Pages): карточка «Игра по сети» ведёт на этот сайт
pnpm server         # сервер сетевой игры (tsx watch, порт 8787); вместе с pnpm dev — Vite проксирует /socket.io
pnpm build:server && pnpm start   # продакшен: node server-dist/index.js раздаёт dist и сокеты на одном порту
# окружение сервера: PORT, HOST, DATA_DIR (data/rooms), DATABASE_URL (комнаты в Postgres вместо файлов), STATIC_DIR (dist);
#   модели ведущего — server/gm/providers.ts
#   (GEMINI_API_KEY, MISTRAL_API_KEY, CEREBRAS_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY, LLM_BASE_URL+LLM_MODEL, ANTHROPIC_API_KEY, GM_CHAIN);
#   без ключей ходы ведёт сценарный ведущий; ключи можно положить в .env.local (KEY=value, не в git и не в Docker)
pnpm exec tsx tools/qa/fake-gm-server.ts   # сервер с демо-ведущим без Claude API (для проверки интерфейса)
node tools/qa/online.mjs                    # при pnpm dev + демо-сервере: два игрока в комнате, скриншоты
node tools/qa/saves.mjs [url] [outDir]      # при pnpm dev + pnpm server: сохранения, «Отложить игру», недавние комнаты
node tools/qa/live-gm.mjs [url] [outDir]    # при pnpm dev --port 5177 + pnpm server: живой ведущий ведёт партию с пульта «Книга ведущего»
tools/fetch_sources.sh   # скачать оцифрованную коробку (120 МБ) в source/pdf и создать tools/.venv
pnpm data:bestiary  # source/pdf → src/data/bestiary.json + public/img/bestiary/*.jpg
pnpm data:thumbs    # public/img/bestiary/*.jpg → public/img/bestiary/thumb/*.jpg (уменьшенные копии для интерфейса; data:bestiary вызывает сам)
pnpm data:book      # → src/data/locations.json + public/img/locations/*.jpg
tools/.venv/bin/python -I tools/build_book_of_life.py --check [локация …]   # только проверить разметку книги, ничего не записывая
tools/.venv/bin/python -I tools/mark_attacks.py   # пометить в tools/book/*.json этапы, где монстры нападают сами (hints.attack), затем pnpm data:book
pnpm data:world     # → src/data/world.json + public/img/map/world.jpg
pnpm data:rules     # → src/data/{classes,weapons,armor,items,artifacts,spells,rules}.json
pnpm data:lore      # → src/data/lore.json (Книга Сумерек)
pnpm data:brand     # source/pdf → src/assets/brand/{scroll.png,flourish.png,frieze.jpg} (свиток, вензель, каменный фриз для оформления)
pnpm data:plan-boxes # public/img/locations + tools/plans → tools/plan_boxes.json (контуры помещений на планах; после — pnpm data:plans)
pnpm data:plans     # tools/plans/<локация>.json → src/data/plans.json (графы помещений; проверка разметки: tsx tools/build_plans.ts --check <id>)
pnpm exec tsx tools/plan_text.ts <id>   # начало текста каждого параграфа локации — помощник разметки плана
node tools/qa/plan-overlay.mjs <id> [outDir] [--raw]   # план со связями помещений поверх картинки — сверка разметки глазами (сервер не нужен)
node tools/qa/screens.mjs [url] [outDir]  # при запущенном pnpm dev: проход по экранам в Chrome, скриншоты desktop/mobile в tools/qa/out, отчёт об ошибках и горизонтальной прокрутке
node tools/qa/offline.mjs [url]           # при pnpm build && pnpm preview --port 5178: проверка игры без сети
node tools/qa/readme-shots.mjs [url] [outDir]  # при pnpm dev --port 5177: скриншоты для README → docs/img/*.jpg
node tools/qa/readme-gif.mjs [url] [outFile]   # при pnpm dev --port 5177: анимация одного хода для README → docs/img/turn.gif (кадры склеивает Pillow)
pnpm qa:book        # обход Книги Жизни ботом: все пути кнопок + сценарный ведущий → tools/qa/out/book-walk.md (после правки разметки)
pnpm qa:campaign [игр] [explorer|cautious|rusher …] [настройка=on|off …]   # прогон кампании целиком ботом: карта, планы, бои, лавка, финал → tools/qa/out/campaign.md (после правки правил, боя, книги); настройка игры — для сравнения трудности: topRollHits=off
```

## Структура
```
source/pdf/      оцифрованные книги (не в git, см. tools/fetch_sources.sh); source/text/ — выгруженный текст (в git)
tools/           Python-скрипты извлечения данных (tools/.venv: pypdfium2, pillow)
src/types.ts     схема всех данных (JSON в src/data должен ей соответствовать)
src/data/        сгенерированные JSON — НЕ править руками, править скрипты в tools/; разметка книги: деревья этапов — tools/book/<локация>.json
                 (docs/BOOK_STRUCTURE.md, раздел 7), точечные правки старой разметки — tools/book_overrides.json;
                 планы локаций (связи помещений) — tools/plans/<локация>.json, формат в шапке tools/build_plans.ts
src/assets/brand/ картинки оформления из оцифровки (собирает tools/build_brand.py): свиток, вензель со щитом, каменный фриз
src/engine/      чистая логика без Vue: dice, character, combat, spells, inventory
src/game/        GameSession — все команды партии (общие для браузера и сервера), таблица прав COMMANDS
src/net/         протокол и клиент сетевой игры (socket.io)
server/          сервер сетевой игры и ИИ-ведущий (server/gm)
src/stores/      Pinia: game (партия, сохранения), combat
src/views/       экраны (роутер), src/components/ — переиспользуемые куски
public/img/      картинки (иллюстрации бестиария, планы локаций, карта мира); при их изменении поднять CACHE в public/sw.js
public/sw.js     service worker (офлайн), public/manifest.webmanifest + public/icons — установка как приложение
tests/           Vitest: движок, стор, сквозной прогон приложения в jsdom
tools/qa/        визуальный прогон в Chrome (playwright-core), обход Книги Жизни ботом (book-walk.ts), прогон кампании целиком (campaign.ts)
docs/            документация проекта
```

## Правила работы
- Язык интерфейса, данных и документации — русский. Код, идентификаторы, коммиты — английский.
- Исходные тексты игры не переписывать «своими словами»: описания монстров, заклинаний, параграфы
  Книги Жизни цитируются как есть (исправляются только явные опечатки OCR).
- Правила реализуются по Инструкции; где текст неполон — выбирается вариант, помечается «ХАУСРУЛ»
  в `docs/RULES.md` и `docs/DECISIONS.md`, а в коде — комментарием `// ХАУСРУЛ:`.
- Движок (`src/engine`) и сессия (`src/game`) не зависят от Vue и от `localStorage`; всё состояние сериализуемо.
- Правило, которое стол может включить или выключить, — настройка игры (`docs/DECISIONS.md`, «Настройки игры…»): поле в
  `GameRules`, строка в `RULE_OPTIONS` (`src/engine/rules.ts`), проверка `ruleOn(…)` там, где правило действует, строка в
  `tests/game-rules.test.ts`. Окно «Настройки игры» (`GameSettings.vue`) покажет её само; меняет хозяин (`setRule`).
- Новая команда партии: метод в `GameSession` + строка в `COMMANDS` (роль) + обёртка в сторе; UI не меняет
  состояние напрямую — только через команды (иначе в сетевой игре изменение увидит один игрок).
- Сценарный ведущий (`server/gm/script.ts`; кнопки — `offers.ts`, разбор реплик — `match.ts` и `talk.ts`, ответы на
  заклинания — `spell-replies.ts`, бой словами — `fight.ts`): фраза игрока, которую он должен
  понимать, — строка в `tests/script-talk.test.ts`; текст книги и Бестиария цитируется дословно, свои слова ведущего
  (связки-атмосфера) — только в `server/gm/flavor.ts`.
- ИИ-ведущий: системный промпт и набор инструментов не менять «на лету» (сломается кэш); история только
  дописывается (исключение — перезапуск длинного разговора с кратким содержанием, `GM_HISTORY_CHARS`);
  механика — только через инструменты.
- Оформление — «под коробку» (`docs/DECISIONS.md`, «Оформление под коробку»): токены и компоненты — в `src/style.css`
  (палитра коробки: `--blood`, `--stone`, `--parchment`); заголовки — Monomakh (`h1` — красным, как надпись на крышке),
  текст Книги и рассказ ведущего — на свитке (`paragraph-text`; без свитка тем же шрифтом — `book-text`, Old Standard TT),
  интерфейс — Inter. Новые экраны собирать из существующих классов (`card` — каменная плита, `row`, `cols`, `tabs`, `badge`,
  `flourish` — вензель со щитом, кнопки `primary`/`danger`/`small`); углы почти прямые (`--radius`), «пилюль» нет.
  Картинки оформления не рисовать от руки — брать из оцифровки скриптом `tools/build_brand.py`. Эмодзи в интерфейсе
  не ставить — значки Lucide; подпись, пришедшую с сервера с эмодзи, рисует `GlyphLabel`. Выпавший кубик — `DieFace`. Проверять на 390 и 1280 px
  и на телефоне в альбомной ориентации (`node tools/qa/screens.mjs`). Подсветку при наведении писать внутри
  `@media (hover: hover)` (на тач-экране она залипает). Картинки бренда — `public/img/brand`.
- Случайность только через `src/engine/dice.ts` (подменяемый генератор, чтобы тесты были детерминированы).
- По локации партия идёт из помещения в соседнее (`src/engine/plans.ts`, `GameSession.moveTo`); тесты механики книги
  открывают помещения по номеру — правило планов в них выключено в `tests/setup.ts`, включает его `enablePlans()`.
  Мимо тех, кто напал (`hints.attack`) или стоит на пути (`bars` в разметке этапа), вглубь не пройти, пока бой не выигран
  (`GameSession.roomBlocked`, `docs/RULES.md`, п. 26; настройка игры `guardsBar`).
- После заметных изменений обновлять `docs/PROGRESS.md` (что сделано, что дальше) и при необходимости `docs/DECISIONS.md`.
- README — витрина публичного репозитория: после заметных изменений интерфейса или возможностей переснять скриншоты
  (`node tools/qa/readme-shots.mjs`) и сверить раздел «Что есть».
- Коммиты — по скиллу `.claude/skills/commit`: Conventional Commits `type(scope): описание строчными` на английском,
  одно логическое изменение на коммит, **без `Co-Authored-By`**; вариант сообщения 1 («что сделано») без ожидания выбора.

## Лицензия материалов
Тексты и иллюстрации © Багдасаров Ж. Г., ЗАО «Камелот», 1997. Оцифровка П. Немченко, 2020,
с разрешения автора на свободное распространение. Проект некоммерческий, с указанием авторов.
Подробности в `docs/SOURCES.md`.

Код проекта — MIT (`LICENSE`); материалы игры под неё не попадают — их перечень и условия в `NOTICE.md`
(появился новый каталог с материалами игры — дописать туда).
