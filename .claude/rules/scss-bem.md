---
paths:
  - "**/*.scss"
  - "**/*.sass"
---

# SCSS / BEM

Разметка секций — rule `markup-layout`. Префикс — `CLAUDE.md` (`{stem}-`; в заготовке SCSS `.cltm-…`, заменить на свой).

## Структура

- BEM; `&` для элементов и модификаторов. Один компонент / Gutenberg-блок — один файл.
- **Повторяющийся элемент — один компонент** (решение 056): шапка секции, кнопка, карточка на всех страницах — один блок и один файл (`{stem}-section-head__lead`, не `about__lead` и `services__lead`).
  Вариант — модификатор из паспорта (`--center`, `--wide`). Постраничных переопределений (`.page-about .{stem}-section-head__lead { font-size: … }`) нет.
  Секция задаёт вложенному компоненту только положение (место в сетке, внешний отступ); кегль, межстрочный, ширину, цвет — нет.
- Classic, билдер: новые стили — partials → общий entry `index.scss`. `@use '../abstracts' as *;` в каждом партиале.
- FSE: стили core-блока — свой entry `block-<namespace>--<имя>.scss` рядом с `index.scss` (свой CSS, грузится только с блоком); в `index.scss` — только общее.
  Сначала `theme.json` и вариации — правило `fse-theme`, «CSS — четыре уровня». В каждом entry — `@use 'abstracts' as *;`.
- У темы и у каждого своего плагина — своя копия `abstracts/`. Чужие плагины не стилизовать изнутри.
- Сторонние селекторы: `.{stem}-block .woocommerce-…`. Отступы — табы, ширина 4.

## Секция и контейнер

Секция — на всю ширину, сброс margin/padding. Вертикальные поля — `padding-block` (fluid — по разнице мобильного и десктопа, ниже). Колонка — `__inner` (или `{stem}-container`, если inner нет).
Значения сайта (поля секций, шкала `gap`, кегли ролей) — `project-base/design/system.md` (правило `site-design`).

```scss
.cltm-hero {
	@include section-shell;
	@include fluid('padding-block', 40, 80);

	&__inner {
		gap: to-rem(24);

		@include tabletUp {
			display: grid;
			grid-template-columns: 1fr 1fr;
		}
	}
}
```

- Оболочка — `section-shell` (внутри уже `&__inner` / `&__inner-container` + сброс `.alignfull` ядра).
- Свои 90% / 1200px — на обязательный inner; `alignfull` — `full-parent`. Не дублировать `{stem}-container` и `--full`, если эти классы уже есть.
- Переопределение из админки — CSS-переменные на секции + `fluid-var` / `var(--cltm-container-width, …)`.
- Layout-обёртки — только `flex` или `grid`. Между сиблингами — `gap`, не `margin` на детях.
- **Исключение — контент записи** (поток из редактора внутри обёртки контента, например `.entry-content`): ритм — `margin-block` элементов внутри обёртки
  (FSE — `styles.spacing.blockGap` и стили `core/post-content`). Обёртку контента в `flex` / `grid` не превращать.
- Только нужные свойства. Не дублировать то, что уже даёт миксин или нормализация.

## Специфичность

`!important` не писать. Переопределять более длинным селектором (`.cltm-hero .cltm-hero__inner`, `.cltm-hero.alignfull`). Исключение — чужие инлайны, которые иначе не сбить (как `img` у `full-block-image`).

## Брейкпоинты

**Адаптив — сразу по всем диапазонам** (решение 058): брейкпоинты проекта (`INDEX.md` → «Брейкпоинты темы», иначе `_breakpoints.scss`, таблица — `layout-check` → «Брейкпоинты»).
Новая секция, компонент, страница — mobile-first, раскладка и кегли продуманы на каждом диапазоне в той же правке; «десктоп сейчас, мобильный потом» — нет.
Макет на 2–3 ширины — промежуточные диапазоны вывести самим (колонки, переносы, порядок), спорное — вопрос пользователю. Медиазапрос на каждый диапазон не нужен — нужен корректный вид на каждом.

**Колонки секции** (решение 058):

- **Шапка сверху.** Колонка-шапка (заголовок, описание, кнопка) и колонка контента (карточки, список, картинки) в одну колонку — шапка всегда над контентом.
  В разметке шапка первая; на широких она справа или ниже — только `order` / `grid-template-areas` в медиазапросе (`tabletUp`…), DOM не переставлять.
- **Безопасный зазор.** У родителя колонок всегда `column-gap` не меньше минимума: 16 px на мобильном, 24 px от планшета (шкала `gap` в `system.md` крупнее — она).
  Колонки сжимаются: `grid-template-columns: repeat(N, minmax(0, 1fr))` или `min-width: 0` у детей `flex` / `grid`; длинные строки (почта, телефон, URL, ссылки меню) —
  `overflow-wrap: anywhere`, без `white-space: nowrap`. Тесно — колонок меньше (3 → 2 → 1), а не текст на соседнюю колонку.

```scss
.cltm-about {
	&__inner {
		display: grid;
		gap: fluid('gap', 16, 24);

		@include tabletUp {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			grid-template-areas: 'content head'; // в макете шапка справа, в DOM — первая
		}
	}

	&__head {
		@include tabletUp {
			grid-area: head;
		}
	}

	&__content {
		@include tabletUp {
			grid-area: content;
		}
	}
}
```

Сначала именованный миксин, ближайший к значению из макета (`tabletUp`, `laptopDown`, `tablet`…). Сырые `up($w)` / `down($w)` / `between($min,$max)` — только если ни один диапазон не подходит.

## Fluid — по разнице мобильного и десктопа (решение 040)

- **Кегли** (заголовки, текст, подписи, кнопки; интерфейс и контент) — `fluid-fs($моб, $деск)` при **любой** разнице, даже в 1 px;
  без миксина — только когда кегль один и не меняется с шириной (`font-size: to-rem(16)`).
- **Отступы** (`padding-block`, `gap`, поля компонентов) — `fluid('property', $моб, $деск)`, если значения различаются **больше чем на 3 px**;
  3 px и меньше — одно значение по дизайну, обычное свойство без миксина.
- Диапазон по умолчанию — 320 → 1600 px, как у fluid-типографики WordPress (`$cltm-fluid-min-vw` / `$cltm-fluid-max-vw`; за краями — крайние значения).
  Свой — аргументами `fluid-fs(26, 44, $bp-min: 768px, $bp-max: 1440px)` и строкой в `system.md`. FSE — тот же диапазон в `theme.json` (правило `fse-theme`).
- Роль, у которой есть пресет `theme.json`, — `var(--wp--preset--font-size--<слаг>)`, а не своя пара.
- Пары берутся из `project-base/design/system.md`; новой пары там нет — правило `site-design` (новые значения — с согласия).

```scss
.cltm-hero {
	&__title {
		@include fluid-fs(28, 64);
	}

	&__lead {
		font-size: to-rem(16);
		line-height: 1.5;
	}
}
```

Пара мин/макс в `theme.json` и в полях блока — по тому же правилу (rule `blocks`).

## Единицы (решение 043)

Числа в коде — px из макета; в rem переводят `to-rem()` и `fluid` / `fluid-fs` (база `$cltm-rem-base`: 16).

| Единица | Где |
|---------|-----|
| `rem` — `to-rem(24)`, `fluid*` | кегли, `padding-block` секций, `gap`, поля компонентов |
| `em` | привязанное к своему тексту: поля и иконка в кнопке, `letter-spacing`, отступы элементов контента (`h2 { margin-top: 1.5em; }`) |
| без единиц | `line-height` |
| `px` | рамки, `outline`, тени, радиусы, мелкие фиксированные детали, `max-width` контейнера, брейкпоинты |

- Значения в `px` из полей редактора (`fluid-var`, `render.php`) — как есть, px.
- Тема на px (старый сайт) — не переводить без просьбы: новое в той же системе, что сайт, в паспорте — «отклонение» (`fluid(…, $unit: px)`).

## Медиазапросы — внутри своего селектора

Миксин брейкпоинта — в том же блоке объявлений. Не в конце файла и не «хвостом» родителя с вложенным `&__el`.

```scss
.cltm-card {
	display: grid;
	gap: to-rem(16);

	@include tabletUp {
		grid-template-columns: 1fr 1fr;
	}

	&__title {
		@include fluid-fs(20, 32);

		@include mobileDown {
			text-align: center;
		}
	}
}
```

Неправильно:

```scss
.cltm-card {
	display: grid;

	@include mobileDown {
		&__title { text-align: center; }
	}
}

@include tabletUp {
	.cltm-card { grid-template-columns: 1fr 1fr; }
}
```

Заготовка — `project-base/_starter/README.md`. Неймспейс `@use … as a` — если так записано в INDEX → «Правила проекта».

## Скиллы вёрстки: `semantic-html` и `good-css`

В стеках `fse` и `classic`. `semantic-html` — выбор элемента, родной HTML вместо ARIA, заголовки, формы, реальный контент; дополняет `markup-layout`.
`good-css` — CSS-приёмы вместо обёрток, лесенок брейкпоинтов и скриптов (subgrid, container queries, `gap` у родителя, `:focus-visible`, `hover` под `(hover: hover)`, диалоги и аккордеоны на CSS); справочник — по строке его таблицы.
При конфликте действуют правила шаблона:

- Цвета — пресеты и палитра (решение 047), не `oklch()` литералами; оттенок — `color-mix()` от пресета.
- Размеры, растущие с экраном, — миксины `fluid*` (решение 040), не свой `clamp()`.
- Каркас секции — `alignfull` + `__inner` / контейнер (`markup-layout`), не его «сетка контента с выходами»; брейкпоинты — миксины `_breakpoints.scss`, mobile-first.
- Его приёмы, которые заменяют медиазапрос или обёртку (intrinsic grid, sidebar, container queries, `gap` у родителя, `auto margin`), — предпочтительнее нового брейкпоинта и новой обёртки.
