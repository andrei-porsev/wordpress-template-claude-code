---
paths:
  - "**/block.json"
  - "**/render.php"
  - "**/src/**/*.js"
  - "**/src/**/*.jsx"
  - "**/src/**/*.ts"
  - "**/src/**/*.tsx"
  - "**/src/**/*.scss"
---

# Gutenberg blocks (native)

- Источник правды — `block.json`; регистрация через `register_block_type( __DIR__ . '/build/<block>' )`, не ручной список аргументов.
- `name` — `{stem}/<slug>` (префикс из `CLAUDE.md` → Префикс проекта). Один блок — одна папка в `src/`.
- Свой блок — только когда core-блок с классами и CSS не даёт вид (`markup-layout` → «Свой элемент — последним», решение 067).
  `"category": "{stem}"` в `block.json`; категория одна на сайт, регистрируется один раз в теме или плагине:

```php
add_filter(
	'block_categories_all',
	static function ( array $categories ): array {
		return array_merge(
			array( array( 'slug' => 'cltm', 'title' => wp_get_theme()->get( 'Name' ) ) ),
			$categories
		);
	}
);
```
- Динамический вывод — `render.php` (`"render": "file:./render.php"`), не `save()` с разметкой. В `render.php` доступны `$attributes`, `$content`, `$block`.
- Статический `save()` — только если разметка реально не зависит от данных сайта. Меняешь разметку у статического блока → обязателен `deprecated`, иначе «block validation failed» у клиента.
- Оформление — через `supports` (`color`, `typography`, `align`), а не свои атрибуты-дубли. `alignfull` и `__inner` не подменять своими `--full` / `{stem}-container` — стили колонки вешать на них (rule `markup-layout`). Fluid `padding-block` и ширина контейнера — свои атрибуты (не `supports.spacing`). На обёртке в `render.php` — `get_block_wrapper_attributes()`.
- Атрибуты: явный `type` и `default`; `source` только для статических блоков. Не хранить в атрибутах то, что берётся из БД при рендере.
- Интерактивность фронта — Interactivity API через `viewScriptModule`, не свой jQuery-обвес. Skill: `wp-interactivity-api`.
  Синтаксис WP 7.2+ (старый не даёт ошибки — директива молча не работает): уникальный ID директивы — три дефиса (`data-wp-init---setup`, `data-wp-on--click---track`), не два;
  `data-wp-ignore` нет; отрицание — только у `state` (`!state.isEmpty` через геттер), не у функций (`!actions.x` — всегда `undefined`).
  Текст — `data-wp-text`; `data-wp-html` не очищает HTML — только своя разметка, уже экранированная в PHP, через `wp_interactivity_as_dangerous_html()`.
- Стили: `editorStyle` / `style` в `block.json`; SCSS — партиалы блока в его папке, правила BEM из `scss-bem`. Каркас секции — rule `markup-layout`.
- **Вид в редакторе — как на сайте** (решение 070, `layout-check` → «Вид в редакторе»): `apiVersion: 3`; стили сайта — в `style` (грузится и там и там), `editorStyle` — только отличия редактора.
  `edit` даёт ту же разметку и классы, что `render.php` / `save`: `useBlockProps`, `useInnerBlocksProps` на `__inner`, CSS-переменные обёртки — те же.
  Вывод из БД — `ServerSideRender`, не серая заглушка; пустой блок — заглушка с подсказкой. Слайдер, вкладки, аккордеон — в `edit` развёрнуты.

## Размеры и отступы в блоках и настройках

- Кегль и `padding-block` из редактора — **пара** мин/макс по правилу `scss-bem` → «Fluid» (кегль — пара при любой разнице; `padding-block` — при разнице больше 3 px). Иначе одно поле или дефолт темы, без `fluid-*`.
- Атрибуты пары: `fontSizeMin` / `fontSizeMax`, `padMin` / `padMax`, `type: "number"`, с `default`. В инспекторе — два `NumberControl` в одной `PanelBody`.
- Значения с полей редактора — в px (`fluid-var` / `fluid-fs-var`); остальной код темы — rem (`scss-bem` → «Единицы»).
- Ширина колонки — два отдельных свойства, не fluid: `%` (`containerWidth`) и `max-width` px (`containerMaxWidth`). Дефолты — `$cltm-container-width` / `$cltm-container-max-width`.
- В `render.php` значения печатаются CSS-переменными на обёртке секции; интерполяцию пары делает `fluid-var` / `fluid-fs-var`:

```php
$style = sprintf(
	'--%1$s-fs-min:%2$dpx;--%1$s-fs-max:%3$dpx;--%1$s-pad-min:%4$dpx;--%1$s-pad-max:%5$dpx;--%1$s-container-width:%6$s;--%1$s-container-max-width:%7$dpx;',
	'cltm',
	absint( $attributes['fontSizeMin'] ),
	absint( $attributes['fontSizeMax'] ),
	absint( $attributes['padMin'] ),
	absint( $attributes['padMax'] ),
	sanitize_text_field( $attributes['containerWidth'] ),
	absint( $attributes['containerMaxWidth'] )
);
$wrapper = get_block_wrapper_attributes( array( 'style' => $style ) );
```

```scss
.cltm-hero {
	@include fluid-var('padding-block', '--cltm-pad-min', '--cltm-pad-max', 40, 80);

	&__title {
		@include fluid-fs-var('--cltm-fs-min', '--cltm-fs-max', 28, 64);
	}
}
```

- Настройки темы/плагина в админке: пару мин/макс — по тому же правилу.
- Значения из редактора всегда через `absint()` / `floatval()` перед выводом в `style`.
- Сборка `@wordpress/scripts`: правится **только** `src/`, `build/` — артефакт. Не редактировать файлы в `build/` руками.
- На сервер (SFTP) уезжает `build/`, `block.json`-артефакты и PHP; `src/`, `node_modules/`, конфиги сборки — нет.
- Escape и i18n в `render.php` — как в `CLAUDE.md`; для JS — `@wordpress/i18n` с text-domain проекта.
- Skills: `wp-block-development`, при теме — `wp-block-themes` / `wp-patterns`.
