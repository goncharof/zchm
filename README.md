# Заклятье Чёрного мага — в браузере

Браузерная версия первой постсоветской настольной ролевой игры (ЗАО «Камелот», Санкт-Петербург, 1997).
Движок ведёт механику по Инструкции, Книга Жизни читается как книга-игра. Сервер не нужен: статическая
сборка, сохранения в браузере, работает без сети и ставится на телефон как приложение.

*In English: a browser port of the first post-Soviet tabletop RPG (1997) with a rules engine, a 647-paragraph
gamebook, online co-op and three kinds of game master — see [In English](#in-english) below.*

**Играть: https://goncharof.github.io/zchm/** — одиночная игра, открывается сразу в браузере.

**Игра по сети: https://zchm.onrender.com** — комнаты для компании, сценарный ведущий. Сервер бесплатный и засыпает
без игроков: первое открытие после простоя занимает около минуты.

![Главный экран на компьютере](docs/img/home-desktop.jpg)

![Локация: выходы из помещения, параграф Книги Жизни и план, который открывается по мере пути](docs/img/location-desktop.jpg)

![Телефон: главная, локация, бой, бестиарий](docs/img/mobile.jpg)

Один ход на телефоне — ворота города, параграф Книги, бой и его итог:

![Один ход на телефоне: быстрый старт, карта, ворота, параграф, бой, итог боя](docs/img/turn.gif)

## Что есть
- Партия из пяти классов (воин, варвар, вор, маг, жрец), уровни 0–12, лавка, трактиры, быстрый старт.
- Карта мира: партия идёт по клеткам дорог и может остановиться на любом кресте; встреча из главы «Дорога» случается там, где застала, и не отпускает, пока не разыграна; карта открывается по мере пути и приближена к разведанной части.
- По локации партия идёт из помещения в соседнее: выходы названы словами («впереди площадь, направо дверь»),
  план проступает на листе там, где партия уже была. Все 14 планов сверены с рисунками книги; потайную дверь
  партия не видит, пока её не найдёт вор или маг (или не повезёт остальным).
- 15 локаций Книги Жизни, 647 параграфов. Каждый параграф — дерево этапов: что видно при входе, что открывается
  по выбору, после боя, проверки удачи или броска; кнопки боя, находок и платежей берутся из текста, а монстры,
  которые по книге нападают сами, начинают бой без кнопки.
- Пошаговый бой по правилам: дистанция, инициатива, храбрость, особые атаки, бегство, стрелы и метательное оружие,
  союзники и спутники, магия монстров; после боя — итог: опыт и потери каждого героя.
- 91 заклинание жреца и мага, большинство отыгрывается автоматически; на остальные («Чувство зла», «Озарение»,
  разведка тенью) игра отвечает словами по книге и Бестиарию.
- Мимо тех, кто напал, вглубь не пройти, пока бой не выигран; полегла вся партия — игра окончена, сбежавший
  выносит товарищей без сознания. Монеты можно передать товарищу.
- Настройки игры: правила, которые стол выбирает сам. «18 на кубике попадает всегда» — без него герой в полном
  доспехе неуязвим для обычных ударов; «Мимо напавших не пройти» и «Проигранный бой губит партию» — кому игра
  слишком сурова, выключает их одним переключателем.
- Бестиарий на 97 статей с рисунками Олега Гвалии, 18 артефактов, Книга Сумерек как предыстория, справка по правилам.
- Финальная схватка с Чёрным магом.
- Режим ведущего: текст параграфов скрыт, чтобы его читал живой ведущий.
- Звук без единого файла: кубик, удар, заклинание, победа — синтез в браузере, выключается одной кнопкой.
- Проверка игрой: бот проходит каждый параграф книги всеми путями и целые кампании — от первого дня до дуэли с
  Чёрным магом; если игра всё же сломается, игрок увидит окно с отчётом, который можно скопировать.
- Игра по сети командой: ИИ-ведущий (цепочка бесплатных моделей и Claude), сценарный ведущий без ИИ (ведёт книгу
  кнопками и понимает обычные реплики: «осматриваемся», «выходим из города», «сколько у нас денег», в бою — «бью
  гнолла», «стреляем», «лечу Конана») или живой
  ведущий с пультом («Книга ведущего»: параграф с тайными пометками, «прочитать игрокам», все выходы помещения); чат с любого экрана, ход по готовности, командные решения с коротким отсчётом, озвучка,
  «Отложить игру» и возврат за стол в следующий раз или после обновления страницы.
- Оформление под коробку 1997 года: логотип и обложка с коробки, текст Книги на свитке с её страниц, резной
  каменный фриз с рамки крышки, рисунки Олега Гвалии; удобно и на телефоне, и на компьютере. На экране только то, что нужно для хода: пояснения — под знаком вопроса,
  сохранения и настройки комнаты — в окнах.

## Запуск
```bash
pnpm install
pnpm dev          # одиночная игра: http://localhost:5173
pnpm test         # тесты
pnpm build        # сборка в dist/
```

## Игра по сети и ИИ-ведущий
```bash
pnpm server                         # сервер на 8787; без ключей ходы ведёт сценарный ведущий (кнопки по книге)
GROQ_API_KEY=... pnpm server        # бесплатная облачная модель (также GEMINI_API_KEY, CEREBRAS_API_KEY, OPENROUTER_API_KEY)
ANTHROPIC_API_KEY=... pnpm server   # Claude (платно); ключи можно сочетать — модели пробуются по очереди
pnpm dev                            # в другом терминале; на главной — «Игра по сети»
```
Ключи удобнее положить в файл `.env.local` в корне проекта, по строке `GROQ_API_KEY=...` на ключ: сервер читает его
при запуске, в git и в Docker-образ файл не попадает.
Хозяин создаёт комнату и сообщает код, остальные входят по коду со своих устройств и берут героев.
Ведущий — ИИ, сценарный ведущий без ИИ, кто-то из игроков или никто. ИИ-ведущий читает Книгу Жизни, рассказывает,
озвучивает персонажей и сам бросает за проверки; если ни одна модель не отвечает, ход берёт сценарный ведущий —
он показывает сцену из книги и кнопки вариантов. Бои игроки ведут на экране боя; сценарному ведущему ход боя можно
и написать словами («бью гнолла», «сходимся вплотную», «бежим»).
Продакшен — один процесс: `pnpm build && pnpm build:server && pnpm start` или `docker build -t zchm . &&
docker run -p 8787:8787 -v zchm-data:/data -e ANTHROPIC_API_KEY=... zchm`.

Как дать доступ друзьям — бесплатный хостинг (Render + Neon), туннель на один вечер или постоянный сервер —
описано в `docs/DEPLOY.md`.

Одиночную игру можно выложить на любой статический хостинг (`base: './'`), для GitHub Pages готов workflow
`.github/workflows/deploy.yml` (выкладывает, когда репозиторий публичный). Сетевой игре нужен сервер (см. выше);
адрес сайта с сервером задаётся сборке переменной `VITE_ONLINE_URL` — тогда карточка «Игра по сети» ведёт на него.

## Данные
JSON в `src/data/` генерируются из оцифрованной коробки скриптами в `tools/` (см. `CLAUDE.md`).
Исходные PDF в репозиторий не входят: `tools/fetch_sources.sh` скачивает их с zakoldovka.com.

## Документация для разработки
`CLAUDE.md` — точка входа; `docs/PROGRESS.md` — состояние и планы; `docs/DECISIONS.md` — решения и трактовки
правил; `docs/RULES.md` — конспект Инструкции; `docs/ARCHITECTURE.md` — устройство кода; `docs/SOURCES.md` — источники.

## In English
**The Black Mage's Spell** («Заклятье Чёрного мага», Kamelot, St. Petersburg, 1997) was the first tabletop
role-playing game published in post-Soviet Russia: a box with a rulebook, a bestiary, a world map and an adventure
book that a game master reads aloud. This project turns the box into a web app. It is non-commercial and built from
a 2020 fan digitisation that the game's author allowed to be distributed freely.

- **Play in the browser:** https://goncharof.github.io/zchm/ (single player, works offline, installable as a PWA).
  Online rooms for a group: https://zchm.onrender.com (free hosting, so the first load after idle takes about a minute).
  The interface and all game texts are in Russian.
- **A rules engine instead of a human referee:** five classes and levels 0–12, turn-based combat with range,
  initiative, morale and special attacks, 91 spells (most resolved automatically), shops, loot, experience; house
  rules the table can switch on and off in the game settings.
- **The adventure book as a gamebook:** 15 chapters and 647 paragraphs, each marked up as a tree of stages (what is
  seen on entering, what a choice, a fight or a luck roll opens). Parties walk the 14 location plans room by room and
  the plan is revealed as they go; secret doors stay hidden until found.
- **Three game masters for online play:** an LLM game master that calls the engine through tools (free
  OpenAI-compatible models in a fallback chain, or Claude), a scripted game master with no AI that runs the whole
  book with buttons and understands ordinary Russian phrases, and a human game master with a console.
- **Stack:** Vue 3, TypeScript, Pinia, Vite; Node.js with socket.io for rooms; Postgres or files for storage.
  The game logic is one module shared by the browser and the server. Game data is generated from the scanned
  box by Python scripts in `tools/`.
- **Checks:** 465 Vitest tests (engine, book markup, real sockets, a fuzz test of combat against the whole
  bestiary), a bot that walks every path of every paragraph, and Playwright walkthroughs on desktop and phone sizes.

```bash
pnpm install
pnpm dev      # single player at http://localhost:5173
pnpm server   # rooms on port 8787; without API keys the scripted game master runs the game
pnpm test
```

The code is MIT-licensed; the game's texts and illustrations belong to their authors (see `NOTICE.md`).

## Авторы и права
Игра: автор-составитель Ж. Г. Багдасаров, художественный текст О. А. Тарасов, графика О. В. Гвалия.
© Багдасаров Ж. Г., ЗАО «Камелот», 1997. Оцифровка — П. Немченко, 2020, с разрешения автора на свободное
распространение. Этот проект некоммерческий; материалы игры приведены с указанием авторов.

Код проекта — под лицензией MIT (`LICENSE`). На тексты, иллюстрации, карту и логотип игры она не распространяется:
чьи они и на каких условиях здесь — в `NOTICE.md`.
