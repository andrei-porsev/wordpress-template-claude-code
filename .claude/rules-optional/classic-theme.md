---
paths:
  - "**/themes/**/functions.php"
  - "**/themes/**/header.php"
  - "**/themes/**/footer.php"
  - "**/themes/**/index.php"
  - "**/themes/**/single.php"
  - "**/themes/**/page.php"
  - "**/themes/**/front-page.php"
  - "**/themes/**/*.php"
---

# Classic / child theme

- Правки только в child (или своей теме), не в parent и не в ядре. Для кастомизации чужого сайта плагин не создавай по умолчанию — см. `CLAUDE.md` → Тема или плагин.
- Шаблоны по hierarchy; разметка — `template-parts/`; page templates при необходимости. Каркас секции → контейнер — rule `markup-layout`.
- Ассеты: `wp_enqueue_style` / `wp_enqueue_script`; версия — `filemtime` или константа темы; скрипты с `defer`.
- Свой код на jQuery — без предупреждений `JQMIGRATE:` в консоли (устаревшее, что уберёт jQuery 4, ожидается в WP 7.3); нашлось в правке — исправить в той же правке.
- Страницы собираются блоками (Astra, Kadence, GeneratePress, своя тема) — вид в редакторе как на сайте (решение 070, `layout-check` → «Вид в редакторе»):
  `add_theme_support( 'editor-styles' )` и `add_editor_style()` с тем же собранным CSS и шрифтами; `align-wide`, `editor-color-palette`, `editor-font-sizes` — из токенов проекта, если их не отдаёт родительская тема.
  Стили блоков — `enqueue_block_assets` / `wp_enqueue_block_style()`, не только `wp_enqueue_scripts`. Настройки Customizer родительская тема обычно отдаёт в редактор сама — сначала посмотреть, не дублировать.
  Ширина холста — та же, что у шаблона страницы. `theme.json` ради этого не заводить (пункт ниже).
- Не вводи `theme.json` / FSE-templates как «улучшение», пока пользователь не попросил миграцию.
- Если в теме есть `theme.json` + `templates/` — это FSE, следуй rule `fse-theme`, не этому.
- SCSS: partials → один entry; см. rule `scss-bem`.
- При задачах classic theme читай skill `classic-theme`.
