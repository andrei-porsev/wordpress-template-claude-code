# SSH

Агент не открывает интерактивную сессию `ssh user@host` — на пароле терминал зависнет.
Только скрипт ниже. Человек может зайти как угодно.

Конфиг: `.vscode/ssh.json`. Пустые `host` / `username` / `password` / ключ — берутся из `.vscode/sftp.json` (часто это один и тот же аккаунт). `cwd` пустой → `remotePath` из SFTP.

Память «что уже есть» — `ACCESS.md`. Скрипт пароль в stdout не пишет.

## Скрипт

Из корня. Зависимости те же, что у SFTP (`node .claude/skills/project-ops/scripts/install-deps.mjs`).

```bash
node .claude/skills/project-ops/scripts/ssh-exec.mjs test
node .claude/skills/project-ops/scripts/ssh-exec.mjs -- wp cache flush
node .claude/skills/project-ops/scripts/ssh-exec.mjs -- wp plugin list
```

Всё после `--` — команда **на сервере**, в `cwd`. Локальный `wp` так не вызывать.
Одна строка в кавычках после `--` — команда оболочки как есть (конвейер). Несколько аргументов — каждый уходит в своих кавычках:
`-- wp post update 5 - --post_title="Пам'ять …"` работает с пробелами и апострофами; оборачивать всё в `'…'` не нужно.
`ssh-exec` — **отдельным вызовом Bash**: без `;` / `&&` / `|` с локальными командами. Охранник считает серверным всё после `--` до конца строки —
локальный `rm` рядом заблокирует, локальный `tail` уйдёт на подтверждение. Объём вывода WP-CLI — его флагами (`--fields`, `--posts_per_page`, `--number`):
`wp … | head` — подтверждение; без запроса только конвейер из команд чтения (`-- "tail -n 200 wp-content/debug.log | grep Fatal"`).

Изменения — штатными командами WP-CLI (`wp post create`, `wp post meta update`, `wp option update`): их читает человек в окне подтверждения.
`wp eval` / `eval-file` — только когда штатной команды нет (копия записи с метаполями, сложная выборка); пояснение в чате и `description` — правило `ops` → «Окно подтверждения».
**Чтение — без окна подтверждения:** сначала штатные команды (`wp option get`, `wp theme mod get`, `wp post meta get`, `wp db query "SELECT …"`).
Нужен `wp eval` — код в одинарных кавычках и только функции из `PHP_READ_FUNCS` охранника (`get_option`, `get_theme_mods`, `get_posts`, `get_post_meta`, `json_encode`…):
такой вызов хук пропускает сам. Метод (`$x->y()`), класс, `$wpdb`, функция с callback или не из списка — подтверждение.
Чтение и запись в одном `wp eval` не смешивать. `ssh-exec` — один в строке Bash (перед ним допустим только `cd … &&`), иначе хук не разрешит сам и чтение.

Каждый вызов `ssh-exec` — новый вход на сервер, десятки входов подряд хостинг принимает за атаку (решение 074): несколько чтений — одной строкой в кавычках
(`-- "wp option get siteurl; wp option get home"`), вызовы не запускать параллельно. «Стоп: … нет связи» — не повторять: проверить блокировку IP в панели хостинга.

`wpCli` в `ssh.json` — только имя бинаря для проверки в `test` (по умолчанию `wp`). Команды после `--` его не используют, и PATH к php им не обойти:
php не в PATH (Plesk) — `~/.bashrc` на сервере (человек, `connect-check` подскажет строку).

| Команда | Когда |
|---------|--------|
| `test` | После записи доступов: проверка входа, `pwd`, есть ли WP-CLI. |
| `media <файл> --name=… --title=… --alt=…` | Картинка в медиатеку со своим именем файла (латиницей, `--name=moleben-lavra-2026-10-12`): через `../claude-tmp/` вне сайта, после импорта удаляется; непрозрачный PNG (фото) сам переводится в JPEG 85, ≤ 2560 px (`sharp`); печатает `MEDIA <ID> <имя>`. Главное фото черновика — `--meta_input='{"_thumbnail_id":"<ID>"}'` в `wp post create`. |
| `dump [метка]` | Дамп БД вручную (базовый при инициализации, перед обновлениями): `../claude-backup/<время>[-метка].sql`, права 600. Папку создаёт сам. |
| `-- <cmd>` | WP-CLI и разовые шелл-команды с INDEX → «Команды». |
| `--stdin <файл> -- <cmd>` | Длинный текст во ввод команды: `--stdin draft.html -- wp post update 123 -` (или `wp post create - --post_title=…`). Не base64 в командной строке — Windows режет длинные строки. Файл — локальный (scratchpad), на сервер не пишется; доступы и секреты скрипт не отправит. |

**Разметка блоков в содержимом записи.** В атрибутах `<!-- wp:… -->` WordPress экранирует дефис, кавычку и `<` как обратная косая черта + `u002d` / `u0022` / `u003c`
(ниже — «escape»); два дефиса в классе (`prv-posts--feature`) хранятся только так. Escape должен дойти до базы с косой чертой, иначе блок ломается:
- Писать через `--stdin <файл> -- wp post update <ID> -` (`wp post create -`): WP-CLI сам слеширует, escape сохраняется (проверено на stage).
- `wp eval` / `eval-file` с `wp_insert_post()` / `wp_update_post()` — только `wp_slash( array( … ) )`: они снимают слеши (`wp_unslash`), без `wp_slash()` escape теряет косую черту.
- Файл с escape не писать через Write / Edit — инструмент раскрывает escape в сам символ (в комментарии блока выйдет `--`, JSON с `"` сломается).
  Файл — node-скриптом в scratchpad (`String.fromCharCode( 92 ) + 'u002d'`) или выгрузкой `wp post get <ID> --field=post_content` и правкой node-скриптом.
- Проверка после записи: `wp post get <ID> --field=post_content --format=json` — у escape две косые черты (JSON), дефисов подряд внутри `<!-- wp:… -->` нет.

В `ACCESS.md` SSH = `нет` — скрипт не запускать и не просить логин повторно.

## Файлы на сервере

Режим — `ACCESS.md` → «Заливка». `guarded-auto` / `stage-auto`: правки заливает хук `post-edit`, агент `upload` не вызывает.
`manual`: SSH/SFTP есть — `upload` (см. [sftp.md](sftp.md)) только когда пользователь сказал залить / выложить / обновить
или ответил «да» на один вопрос со списком путей. Пока нет «да» — скрипт не вызывать.

Нет SSH/SFTP (host пустой) — не заливать. Хук в этом случае молчит, режим фактически `manual`.

При **«старт проекта»** поля SSH/WP-CLI собирает `project-init` → `access.md` (помощник SSH, диагностика — там же). Ниже — если доступ дали позже в чате.

## Что записать, когда дали доступ

В том же ходе, не спрашивая ещё раз:

1. `ACCESS.md` → раздел SSH / WP-CLI (есть/host/user/порт/auth/cwd/WP-CLI). Пароль: «в ssh.json», не дублировать текст пароля.
2. `.vscode/ssh.json` — `host`, `port`, `username`, `password` или `privateKeyPath`, `cwd`, `wpCli`.
3. Если сказали «те же, что SFTP» — в ACCESS.md так и написать; ssh.json можно оставить с пустым host (наследование).
4. `test`. Успех — дописать в ACCESS.md WP-CLI да/нет по выводу. В чат: «SSH ок», без пароля.

## Инварианты

- Не цитировать пароль и ключ.
- Не выдумывать `wp` на сервере, пока `test` не показал бинарь (или ACCESS.md уже «WP-CLI: да»).
- Охранник `.claude/hooks/guard-wpcli.mjs` проверяет каждую команду после `--`: `db drop|reset|clean`, `site empty|delete`, DROP/TRUNCATE, `sudo`, `rm -r` — блок; `search-replace` без `--dry-run`, `db import`, update/delete/activate, `eval`, составные команды — подтверждение пользователя; чтение (`list`, `get`, `status`…, `post meta list`, SELECT в `db query`), `--dry-run` и сброс кеша — без запроса; `db export` и чтение хешей паролей (`user_pass`, `session_tokens`) — по `permissions`. Реагирует только на вызов `node …ssh-exec.mjs -- …` в начале команды или после `&&` / `;`.
- Перед первым подтверждением изменяющей команды WP-CLI за сессию охранник сам делает дамп через `ssh-exec.mjs dump` → `../claude-backup/<время>.sql` (на уровень выше каталога сайта, права 600; при `--stage` — на stage). Старые дампы на сервере чистит человек — одна папка `claude-backup`. Не удался — охранник пишет об этом в запросе на подтверждение.
- **Файлы на сервере не пишем.** Охранник запрещает `>`, `>>`, `tee`, `sed -i`, `cp`, `mv`, `rm`, `mkdir`, `touch`, `chmod`, `wget`, `curl -o`, редакторы, `git`, `npm`, `tar`, `unzip` и чтение секретов (`wp-config`, `.env`, ключи). Код правится локально и заливается хуком. Прямой `ssh` / `scp` / `sftp` / `rsync` закрыт в `permissions.deny`.
- Без запроса разрешено чтение оболочкой (`tail`, `head`, `cat`, `ls`, `wc`, `grep`, `stat`, `du`, `df`, конвейер `|` из них, `php -v` / `-l` / `-m`) и WP-CLI на чтение (любые `list`, `get`, `status`, `search`, `check`…, в том числе вложенные: `post meta list`, `theme mod get`, `menu item list`, `cron event list`) и сброс кеша (`cache flush`, `rewrite flush`, `transient delete`, `elementor flush-css`, команды плагинов кеша из `cache.md`); `db export` — из `permissions.allow`.
- sudo по SSH не использовать.
