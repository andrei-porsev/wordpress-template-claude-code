---
paths:
  - "**/*.scss"
  - "**/theme.json"
  - "**/templates/**/*.html"
  - "**/parts/**/*.html"
  - "**/patterns/**"
  - "**/template-parts/**/*.php"
  - "**/blocks/**"
  - "wp-content/**/*.css"
  - "markup/**"
---

# Картинки: вывод, ленивая загрузка, обрезка (решение 071)

Касается картинок, которые ставит агент: из макета, в шаблонах, паттернах, блоках и `markup/`. Фото, загруженные клиентом, и файлы, уже стоящие на сайте, — не обрезать и не заменять без «да».

## Чем выводить фон

Вариант выбирает агент — по тому, что **приходит на фронт**, а не по названию настройки в админке. Цель — лучшая оптимизация: свой размер файла под экран, ленивая загрузка, приоритет первого экрана; при равной — удобнее в редакторе.

1. **Штатная настройка, которая на фронте даёт `img`** — первый выбор: Cover в Gutenberg; в части билдеров фон секции в админке — «background», а в разметке страницы — `img`.
2. **Отдельный `img`** со стилями — штатный фон выводится через CSS, а картинку можно поставить элементом или виджетом, не ломая правку в админке.
3. **Штатный фон через CSS** (в том числе отдельный блок-слой билдера с `background-image`, который можно двигать как параллакс) — плитка, лёгкая текстура, фиксированный фон. Фото — только при условии:
   - **ниже первого экрана** — фон действительно грузится лениво. `loading="lazy"` на CSS-фон не действует, нужен скрипт: настройка билдера или плагина кеша. Проверка — сеть (`browser_network_requests`): до прокрутки файла в запросах нет, после — есть. Не грузится лениво — вариант не подходит, п. 2;
   - **первый экран** — ленивая загрузка не нужна, но нужен свой файл для телефона, а для LCP — `<link rel="preload" as="image" fetchpriority="high">` с `media`. Не получается — п. 2.
4. **`url()` в SCSS / CSS** — крайне не рекомендуется для фото: в админке не заменить, один файл на все экраны. Не запрещено: остальное не подошло — причина одной строкой в плане и в комментарии.

**Билдер — проверить, не предполагать:** поставить фон штатной настройкой на черновике и посмотреть сниппетом ниже, куда он попал: `images` — оставить штатный фон, вторую картинку не добавлять; `backgrounds` — п. 2 или 3.
Смотреть и `srcset`, `loading`: `img` без них оптимизации не даёт. Итог — строкой в `project-base/DECISIONS.md`, чтобы не проверять на каждой секции; после крупного обновления билдера — перепроверить.

| Что на фоне | Чем | Почему |
|-------------|-----|--------|
| Фото секции, героя, карточки | **`img`** (по умолчанию): FSE — Cover; classic и ACF — `wp_get_attachment_image()` + `object-fit: cover`; билдер — штатный фон, если на фронте он `img`, иначе виджет картинки; `markup/` — `img` / `picture` | `srcset`, ленивая загрузка, замена в редакторе |
| Плитка, мелкая текстура, фиксированный фон | Фон блока (Group → «Фоновое изображение»), в билдере — фон секции | Меняется в редакторе; но файл один на все экраны и грузится сразу — держать лёгким |
| Градиент, узор, SVG-декор, который не заменяют | CSS, `::before` / `::after` | Редактировать нечего |

- **Cover:** картинка из медиатеки, в разметке есть `id` и класс `wp-image-<ID>` — без них WordPress не добавит `srcset`, размеры и `loading`.
  Файл темы в паттерне — тоже без `srcset`: фото загрузить в медиатеку (`ssh-exec.mjs media`, `project-ops` → `ssh.md`), в теме — только декор.
  «Фиксированный фон» и «Повтор» у Cover выводят обычный CSS-фон: для параллакса их не включать, двигать сам `img` (правило `motion`).
- **Слой фона:** родитель — `position: relative; overflow: clip`, `img` — `position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover`; затемнение — `::before` / `::after` родителя или слой Cover.
  Декоративному фону — `alt=""`.
- **Высокая секция на телефоне.** При `cover` картинка рисуется шире экрана: блок 375 × 800 и кадр 16:9 — около 1420 px, а `sizes="100vw"` выберет файл под 375 и он замылится.
  Решение — вертикальный кадр через `picture` (`media="(max-width: …)"`) или `sizes` по высоте (`calc(<высота блока> * <ширина кадра / высота кадра>)`).
  Classic и ACF — в шаблоне (второй кадр — своим полем); Cover — фильтром `render_block_core/cover` в своей теме.

## Ленивая загрузка — по умолчанию

Всё, что ниже первого экрана, грузится лениво; новое без этого — не «готово».

- **`img` ниже первого экрана** — `loading="lazy"` и `decoding="async"`, всегда с `width` и `height` (иначе вёрстка прыгает). WordPress ставит `lazy` сам, но первые картинки страницы пропускает — проверять сниппетом, в своём шаблоне задавать явно.
- **Первый экран** — без `lazy`; главная картинка (LCP) — одна на страницу — с `fetchpriority="high"`: `wp_get_attachment_image( $id, 'full', false, [ 'loading' => 'eager', 'fetchpriority' => 'high' ] )`.
  Первый экран проверять на 375 и 1440: в него попадают разные картинки; видна хотя бы на одной ширине — без `lazy`.
- **`iframe`** (карта, видео) — `loading="lazy"`; YouTube и Vimeo — обложка, плеер по клику. **`video`** — `preload="none"` и `poster`; фоновое ниже экрана — запуск по `IntersectionObserver`.
- **CSS-фон браузер лениво не грузит.** Остался тяжёлый фон ниже экрана — перевести в `img`; нельзя — включать `background-image` классом по `IntersectionObserver`, без JS фон виден (`<noscript>` или класс `{stem}-js`).
- **Один механизм:** ленивая загрузка плагина кеша или билдера вместе со своей — двойная; первый экран внести в её исключения.
- Слайдер: первый слайд — как первый экран, остальные — `lazy`.

## Обрезка под вёрстку

В макете картинка часто больше своей маски. В сайт идёт только то, что видно, плюс запас на движение — для каждой растровой картинки из макета, до «готово».

1. **Исходник** — целиком, в наибольшем размере; хранить в `project-base/design/images/` (обрезают всегда из него, не из уже обрезанного). Тяжёлые — облачная папка, ссылка в `ACCESS.md` → «Дизайн».
   Figma отдаёт заливку без маски — положение взять из макета; видимый кусок, а не скриншот секции с текстом поверх.
2. **Замер** — сверстать секцию с исходником, довести положение до макета, затем сниппет ниже на 375, 768, 1024, 1440, 1920, 2560 и на всех ширинах кадров макета. Анимации — в покое, сдвиг и масштаб параллакса 0.
3. **План** — строки `view` одной картинки со всех ширин:
   `node .claude/skills/project-ops/scripts/image-crop.mjs plan <исходник> --view "<строка>" --view "<строка>" --shift 30,30 --zoom 1.08`.
   `--shift` — сдвиг параллакса в каждую сторону, px; `--zoom` — наибольший масштаб в анимации. Блок картинки тогда больше секции на этот же сдвиг: `inset: -30px; width: calc(100% + 60px); height: calc(100% + 60px)`.
4. **Решение по выводу скрипта:** «выгоднее два кадра» — два вызова `cut` со своими видами и `picture`; «исходника не хватает» — сказать пользователю, не растягивать;
   «кадр изменится» на ширине макета — недопустимо (сузить набор видов или сделать два кадра), на остальных ширинах — посмотреть глазами.
5. **Файл** — `image-crop.mjs cut … --out <папка/имя>`: WebP 82 по умолчанию; `--format avif`, если сервер его понимает. В медиатеку — один файл, размеры сделает WordPress; `markup/` и файлы темы — `--widths 640,960,1440,1920` и свой `srcset`.
6. **Вставить** с `object-position` из вывода (отличается по ширинам — по брейкпоинтам) и повторить сниппет; затем доводка до макета и снимки «было → стало» (`layout-check`). С движением — проверить крайние положения: края картинки не видны.

Не обрезать: картинка открывается целиком (галерея, лайтбокс), товары Woo, логотипы, фото записей — у них размеры WordPress. Обрезка не экономит и 10% площади — только сжать и уменьшить до нужной ширины.
Клиент сможет заменить картинку: рекомендуемый размер и пропорции кадра — в паспорт дизайна (`system.md` → «Картинки»).

## SVG или растр

Картинка в макете — SVG (иконка, логотип, иллюстрация, узор): сначала очистить и сжать, затем сравнить вес с растром и взять меньшее.

`node .claude/skills/project-ops/scripts/svg.mjs <исходник.svg> --width <наибольшая ширина на странице, px> --out <файл.svg>` — убирает мусор редактора и скрипты, сверяет вид до и после,
сравнивает SVG после gzip с уже сжатыми PNG (палитра), JPEG и WebP (качество 82) той же картинки в двойной плотности и печатает «Брать: …».

- **SVG меньше или равен** — берём SVG. **Тяжелее** — растр в формате из вывода: вырезать и сжать из PNG-экспорта (`image-crop.mjs`).
- **Нужна анимация** (частей иконки, контура) **или смена цвета из CSS** (`currentColor`, наведение) — SVG при любом весе, с `--animate`: id, классы и группы остаются. Вставлять inline, иначе CSS и JS до частей не достанут.
  Двигается картинка целиком (сдвиг, масштаб, прозрачность) — это умеет и растр, выбор по весу.
- **Предупреждения скрипта:** растр внутри SVG — это фото в обёртке: достать фото и вести как фото; живой текст — перевести в кривые; «очистка изменила вид» и «не разобран» — исходник пересохранить, не ставить как есть.
- **Куда:** файлом в тему и `img` с `width` / `height`, ниже первого экрана — `lazy`; повторяющаяся иконка — inline или спрайт. В медиатеку WordPress SVG по умолчанию не пускает:
  плагин с очисткой загрузок — только с согласия пользователя; клиент должен менять картинку сам, а плагина нет — растр. SVG из чужих рук без `svg.mjs` на сайт не ставить: внутри бывают скрипты.

## Сниппет: видимая часть и загрузка

`browser_evaluate` на загруженной странице, прокрутка — вверху. `view` — строка для `image-crop.mjs`, `note` — что исправить:

```js
async () => {
	const n = ( v, d = 4 ) => Number( v.toFixed( d ) );
	const real = async ( src ) => {
		const i = new Image();
		i.src = src;
		await i.decode().catch( () => {} );
		return [ i.naturalWidth, i.naturalHeight ];
	};
	// Видимая часть картинки: блок, обрезка предками с overflow и краями окна.
	const measure = ( el, W, H, size, position ) => {
		const box = el.getBoundingClientRect();
		const k = { cover: Math.max, contain: Math.min }[ size ];
		if ( ! k && size !== 'fill' ) {
			return null;
		}
		const s = k && k( box.width / W, box.height / H );
		const w = k ? W * s : box.width;
		const h = k ? H * s : box.height;
		const at = ( p, free ) => ( p?.endsWith( '%' ) ? ( free * parseFloat( p ) ) / 100 : p?.endsWith( 'px' ) ? parseFloat( p ) : free / 2 );
		const [ px, py ] = position.split( ' ' );
		const x = box.left + at( px, box.width - w );
		const y = box.top + at( py, box.height - h );
		let [ l, t, r, b ] = [ Math.max( x, box.left, 0 ), Math.max( y, box.top ), Math.min( x + w, box.right, document.documentElement.clientWidth ), Math.min( y + h, box.bottom ) ];
		for ( let p = el.parentElement; p && p !== document.body; p = p.parentElement ) {
			if ( getComputedStyle( p ).overflowX !== 'visible' ) {
				const c = p.getBoundingClientRect();
				[ l, t, r, b ] = [ Math.max( l, c.left ), Math.max( t, c.top ), Math.min( r, c.right ), Math.min( b, c.bottom ) ];
			}
		}
		if ( r <= l || b <= t ) {
			return null;
		}
		const part = [ ( l - x ) / w, ( t - y ) / h, ( r - l ) / w, ( b - t ) / h ].map( ( v ) => n( v ) );
		return { view: `${ innerWidth }=${ part.join( ',' ) },${ n( r - l, 1 ) }`, seen: Math.round( part[ 2 ] * part[ 3 ] * 100 ), shown: w, first: t + scrollY < innerHeight };
	};
	const raster = ( src ) => src && ! /\.svg(\?|#|$)|^data:image\/svg/i.test( src );
	const describe = ( m, W, notes ) => {
		if ( m.seen < 60 ) {
			notes.push( `видно ${ m.seen }% — обрезать` );
		}
		const ratio = W / ( m.shown * devicePixelRatio );
		if ( ratio > 1.5 ) {
			notes.push( `файл ${ W } px шире нужного в ${ n( ratio, 1 ) } раза` );
		} else if ( ratio < 0.95 ) {
			notes.push( `файл ${ W } px, нужно ${ Math.round( m.shown * devicePixelRatio ) } — мылится` );
		}
		return notes.join( '; ' );
	};
	const name = ( src ) => ( src.startsWith( 'data:' ) ? 'data:' : src.split( '/' ).pop() );
	const images = [];
	for ( const el of document.images ) {
		const src = el.currentSrc || el.src;
		if ( ! raster( src ) || ! el.getClientRects().length ) {
			continue;
		}
		const [ W, H ] = await real( src );
		const s = getComputedStyle( el );
		const m = W && measure( el, W, H, s.objectFit, s.objectPosition );
		if ( ! m ) {
			images.push( { src: name( src ), note: W ? 'не видна или object-fit не cover / contain / fill — посмотреть вручную' : 'не загрузилась' } );
			continue;
		}
		const notes = [];
		if ( m.first && el.loading === 'lazy' ) {
			notes.push( 'первый экран — убрать lazy' );
		}
		if ( ! m.first && el.loading !== 'lazy' ) {
			notes.push( 'ниже первого экрана — нужен lazy' );
		}
		if ( ! el.getAttribute( 'width' ) || ! el.getAttribute( 'height' ) ) {
			notes.push( 'нет width / height' );
		}
		images.push( { src: name( src ), view: m.view, note: describe( m, W, notes ) } );
	}
	const backgrounds = [];
	for ( const el of document.querySelectorAll( 'body, body *' ) ) {
		for ( const pseudo of [ null, '::before', '::after' ] ) {
			const s = getComputedStyle( el, pseudo );
			const src = s.backgroundImage.match( /url\("(.*?)"\)/ )?.[ 1 ];
			if ( ! raster( src ) || ! el.getClientRects().length || ( pseudo && s.content === 'none' ) ) {
				continue;
			}
			const [ W, H ] = await real( src );
			const m = ! pseudo && W && measure( el, W, H, s.backgroundSize, s.backgroundPosition );
			backgrounds.push( { el: `${ el.tagName.toLowerCase() }.${ el.className }${ pseudo || '' }`, src: name( src ), view: m ? m.view : null, note: describe( m || { seen: 100, shown: W / devicePixelRatio }, W, [ 'CSS-фон — фото лучше через img' ] ) } );
		}
	}
	const frames = [ ...document.querySelectorAll( 'iframe' ) ].filter( ( f ) => f.loading !== 'lazy' && f.getBoundingClientRect().top + scrollY >= innerHeight ).map( ( f ) => f.src );
	return { images, backgrounds, frames };
}
```

`backgrounds` — не пусто: каждое проверить по «Чем выводить фон» (плитка, текстура и выбор с записанной причиной — допустимы). `frames` — `iframe` ниже экрана без `lazy`.
Число «видно» и лишний размер смотреть на самой требовательной ширине: файл, лишний на 375, может быть нужен на 1440.
