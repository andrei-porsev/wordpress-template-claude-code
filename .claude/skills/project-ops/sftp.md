# SFTP / FTP

Конфиг: `.vscode/sftp.json` (SFTP). Если в `.vscode/settings.json` стоит `"sftp.config": "sftp-ftp.json"` — скрипты (сверка, заливка, разведка, проверка сессии) и хук `post-edit` сами читают FTP-файл, **агент его не открывает**.

Человек в Command Palette: `SFTP: Download Project`, `SFTP: Upload File`, `SFTP: Sync Remote → Local`. Агент — только скрипт ниже.

## Скрипт

Из корня репозитория. Если скрипт пишет «Нет зависимостей» — один раз:

```bash
node .claude/skills/project-ops/scripts/install-deps.mjs
```

Дальше:

```bash
node .claude/skills/project-ops/scripts/sftp-sync.mjs test
node .claude/skills/project-ops/scripts/sftp-sync.mjs list [<rel>]
node .claude/skills/project-ops/scripts/sftp-sync.mjs compare [--json]
node .claude/skills/project-ops/scripts/sftp-sync.mjs deploy [--yes]
node .claude/skills/project-ops/scripts/sftp-sync.mjs download <rel> [<rel>...]
node .claude/skills/project-ops/scripts/sftp-sync.mjs upload <rel> [<rel>...]
node .claude/skills/project-ops/scripts/sftp-sync.mjs sync-down [--force]
node .claude/skills/project-ops/scripts/sftp-sync.mjs sync-up
node .claude/skills/project-ops/scripts/sftp-sync.mjs fetch <rel> <файл>
node .claude/skills/project-ops/scripts/sftp-sync.mjs put <файл> <rel>
node .claude/skills/project-ops/scripts/sftp-sync.mjs remove <rel>
```

Запуск сессии — `node .claude/skills/project-ops/scripts/session-check.mjs [--stage]`: локальное состояние, `compare`, версии против прошлой сессии,
быстрая проверка безопасности, обновления скиллов (`WORKFLOW.md` → 2.1). Только чтение. Снимки — `.claude/.state/sync-*.json`, `versions-*.json`.

Stage: флаг `--stage` (любая команда `sftp-sync.mjs` / `ssh-exec.mjs`) берёт `.vscode/sftp-stage.json` и `ssh-stage.json` вместо боевых. Хук `post-edit` в режиме `stage-auto` делает то же через переменные `SFTP_CONFIG` / `SSH_CONFIG`. На одну правку хук входит на сервер один раз (`server-session.mjs`, решение 074).

`rel` — путь от корня репо, как в git (`wp-content/themes/…/functions.php`). Каталог — рекурсивно, `node_modules`/`vendor` пропускаются.

| Команда | Когда |
|---------|--------|
| `test` | Проверить, что host/логин живые. После заполнения конфига — первым делом. |
| `list [<rel>]` | Листинг папки на сервере (тип, размер, время) — без SSH. |
| `compare [--json]` | Сверка своего кода (whitelist) без перезаписи: совпадают / изменены на сервере (чужие) / изменены локально (не залиты) / конфликт / отличаются без снимка. Перед задачей и перед выкаткой. |
| `deploy [--yes]` | «Выкати на прод»: изменения в git от последнего тега `deploy-*` (первый раз — от `baseline`) по своему коду. Стоп: незакоммиченное, чужие правки или конфликт на сервере, ошибка `php -l`. Без `--yes` — план (показать пользователю), с `--yes` — бэкап, заливка и удаление пачкой, проверка сайта (HTTP < 500); ошибка — откат всей пачки; успех — тег `deploy-<время>` (на stage тег не ставится). После — проверка в браузере и `git push --tags`. |
| `download` | Забрать конкретные файлы с сервера (папка — рекурсивно). Родительская тема и сторонние плагины для чтения — ложатся вне git, править не даст `guard-paths`. |
| `upload` | Залить указанные пути; обновляет снимок. В `guarded-auto` / `stage-auto` заливает хук; вручную — режим `manual` по команде или «да» (см. `ssh.md`). |
| `fetch <rel> <файл>` | Забрать серверную версию в произвольный локальный файл (бэкап хука). Нет на сервере — вывод `MISSING`, код 3. |
| `put <файл> <rel>` | Залить произвольный локальный файл на путь `rel` (откат из бэкапа). |
| `remove <rel>` | Удалить файл на сервере (откат новой заливки). |
| `sync-down [--force]` | Перед задачей: скачать **только изменённое на сервере** (whitelist из `ignore`), удалённое там — удалить локально. Незалитые локальные правки и конфликты не трогает — перечисляет. `--force` — перезаписать всё серверной версией (только после решения пользователя по конфликтам). |
| `sync-up` | Весь whitelist на сервер. Только явная просьба «залей всё» и SSH = да. |

Вёрстка макета (`markup/`) — отдельный скрипт `markup.mjs publish [--all]` / `url`: только stage, изменённое против снимка, в конце ссылка на стартовую страницу (человеку — `/markup`).

## Подключение (человек один раз)

1. SFTP: заполнить `host`, `username`, `password` или `privateKeyPath`, `remotePath` в `.vscode/sftp.json`. Пароль в git не коммитить, если проект публичный; в этом шаблоне файл в git — не светить его в чат.
2. FTP: скопировать `sftp-ftp.json.example` → `sftp-ftp.json`, заполнить, в settings `"sftp.config": "sftp-ftp.json"`.
3. Слаги в `ignore`/`watcher` — `project-base/project.json` + `gen-whitelist.mjs`, не руками.
4. Агент: `test`. Успех — `OK host remotePath`. Хост пустой — остановиться; если нет в `ACCESS.md` — попросить заполнить конфиг и сразу записать ответ туда.

## Инварианты

- Не читать и не цитировать `password` / `passphrase`.
- `sync-down` ≠ «скачать весь сайт»: ядро WP и чужие плагины не трогаем (это уже в `ignore`).
- После `sync-down` — `git status`; чужие изменения не смешивать со своей задачей.
- Пришёл SCSS (`sync-down` / `compare` подсказывают) — `compile-scss.mjs --check`; «CSS УСТАРЕЛ» — по `WORKFLOW.md` → 2.1 (вопрос, сам не заливать).
- **Снимок** последней синхронизации — `.claude/.state/sync-<конфиг>.json` (свой у `sftp.json` и `sftp-stage.json`, не в git). Пишут `sync-down`, `upload`, `compare` (для совпадающих).
  Нет снимка (первая сверка) — направление отличий неизвестно: группа «отличаются без снимка», решает пользователь. `put` и `remove` записывают в снимок, что теперь лежит на сервере (откат хука).
- Сравнение — по содержимому, CRLF и LF в тексте не различаются. Неизменённое на сервере (размер и время как в снимке) не скачивается.
- Подключение — `connect.mjs`: ключ сервера запоминается при первом входе, сменился — стоп до входа; 2 неудачных входа подряд — стоп на 30 минут (Fail2Ban),
  2 таймаута, обрыва или отказа порта подряд — стоп на 15 минут: так выглядит блокировка IP, повторы её продлевают (решение 074);
  ошибки — с диагнозом. Проверка и итог — `connect-check.mjs [--stage] [--reset-auth] [--forget-host]` (`project-init` → `access.md`).
- Темп: одно соединение, запросов сразу — до 4 по SFTP, по одному по FTP. Команды скрипта — по одной, не запускать параллельно: каждая входит на сервер заново.
- **Исходники сборки** — `project.json` → `sources`: файлы и папки своей темы или плагина, которые нужны только для сборки
  (`"wp-content/themes/<slug>/src"`, `"wp-content/themes/<slug>/package.json"`, `package-lock.json`), без масок; после правки — `gen-whitelist.mjs`.
  `upload`, `deploy`, `sync-up` их не заливают, `compare` и `session-check` показывают одной строкой с числом. Исходник уже лежит на сервере — сверяется как обычный файл;
  лишний убрать — `remove`, после «да». До записи проверить Grep, что тема не подключает файлы из этой папки (`enqueue`, `register_block_type`, `include`).
- `httpAuth: { "user": "…", "password": "…" }` в `sftp.json` / `sftp-stage.json` — логин и пароль защиты каталога (stage за паролем): с ним проверка сайта в `deploy`, `recon` видит сайт, а не HTTP 401. Пароль — только в json.
- `protocol: "local"` в конфиге — «сервер» в папке `remotePath` на этой машине: только для проверки логики скриптов.
- Откат git правит только диск. Заливка — по режиму из `ACCESS.md` (хук или команда/«да» при `manual`).
