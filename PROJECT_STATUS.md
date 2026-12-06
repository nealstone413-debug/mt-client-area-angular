# Megapolus Tours — Личный кабинет клиента (Project Status & AI Handoff)

**Дата актуализации:** 2026-12-06  
**Статус:** Работающий MVP (фронтенд Angular 21 + Angular Material 21 M3 + Express SSR/API прокси к Bitrix24 CRM через VibeCode). Сборка (`ng build`) и линтинг (`ng lint`) проходят без ошибок.

---

## 1. Цель проекта и бизнес-контекст

Личный кабинет клиента туристического агентства **Megapolus Tours** (интерфейс на русском языке) с акцентом на:
- простой доступ к статусам туров и документам по каждой путёвке;
- онлайн-оплату туров (СБП, банковская карта РФ, Mir Pay) с мгновенным чеком и обновлением остатка;
- встроенный полноэкранный чат с персональным менеджером;
- адаптивную навигацию Material Design 3 для десктопа (боковая панель) и мобильных устройств (нижняя навигационная панель);
- интеграцию с облачной CRM **Bitrix24** через шлюз **VibeCode** (`https://vibecode.bitrix24.tech`).

---

## 2. Технологический стек и строгие правила кодовой базы

| Слой | Технологии и версии |
|---|---|
| Frontend | Angular `^21.0.0` (zoneless, standalone components, signals, `OnPush`, native `@if`/`@for`/`@switch`) |
| UI-библиотека | Angular Material `^21.0.0` (Material Design 3 SCSS theme) + Material Icons |
| Стили | Tailwind CSS v4 (`@tailwindcss/postcss`, `@import "tailwindcss";`) + CSS-токены M3 |
| Backend / SSR | Angular SSR (`@angular/ssr` + Express `^5.1.0`) в едином сервере `src/server.ts` (порт `3000` в dev) |
| Сборка / Линт | `@angular/build:application`, `angular-eslint` (`ng lint`), TypeScript `~5.9.2` (strict mode) |

### Обязательные архитектурные запреты (не нарушать)
- **Zoneless**: не использовать `zone.js` и `provideZoneChangeDetection()`.
- **Без `ngModel` / `FormsModule`**: только Reactive Forms (`FormGroup`, `FormControl`).
- **Без `@angular/animations`**: анимации и переходы только через CSS / Tailwind / `motion`.
- **Без `standalone: true`**: в Angular 21 standalone включён по умолчанию.
- **Без `@HostBinding` / `@HostListener`**: использовать объект `host` в `@Component`.
- **Без RegExp-литералов и стрелочных функций в шаблонах**.
- **Все секреты строго на сервере**: `VIBECODE_API_KEY` никогда не попадает в браузерный бандл и не хардкодится в коде.

---

## 3. Дизайн-система Material Design 3 и UX-требования

### Цветовая палитра (из официального логотипа `/public/assets/aistudio/logo_mt_a8371a2f.png`)
- **Бирюза (Primary seed):** `#33BDB5`
- **Глубокий морской (Secondary seed):** `#164D55`
- **Солнечное золото (Tertiary seed):** `#FBC226`
- Реализованы **светлая**, **тёмная** и **системная** темы (`ThemeStore` + класс `.dark` на `<html>` + Angular Material M3 color-scheme). Есть интерактивная шторка просмотра дизайн-системы (`DesignSystemSheet`).

### Принятые UI/UX-правила (утверждены пользователем)
1. **Минимум outlined-элементов**: используются бесшовные тональные поверхности M3 (`.m3-surface-card`, `.m3-surface-tonal`, `.m3-filled-input`).
2. **Крупные элементы, низкая визуальная плотность**: высота кнопок `48–56px`, полей ввода `56px`, крупные заголовки и читаемая типографика (`Manrope`, `IBM Plex Sans`, `JetBrains Mono` с `tabular-nums`).
3. **Максимальные отступы от краёв экрана и между карточками — `8px`** (`px-2`, `py-2`, `p-2`, `gap-2`, `space-y-2`) на всех экранах; контент занимает всю доступную ширину без широких боковых полей `max-w-[1280px]`.
4. **Индикаторы загрузки (Loaders)**:
   - Глобальный тонкий `<mat-progress-bar mode="indeterminate" />` на нижней кромке Top App Bar при `store.isBusy()`.
   - Структурный shimmer-скелетон (`.m3-skeleton`) + спиннер при первичной загрузке.
   - Переиспользуемый `<app-inline-loader>` (SVG M3 spinner с `stroke="currentColor"` для 100% контрастности на любых кнопках) на кнопках скачивания документов (точечно по `doc.id` с защитой от двойного клика), синхронизации Bitrix24, входа по договору, оплаты и отправки сообщений.
   - Индикатор прогресса в шапке карточки оплаты (`mat-progress-bar`) и анимированный индикатор ожидания ответа менеджера в ленте чата (`.m3-typing-dot`).

---

## 4. Актуальная структура экранов и навигации

Навигация состоит из **4 разделов** (`PortalSection = 'overview' | 'tours' | 'payments' | 'chat'`):
- На десктопе: фиксированная боковая панель M3 (`280px`).
- На мобильных: нижняя панель M3 (`h-16`, `grid-cols-4`).

| Раздел | Компонент | Текущее поведение |
|---|---|---|
| **Обзор** | `src/app/features/overview/overview.ts` | Hero-карточка ближайшего тура с 4-шаговым прогрессом, рейсом и переходом в детали тура; ниже — карточка ожидающей доплаты (или статус «Все туры оплачены») и карточка персонального менеджера. **Список документов здесь НЕ выводится.** |
| **Мои туры** | `src/app/features/tours/tours.ts` | Только компактные обзорные карточки туров (фильтр «Предстоящие / Архив»). **Сортировка слева направо и сверху вниз по убыванию приоритета внимания**: срочные вылеты (≤ 7 дн.) и туры с остатком к оплате → готовые документы → подтверждённые → новые; архив — от свежих к старым. |
| **Детали тура** | `src/app/features/tours/tour-detail.ts` | Открывается кликом по карточке тура или из «Обзора». **Единственное место, где отображаются документы по путёвке** (ваучер, авиабилеты, страховка, памятка, договор, квитанции с пофайловым скачиванием), а также услуги, перелёты, трансфер, страховка и список туристов. |
| **Оплата** | `src/app/features/payments/payments.ts` | Онлайн-оплата (СБП, Карта РФ, Mir Pay) с выбором договора, пресетами суммы, прогресс-баром оплаты и историей транзакций. После оплаты баланс обновляется, формируется квитанция (доступна в деталях тура) и пишется комментарий в таймлайн сделки Bitrix24. |
| **Чат** | `src/app/features/chat/chat.ts` | Полноэкранный чат без сайдбара «Сопровождение». **Без прокрутки всей страницы** (`h-dvh overflow-hidden` на корневом контейнере при активном чате): сверху закреплена шапка менеджера с кнопкой `Позвонить`, снизу — быстрые подсказки, поле ввода и кнопка `Отправить`, прокручивается **только** полотно сообщений (`#scrollContainer`). |

> **Важно:** Отдельная страница «Документы» (`DocumentsView`) удалена по требованию пользователя — документы показываются **только** внутри экрана подробной информации о путёвке (`TourDetailView`).

---

## 5. Интеграция с Bitrix24 CRM (VibeCode) и API-контракты

### Переменные окружения (`.env.example`)
- `VIBECODE_API_KEY` — серверный ключ авторизации VibeCode. Передаётся строго с сервера в заголовке `X-Api-Key`. `PORTAL_SESSION_SECRET` **не требуется** (ключ подписи клиентских Bearer-сессий автоматически выводится на сервере через SHA-256 от `VIBECODE_API_KEY` или эфемерного `crypto.randomBytes(32)`).
- `VIBECODE_API_BASE_URL` — базовый URL шлюза (по умолчанию `https://vibecode.bitrix24.tech`; валидируется строгим allowlist хостов `vibecode.bitrix24.tech`, `vibecode.bitrix24.com`, только `https:`).

### Серверные эндпоинты (`src/server.ts` + `src/server/bitrix-vibecode.ts`)
Все защищённые маршруты требуют `Authorization: Bearer <token>` (токен хранится на клиенте **строго в памяти Angular signal**, никогда в `localStorage`/`sessionStorage`) и фильтруют данные по `req.portalSession.clientId`.

| Метод и путь | Назначение |
|---|---|
| `POST /api/auth/session` | Выдача HMAC-SHA256 Bearer-токена (вход по `contractCode` + `email` или демо-клиент по умолчанию `MPT-2026-4812`). |
| `GET /api/bitrix/status` | Проверка шлюза VibeCode (`GET /v1/me`) и возврат `BitrixConnectionStatus`. |
| `GET /api/bitrix/dashboard` | Синхронизация с Bitrix24 (`crm.deal.list`, `crm.contact.list`) и возврат `DashboardBookingData`. |
| `GET /api/bitrix/user` | Профиль авторизованного клиента (`User`). |
| `GET /api/bitrix/tours` | Список туров клиента (`Tour[]`), валидированные query-фильтры `?stage=` и `?activeOnly=true`. |
| `GET /api/bitrix/tours/:id` | Один тур клиента с проверкой формата ID и владения. |
| `GET /api/bitrix/payments` | Платежи клиента (`Payment[]`), валидированные фильтры `?tourId=` и `?status=`. |
| `POST /api/bitrix/sync` | Принудительная живая синхронизация с Bitrix24 и возврат свежего `DashboardBookingData`. |
| `GET /api/portal/snapshot` | Совместимый снимок портала (`PortalSnapshot`). |
| `POST /api/portal/bitrix/sync` | Совместимый триггер синхронизации (`BitrixConnectionStatus`). |
| `POST /api/portal/payments` | Проведение онлайн-оплаты, обновление этапа тура, генерация квитанции и запись в таймлайн сделки Bitrix24 (`crm.timeline.comment.add`). |
| `GET /api/portal/documents/:id/download` | Потоковая выдача XSS-экранированного печатного HTML-документа с проверкой владения. |
| `POST /api/portal/chat/messages` | Отправка сообщения клиента, логирование в таймлайн Bitrix24 и возврат ответа. |
| `POST /api/portal/chat/read` | Отметка сообщений менеджера как прочитанных. |

### Клиентский сервис и модели
- **Модели**: `src/shared/portal.models.ts` (реэкспорт для Angular в `src/app/core/models/bitrix.models.ts`):
  - `User` (алиас `ClientProfile`), `Tour` (алиас `TourBooking`), `Payment` (алиас `PaymentTransaction`), `DashboardBookingData`, `BitrixConnectionStatus` (алиас `BitrixSyncState`), `TravelDocument`, `ChatMessage`, `ManagerProfile`, `FlightSegment`.
- **Сервис**: `src/app/core/services/bitrix24.service.ts` (`Bitrix24Service`) — все методы работы с Bitrix24 API через серверный прокси с автоматическим `ensureAuthenticated()`.
- **Хранилище состояния**: `src/app/core/portal-store.ts` (`PortalStore`) — signals-хранилище, делегирующее все сетевые вызовы в `Bitrix24Service`.

---

## 6. Карта ключевых файлов проекта

```text
/
├── PROJECT_STATUS.md                   # Этот файл (handoff для следующего AI)
├── .env.example                        # Шаблон переменных окружения (без секретов)
├── angular.json                        # Конфиг Angular 21 SSR (@angular/build)
├── package.json                        # Зависимости и скрипты (dev на порту 3000)
├── public/assets/aistudio/
│   └── logo_mt_a8371a2f.png            # Официальный логотип Megapolus Tours
├── src/
│   ├── index.html                      # HTML shell, Google Fonts (Manrope, IBM Plex Sans, JetBrains Mono)
│   ├── styles.css                      # Tailwind v4, M3 surface/input/loader классы и анимации
│   ├── styles/
│   │   ├── m3-theme.scss               # Angular Material 21 M3 theme (light + .dark)
│   │   └── design-tokens.css           # CSS-токены M3 (цвета, типографика, радиусы, тени, отступы)
│   ├── shared/
│   │   └── portal.models.ts            # Единые TS-модели клиента и сервера
│   ├── server.ts                       # Express 5 SSR + REST API маршруты
│   ├── server/
│   │   └── bitrix-vibecode.ts          # Коннектор к VibeCode (/v1/me, /v1/call), маппинг CRM и начальные данные
│   ├── assets/images/                  # Фото туров и аватар менеджера
│   └── app/
│       ├── app.ts / app.html / app.css # Корневой shell: навигация, Top App Bar, модалка профиля, глобальный loader
│       ├── app.config.ts               # provideRouter, provideHttpClient(withFetch())
│       ├── core/
│       │   ├── models/bitrix.models.ts # Реэкспорт моделей для Angular-модулей
│       │   ├── services/bitrix24.service.ts # Angular-сервис интеграции с Bitrix24 API
│       │   ├── portal-store.ts         # Signals state store + состояние загрузок
│       │   └── theme-store.ts          # Переключение тем (light / dark / system)
│       ├── shared/
│       │   ├── inline-loader.ts        # Переиспользуемый M3 SVG-спиннер (currentColor)
│       │   ├── megapolus-logo.ts       # Компонент логотипа
│       │   ├── design-system-sheet.ts  # Интерактивная шторка дизайн-системы M3
│       │   └── rub-pipe.ts             # Форматирование сумм в рублях
│       └── features/
│           ├── overview/overview.ts    # Главная («Обзор»)
│           ├── tours/tours.ts          # Список туров с приоритетной сортировкой
│           ├── tours/tour-detail.ts    # Детали тура: документы, услуги, перелёты, туристы
│           ├── payments/payments.ts    # Онлайн-оплата и история платежей
│           └── chat/chat.ts            # Полноэкранный чат с закреплёнными шапкой и формой ввода
```

---

## 7. Известные особенности и ограничения текущего MVP

1. **Хранилище на сервере (`store` в `src/server.ts`)**: сейчас используется in-memory состояние, гидратируемое и синхронизируемое с Bitrix24 (`crm.deal.list`, `crm.contact.list`, `crm.timeline.comment.add`). При рестарте процесса локальные демо-платежи/сообщения сбрасываются, а данные из живого Bitrix24 подтягиваются заново.
2. **Сопоставление сделок Bitrix24**: `syncClientBookingsWithBitrix` в `src/server/bitrix-vibecode.ts` уже подключается к живому порталу (проверено: `connected: true, mode: "live", portalLabel: "Bitrix24 · megapolus-tours.bitrix24.ru"`), но пользовательские поля (UF_CRM_*) конкретного портала Bitrix24 (отель, курорт, даты вылета, туристы, прикреплённые файлы) пока не замапплены — при их уточнении у заказчика нужно расширить `BitrixDealRecord` и маппер.
3. **Онлайн-оплата**: платёжный эндпоинт `POST /api/portal/payments` валидирует суммы/владение и логирует оплату в таймлайн сделки Bitrix24, но реальный платёжный шлюз (ЮKassa / Тинькофф / Сбер / СБП QR) ещё не подключён.
4. **Чат с менеджером**: сообщения клиента отправляются в таймлайн сделки Bitrix24; в качестве ответа в MVP используется контекстный автоответчик. Для двустороннего реалтайм-чата нужно подключить Bitrix24 Open Lines / ImConnector + вебхуки или polling/WebSocket.
5. **Документы**: скачиваются как оформленный печатный HTML-файл. Для реальных PDF из Bitrix24 Disk нужно добавить проксирование файлов по `disk.file.get` / `UF_CRM_*` или серверную генерацию PDF.
6. **Сборка в контейнере с лимитом 4 GB RAM**: при одновременной работе `ng serve` и холодной сборке `ng build` может не хватать памяти; при необходимости запускайте `NODE_OPTIONS="--max-old-space-size=1536" npx ng build` или прогревайте `.angular/cache`.

---

## 8. Рекомендованные следующие шаги (Roadmap)

1. **Уточнить схему пользовательских полей Bitrix24 (`UF_CRM_*`)**: запросить `crm.deal.fields` / `crm.contact.fields` через VibeCode и настроить полный маппинг отелей, рейсов, туристов, графиков оплат и файлов документов.
2. **Аутентификация клиентов**: заменить демо-вход по номеру договора на одноразовые коды (Email/SMS OTP) с привязкой к `crm.contact` в Bitrix24.
3. **Реальный эквайринг и СБП**: интегрировать платёжный провайдер + webhook подтверждения оплаты с автоматической сменой стадии сделки в Bitrix24 (`crm.deal.update`).
4. **Двусторонний чат через Bitrix24 Открытые линии**: подключить приём ответов менеджера из Bitrix24 и доставку клиенту (SSE/WebSocket или polling).
5. **Хранение и выдача файлов документов из Bitrix24 Диска**: привязать реальные PDF-ваучеры, маршрутные квитанции и полисы к карточке тура в `TourDetailView`.
6. **Тестирование**: добавить unit-тесты (Vitest) для `Bitrix24Service`, `PortalStore`, приоритетной сортировки туров и Express API.

---

## 9. Команды разработки и проверки

```bash
npm run dev      # Dev-сервер Angular SSR + Express на 0.0.0.0:3000
npm run build    # Продакшн-сборка browser + server в dist/app
npm run lint     # Проверка ESLint + Angular template lint
```
