---
paths:
  - "**/theme.json"
  - "**/templates/**/*.html"
  - "**/parts/**/*.html"
  - "**/patterns/**/*.php"
  - "**/patterns/**/*.html"
---

# FSE / block theme

- Источник правды: `theme.json` (settings/styles), `templates/`, `parts/`, `patterns/`.
- Не предлагай classic `header.php` / `sidebar.php` как основную модель, если тема уже block theme.
- Контентные секции — patterns; повторяемая логика UI — блоки (native или ACF), не раздувать `functions.php`.
- Свой паттерн и блок — после core-блоков с классами и CSS (`markup-layout` → «Свой элемент — последним», решение 067). Паттерн — в категории сайта:
  `register_block_pattern_category( '{stem}', array( 'label' => wp_get_theme()->get( 'Name' ) ) )` на `init` и `Categories: {stem}` в шапке файла `patterns/*.php`.
- **Страницы, шаблоны и паттерны — из блоков, не из `core/html`** и не голой разметкой между блоками: блока не хватает — свой блок. Исключения — там же, `markup-layout`.
- Типографика и отступы в `theme.json` — по `scss-bem` → «Fluid»: кегль меняется с шириной (любая разница) — `fluid: { min, max }`, один кегль — фиксированный `size`; отступы — при разнице больше 3 px, иначе одно значение.
  Диапазон fluid — явно: `settings.typography.fluid: { "minViewportWidth": "320px", "maxViewportWidth": "1600px" }` (WP 6.4+), как у миксина `fluid` проекта (решение 040);
  без этого верхней границей WordPress берёт `layout.wideSize`, и шрифты из `theme.json` и SCSS растут по-разному. Min и max не равны (деление на ноль в WP 6.5).
  **Что куда:** размеры для редактора (контент, размеры автора) — пресеты `fontSizes` с `fluid: { min, max }`; элементы интерфейса — миксин `fluid-fs` в SCSS;
  роль уже есть пресетом — SCSS берёт `var(--wp--preset--font-size--<слаг>)`, пару не повторяет.
  Ссылки на любые пресеты внутри `theme.json` и в разметке блоков — `var:preset|<тип>|<слаг>` (`color`, `font-size`, `font-family`, `spacing`; не `var(--wp--preset--…)`: редактор не свяжет с пресетом); слаги — с дефисом перед цифрой (правило `site-design`).
  Тень текста из паспорта (WP 7.2+) — пресет `settings.typography.textShadowPresets` (`name`, `slug`, `textShadow`), ссылка — `var:preset|text-shadow|<слаг>`;
  пресеты ядра (Light, Strong) и саму настройку не выключать — автор может ими пользоваться.
  Стили контента — в `styles.blocks["core/post-content"]`, не в глобальных `styles.elements` (те же теги в интерфейсе — правило `site-design`). `settings.layout.contentSize` держать равным `$cltm-container-max-width` (1200px). Каркас секций — rule `markup-layout`.
- Кастомную PHP-логику темы держи в `functions.php` / `inc/` на хуках; тяжёлое — в плагине.

## CSS — четыре уровня, по порядку (решение 029)

1. **`theme.json`** — цвета, шрифты, размеры, отступы, ширины и стили core-блоков (`styles.blocks.core/button`…). CSS не писать; WordPress выводит стили только для блоков на странице, редактор совпадает с сайтом.
2. **Вариации стилей блока** — несколько видов одного блока (кнопка «контурная», группа «тёмная секция»): JSON в `styles/blocks/` (WP 6.6+) или `register_block_style()`.
3. **CSS на блок** — только когда настроек не хватает. Свой блок — `style` / `editorStyle` / `viewStyle` в `block.json` (правило `blocks`).
   Core-блок — отдельный файл на блок: `assets/scss/block-<namespace>--<имя>.scss` → `assets/css/block-<namespace>--<имя>.css`, подключение `wp_enqueue_block_style()` с `path`
   (грузится только на страницах с блоком, маленькие — инлайн). Пример — `project-base/_starter/README.md`.
4. **Небольшой общий файл** `index.scss` — только не привязанное к блоку: сбросы, каркас секции, утилиты; на сайт и в редактор (`add_editor_style`).

**Редактор — как на сайте** (решение 070, `layout-check` → «Вид в редакторе»): уровни 1–3 попадают в редактор сами, уровень 4 — через `add_editor_style`; шрифты — `settings.typography.fontFamilies` с `fontFace`.
Сверять и редактор сайта (шаблон целиком с шапкой и подвалом), и редактор страницы.

Паттернам свой CSS не нужен: уникальный CSS у паттерна — сигнал сделать вариацию стиля или свой блок. Глобальные стили — в `theme.json`, не в редакторе сайта (там они уходят в БД, не в git).
- Woo в FSE: предпочитай Cart/Checkout **Blocks** и хуки/CRUD; classic `woocommerce/*.php` overrides — только если blocks недостают или пользователь просит.
- Подключай skills: `wp-block-themes`, `wp-patterns`, при блоках — `wp-block-development`.
