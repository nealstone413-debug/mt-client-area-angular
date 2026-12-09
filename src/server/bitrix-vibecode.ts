import type {
  BitrixConnectionStatus,
  ChatMessage,
  DashboardBookingData,
  ManagerProfile,
  Payment,
  Tour,
  TourStage,
  TourStageStep,
  TravelDocument,
  User,
} from '../shared/portal.models';

const ALLOWED_VIBECODE_HOSTS = new Set([
  'vibecode.bitrix24.tech',
  'vibecode.bitrix24.com',
]);

function getValidatedBaseUrl(): string {
  const raw =
    process.env['VIBECODE_API_BASE_URL']?.trim() ||
    'https://vibecode.bitrix24.tech';
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol !== 'https:' ||
      !ALLOWED_VIBECODE_HOSTS.has(parsed.hostname)
    ) {
      return 'https://vibecode.bitrix24.tech';
    }
    return parsed.origin;
  } catch {
    return 'https://vibecode.bitrix24.tech';
  }
}

export function getVibeCodeApiKey(): string | null {
  const key = process.env['VIBECODE_API_KEY']?.trim();
  if (!key || key === 'YOUR_VIBECODE_API_KEY') {
    return null;
  }
  return key;
}

export interface VibeCodeMeResult {
  connected: boolean;
  portalLabel: string;
  rawDomain?: string;
}

function buildVibeCodeHeaders(
  apiKey: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    'X-Api-Key': apiKey,
    Accept: 'application/json',
    ...extra,
  };
}

function extractPortalDomain(data: Record<string, unknown>): string {
  const candidates = [
    data['domain'],
    data['portal'],
    data['portal_domain'],
    typeof data['portal_url'] === 'string'
      ? data['portal_url'].replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
      : undefined,
    typeof data['account'] === 'object' && data['account'] !== null
      ? (data['account'] as Record<string, unknown>)['domain']
      : undefined,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return 'megapolus-tours.bitrix24.ru';
}

/**
 * Checks connectivity to Bitrix24 VibeCode gateway (/v1/me) using server-side X-Api-Key header only.
 */
export async function probeVibeCodeGateway(): Promise<VibeCodeMeResult> {
  const apiKey = getVibeCodeApiKey();
  const baseUrl = getValidatedBaseUrl();

  if (!apiKey) {
    return {
      connected: false,
      portalLabel: 'Bitrix24 CRM (демо-контур)',
    };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const response = await fetch(`${baseUrl}/v1/me`, {
      method: 'GET',
      headers: buildVibeCodeHeaders(apiKey),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      return {
        connected: false,
        portalLabel: 'Bitrix24 CRM (ожидание авторизации)',
      };
    }

    const data = (await response.json()) as Record<string, unknown>;
    const domain = extractPortalDomain(data);

    return {
      connected: true,
      portalLabel: `Bitrix24 · ${domain}`,
      rawDomain: domain,
    };
  } catch {
    return {
      connected: false,
      portalLabel: 'Bitrix24 CRM (автономный режим)',
    };
  }
}

/**
 * Proxies a Bitrix24 REST API call through VibeCode POST /v1/call using server-side X-Api-Key header.
 */
export async function callBitrixMethod(
  method: string,
  params: Record<string, unknown>,
): Promise<{ok: boolean; result?: unknown}> {
  const apiKey = getVibeCodeApiKey();
  if (!apiKey) {
    return {ok: false};
  }

  const baseUrl = getValidatedBaseUrl();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(`${baseUrl}/v1/call`, {
      method: 'POST',
      headers: buildVibeCodeHeaders(apiKey, {
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({method, params}),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      return {ok: false};
    }
    const payload = (await response.json()) as {result?: unknown};
    return {ok: true, result: payload.result};
  } catch {
    return {ok: false};
  }
}

export interface BitrixDealRecord {
  ID?: string | number;
  TITLE?: string;
  STAGE_ID?: string;
  OPPORTUNITY?: string | number;
  CURRENCY_ID?: string;
  BEGINDATE?: string;
  CLOSEDATE?: string;
  CONTACT_ID?: string | number;
}

export interface BitrixContactRecord {
  ID?: string | number;
  NAME?: string;
  SECOND_NAME?: string;
  LAST_NAME?: string;
  EMAIL?: {VALUE?: string}[];
  PHONE?: {VALUE?: string}[];
}

function mapBitrixStageToTourStage(stageId: string | undefined): {
  stage: TourStage;
  stageLabel: string;
} {
  const normalized = (stageId ?? '').toUpperCase();
  if (normalized.includes('WON') || normalized.includes('COMPLETE')) {
    return {stage: 'completed', stageLabel: 'Поездка завершена'};
  }
  if (
    normalized.includes('FINAL') ||
    normalized.includes('DOC') ||
    normalized.includes('EXECUTING')
  ) {
    return {stage: 'documents_ready', stageLabel: 'Документы готовы к вылету'};
  }
  if (normalized.includes('PREPAYMENT') || normalized.includes('INVOICE')) {
    return {stage: 'awaiting_payment', stageLabel: 'Ожидает доплаты остатка'};
  }
  if (normalized.includes('PREPARATION') || normalized.includes('CONFIRM')) {
    return {stage: 'confirmed', stageLabel: 'Подтверждено отелем'};
  }
  return {stage: 'booked', stageLabel: 'Бронирование создано'};
}

function buildStageSteps(
  stage: TourStage,
  startDateLabel?: string,
): TourStageStep[] {
  const order: TourStage[] = [
    'booked',
    'confirmed',
    'awaiting_payment',
    'documents_ready',
  ];
  const labels: Record<Exclude<TourStage, 'completed'>, string> = {
    booked: 'Бронирование создано',
    confirmed: 'Подтверждено отелем',
    awaiting_payment: 'Оплата по договору',
    documents_ready: 'Документы выпущены',
  };
  const currentIdx =
    stage === 'completed' ? order.length : Math.max(0, order.indexOf(stage));

  return order.map((key, idx) => ({
    key,
    label: labels[key as Exclude<TourStage, 'completed'>],
    completed: idx < currentIdx || stage === 'completed' || (stage === 'documents_ready' && idx === currentIdx),
    current: stage !== 'completed' && idx === currentIdx,
    dateLabel: idx === 0 && startDateLabel ? startDateLabel : undefined,
  }));
}

function toSafeIsoDate(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : fallback;
}

function computeDaysUntil(isoDate: string): number | null {
  const target = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(target)) return null;
  const diffDays = Math.ceil((target - Date.now()) / (1000 * 60 * 60 * 24));
  return diffDays >= 0 ? diffDays : null;
}

/**
 * Synchronizes client portal state with live Bitrix24 CRM via VibeCode (/v1/me, crm.deal.list, crm.contact.list).
 * Gracefully preserves existing bookings when the gateway is in sandbox mode or has no matching CRM deals.
 */
export async function syncClientBookingsWithBitrix(
  store: PortalStoreData,
  clientId: string,
): Promise<BitrixConnectionStatus> {
  const client = store.clients.find((c) => c.id === clientId);
  const clientTours = store.tours.filter((t) => t.clientId === clientId);
  const probe = await probeVibeCodeGateway();

  let syncedDealsCount = clientTours.length;

  if (probe.connected && client) {
    const [dealsCall, contactsCall] = await Promise.all([
      callBitrixMethod('crm.deal.list', {
        order: {DATE_MODIFY: 'DESC'},
        select: [
          'ID',
          'TITLE',
          'STAGE_ID',
          'OPPORTUNITY',
          'CURRENCY_ID',
          'BEGINDATE',
          'CLOSEDATE',
          'CONTACT_ID',
        ],
      }),
      callBitrixMethod('crm.contact.list', {
        filter: {EMAIL: client.email},
        select: ['ID', 'NAME', 'SECOND_NAME', 'LAST_NAME', 'EMAIL', 'PHONE'],
      }),
    ]);

    if (contactsCall.ok && Array.isArray(contactsCall.result)) {
      const contact = contactsCall.result[0] as BitrixContactRecord | undefined;
      if (contact && contact.ID !== undefined) {
        const numericId = String(contact.ID).replace(/[^a-zA-Z0-9_-]/g, '');
        if (numericId) {
          client.bitrixContactId = `C_${numericId}`;
        }
        const nameParts = [contact.NAME, contact.SECOND_NAME, contact.LAST_NAME]
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p) => p.trim());
        if (!client.profileEdited && nameParts.length >= 2) {
          client.fullName = nameParts.join(' ');
          client.shortName = `${nameParts[0]} ${nameParts[nameParts.length - 1]}`;
        }
        const contactPhone = contact.PHONE?.[0]?.VALUE?.trim();
        if (!client.profileEdited && contactPhone && contactPhone.length <= 32) {
          client.phone = contactPhone;
        }
      }
    }

    if (dealsCall.ok && Array.isArray(dealsCall.result)) {
      const liveDeals = dealsCall.result as BitrixDealRecord[];
      syncedDealsCount = Math.max(clientTours.length, liveDeals.length);

      for (const rawDeal of liveDeals.slice(0, 10)) {
        const rawId =
          rawDeal.ID !== undefined
            ? String(rawDeal.ID).replace(/[^a-zA-Z0-9_-]/g, '')
            : '';
        if (!rawId) continue;

        const bitrixDealId = `D_${rawId}`;
        const existing = store.tours.find(
          (t) =>
            t.clientId === clientId &&
            (t.bitrixDealId === bitrixDealId ||
              t.bitrixDealId.replace(/\D/g, '') === rawId),
        );

        const parsedAmount = Number(rawDeal.OPPORTUNITY);
        const safeAmount =
          Number.isFinite(parsedAmount) && parsedAmount > 0
            ? Math.round(parsedAmount)
            : undefined;
        const mappedStage = mapBitrixStageToTourStage(rawDeal.STAGE_ID);

        if (existing) {
          if (typeof rawDeal.TITLE === 'string' && rawDeal.TITLE.trim()) {
            existing.title = rawDeal.TITLE.trim().slice(0, 120);
          }
          if (safeAmount && safeAmount >= existing.paidAmount) {
            existing.totalAmount = safeAmount;
          }
          if (rawDeal.STAGE_ID) {
            existing.stage = mappedStage.stage;
            existing.stageLabel = mappedStage.stageLabel;
          }
        } else if (
          typeof rawDeal.TITLE === 'string' &&
          rawDeal.TITLE.trim().length > 0 &&
          rawDeal.CONTACT_ID !== undefined &&
          `C_${String(rawDeal.CONTACT_ID).replace(/[^a-zA-Z0-9_-]/g, '')}` ===
            client.bitrixContactId
        ) {
          const startDate = toSafeIsoDate(rawDeal.BEGINDATE, '2027-01-15');
          const endDate = toSafeIsoDate(rawDeal.CLOSEDATE, '2027-01-22');
          const totalAmount = safeAmount ?? 250000;
          const paidAmount =
            mappedStage.stage === 'completed' ||
            mappedStage.stage === 'documents_ready'
              ? totalAmount
              : 0;

          store.tours.push({
            id: `tour-b24-${rawId}`,
            clientId,
            bitrixDealId,
            contractNumber: `MPT-B24-${rawId}`,
            title: rawDeal.TITLE.trim().slice(0, 120),
            country: 'Bitrix24 CRM',
            resort: 'Сделка из Bitrix24',
            hotelName: rawDeal.TITLE.trim().slice(0, 120),
            hotelStars: 5,
            roomType: 'По условиям договора',
            mealPlan: 'По программе тура',
            startDate,
            endDate,
            nights: 7,
            daysUntilDeparture: computeDaysUntil(startDate),
            tourists: [client.fullName],
            stage: mappedStage.stage,
            stageLabel: mappedStage.stageLabel,
            statusSteps: buildStageSteps(mappedStage.stage, startDate),
            totalAmount,
            paidAmount,
            currency: 'RUB',
            paymentDueDate: startDate,
            imageUrl: '/assets/images/tour_maldives_hero_1796379992090.jpg',
            transferInfo: 'Детали трансфера уточняются в CRM Bitrix24.',
            insuranceSummary: 'Медицинский полис включён в договор.',
            flights: [],
          });
        }
      }
    }
  }

  store.bitrix = {
    connected: probe.connected,
    mode: probe.connected ? 'live' : 'sandbox',
    portalLabel: probe.portalLabel,
    lastSyncedAt: new Date().toISOString(),
    syncedDealsCount,
  };

  return store.bitrix;
}

/**
 * Builds the scoped DashboardBookingData payload for the authenticated client.
 */
export function buildDashboardBookingData(
  store: PortalStoreData,
  clientId: string,
): DashboardBookingData | null {
  const user = store.clients.find((c) => c.id === clientId);
  if (!user) return null;

  const tours = store.tours.filter((t) => t.clientId === clientId);
  const activeTours = tours.filter((t) => t.stage !== 'completed');
  const upcomingTour =
    tours.find((t) => t.stage === 'documents_ready') ??
    activeTours[0] ??
    tours[0] ??
    null;

  const documents = store.documents.filter((d) => d.clientId === clientId);
  const payments = store.payments.filter((p) => p.clientId === clientId);
  const messages = store.messages.filter((m) => m.clientId === clientId);

  const totalPaidAmount = tours.reduce((sum, t) => sum + t.paidAmount, 0);
  const totalRemainingBalance = tours.reduce(
    (sum, t) => sum + Math.max(0, t.totalAmount - t.paidAmount),
    0,
  );
  const readyDocumentsCount = documents.filter(
    (d) => d.status === 'ready',
  ).length;
  const unreadMessagesCount = messages.filter(
    (m) => m.sender === 'manager' && !m.read,
  ).length;

  return {
    user,
    manager: store.manager,
    tours,
    activeTours,
    upcomingTour,
    documents,
    payments,
    messages,
    summary: {
      totalToursCount: tours.length,
      activeToursCount: activeTours.length,
      totalPaidAmount,
      totalRemainingBalance,
      readyDocumentsCount,
      unreadMessagesCount,
    },
    bitrix: store.bitrix,
  };
}

export interface PortalStoreData {
  clients: User[];
  manager: ManagerProfile;
  tours: Tour[];
  documents: TravelDocument[];
  payments: Payment[];
  messages: ChatMessage[];
  bitrix: BitrixConnectionStatus;
}

export function createInitialPortalStore(): PortalStoreData {
  const clientId = 'client-1042';

  const clients: User[] = [
    {
      id: clientId,
      fullName: 'Александр Сергеевич Морозов',
      shortName: 'Александр Морозов',
      email: 'a.morozov@example.ru',
      phone: '+7 (916) 482-19-34',
      contractCode: 'MPT-2026-4812',
      loyaltyLevel: 'Привилегия Gold',
      bonusPoints: 18400,
      bitrixContactId: 'C_1042',
    },
  ];

  const manager: ManagerProfile = {
    id: 'mgr-208',
    fullName: 'Елена Смирнова',
    role: 'Ведущий менеджер по направлениям',
    office: 'Офис на Тверской, Москва',
    phone: '+7 (495) 640-18-90',
    email: 'e.smirnova@megapolus-tours.ru',
    workingHours: 'Пн–Сб, 09:00–21:00 МСК',
    avatarUrl: '/assets/images/manager_avatar_1796379993328.jpg',
    bitrixUserId: 'U_208',
    isOnline: true,
  };

  const tours: Tour[] = [
    {
      id: 'tour-maldives-4812',
      clientId,
      bitrixDealId: 'D_94812',
      contractNumber: 'MPT-2026-4812',
      title: 'Мальдивы · Атолл Баа',
      country: 'Мальдивы',
      resort: 'Атолл Баа',
      hotelName: 'Vakkaru Maldives Resort',
      hotelStars: 5,
      roomType: 'Over Water Pool Villa',
      mealPlan: 'Полупансион (HB)',
      startDate: '2026-12-18',
      endDate: '2026-12-26',
      nights: 8,
      daysUntilDeparture: 14,
      tourists: ['Морозов Александр Сергеевич', 'Морозова Ирина Викторовна'],
      stage: 'documents_ready',
      stageLabel: 'Документы готовы к вылету',
      statusSteps: [
        {
          key: 'booked',
          label: 'Бронирование создано',
          completed: true,
          current: false,
          dateLabel: '12 ноя',
        },
        {
          key: 'confirmed',
          label: 'Подтверждено отелем',
          completed: true,
          current: false,
          dateLabel: '13 ноя',
        },
        {
          key: 'awaiting_payment',
          label: 'Оплачено 100%',
          completed: true,
          current: false,
          dateLabel: '24 ноя',
        },
        {
          key: 'documents_ready',
          label: 'Документы выпущены',
          completed: true,
          current: true,
          dateLabel: '03 дек',
        },
      ],
      totalAmount: 648000,
      paidAmount: 648000,
      currency: 'RUB',
      paymentDueDate: '2026-11-28',
      imageUrl: '/assets/images/tour_maldives_hero_1796379992090.jpg',
      transferInfo:
        'Внутренний гидросамолёт Maldivian Air Taxi (30 мин), встреча с табличкой отеля в зале прилёта Velana.',
      insuranceSummary:
        'Расширенный медицинский полис «Ингосстрах Премиум» (покрытие 100 000 USD) + страховка от невыезда.',
      flights: [
        {
          direction: 'outbound',
          airline: 'Аэрофлот',
          flightNumber: 'SU 320',
          departureCity: 'Москва',
          departureAirport: 'SVO (Терминал C)',
          departureDateTime: '18 дек, 21:55',
          arrivalCity: 'Мале',
          arrivalAirport: 'MLE',
          arrivalDateTime: '19 дек, 08:40',
          baggage: '23 кг + 10 кг ручная кладь',
        },
        {
          direction: 'return',
          airline: 'Аэрофлот',
          flightNumber: 'SU 321',
          departureCity: 'Мале',
          departureAirport: 'MLE',
          departureDateTime: '26 дек, 10:35',
          arrivalCity: 'Москва',
          arrivalAirport: 'SVO (Терминал C)',
          arrivalDateTime: '26 дек, 17:45',
          baggage: '23 кг + 10 кг ручная кладь',
        },
      ],
    },
    {
      id: 'tour-turkey-5109',
      clientId,
      bitrixDealId: 'D_95109',
      contractNumber: 'MPT-2027-5109',
      title: 'Турция · Белек',
      country: 'Турция',
      resort: 'Белек, Анталья',
      hotelName: 'Maxx Royal Belek Golf Resort',
      hotelStars: 5,
      roomType: 'Suite Land View',
      mealPlan: 'Maxx All Inclusive',
      startDate: '2027-05-02',
      endDate: '2027-05-10',
      nights: 8,
      daysUntilDeparture: 149,
      tourists: [
        'Морозов Александр Сергеевич',
        'Морозова Ирина Викторовна',
        'Морозов Дмитрий Александрович',
      ],
      stage: 'awaiting_payment',
      stageLabel: 'Ожидает доплаты остатка',
      statusSteps: [
        {
          key: 'booked',
          label: 'Раннее бронирование',
          completed: true,
          current: false,
          dateLabel: '28 ноя',
        },
        {
          key: 'confirmed',
          label: 'Подтверждено отелем',
          completed: true,
          current: false,
          dateLabel: '30 ноя',
        },
        {
          key: 'awaiting_payment',
          label: 'Доплата до 100%',
          completed: false,
          current: true,
          dateLabel: 'до 15 мар',
        },
        {
          key: 'documents_ready',
          label: 'Выпуск документов',
          completed: false,
          current: false,
          dateLabel: 'за 5 дней',
        },
      ],
      totalAmount: 495000,
      paidAmount: 150000,
      currency: 'RUB',
      paymentDueDate: '2027-03-15',
      imageUrl: '/assets/images/tour_turkey_belek_1796379991942.jpg',
      transferInfo:
        'Индивидуальный VIP-трансфер Mercedes V-Class (35 мин от аэропорта Антальи).',
      insuranceSummary:
        'Семейный медицинский полис с покрытием активного отдыха (50 000 EUR на каждого туриста).',
      flights: [
        {
          direction: 'outbound',
          airline: 'Turkish Airlines',
          flightNumber: 'TK 3042',
          departureCity: 'Москва',
          departureAirport: 'VKO',
          departureDateTime: '02 мая, 07:10',
          arrivalCity: 'Анталья',
          arrivalAirport: 'AYT',
          arrivalDateTime: '02 мая, 11:55',
          baggage: '30 кг + 8 кг ручная кладь',
        },
        {
          direction: 'return',
          airline: 'Turkish Airlines',
          flightNumber: 'TK 3043',
          departureCity: 'Анталья',
          departureAirport: 'AYT',
          departureDateTime: '10 мая, 18:20',
          arrivalCity: 'Москва',
          arrivalAirport: 'VKO',
          arrivalDateTime: '10 мая, 23:00',
          baggage: '30 кг + 8 кг ручная кладь',
        },
      ],
    },
    {
      id: 'tour-dubai-3904',
      clientId,
      bitrixDealId: 'D_89304',
      contractNumber: 'MPT-2026-3904',
      title: 'ОАЭ · Дубай, Палм-Джумейра',
      country: 'ОАЭ',
      resort: 'Палм-Джумейра',
      hotelName: 'One&Only The Palm',
      hotelStars: 5,
      roomType: 'Palm Manor Premier Room',
      mealPlan: 'Завтраки (BB)',
      startDate: '2026-03-14',
      endDate: '2026-03-21',
      nights: 7,
      daysUntilDeparture: null,
      tourists: ['Морозов Александр Сергеевич', 'Морозова Ирина Викторовна'],
      stage: 'completed',
      stageLabel: 'Поездка завершена',
      statusSteps: [
        {
          key: 'booked',
          label: 'Бронирование создано',
          completed: true,
          current: false,
          dateLabel: '18 янв',
        },
        {
          key: 'confirmed',
          label: 'Подтверждено отелем',
          completed: true,
          current: false,
          dateLabel: '19 янв',
        },
        {
          key: 'awaiting_payment',
          label: 'Оплачено 100%',
          completed: true,
          current: false,
          dateLabel: '05 фев',
        },
        {
          key: 'documents_ready',
          label: 'Поездка завершена',
          completed: true,
          current: false,
          dateLabel: '21 мар',
        },
      ],
      totalAmount: 540000,
      paidAmount: 540000,
      currency: 'RUB',
      paymentDueDate: '2026-02-10',
      imageUrl: '/assets/images/tour_uae_dubai_1796379993193.jpg',
      transferInfo: 'Индивидуальный трансфер бизнес-класса DXB — отель — DXB.',
      insuranceSummary: 'Медицинский полис (50 000 USD), архив.',
      flights: [
        {
          direction: 'outbound',
          airline: 'Emirates',
          flightNumber: 'EK 134',
          departureCity: 'Москва',
          departureAirport: 'DME',
          departureDateTime: '14 мар, 16:40',
          arrivalCity: 'Дубай',
          arrivalAirport: 'DXB',
          arrivalDateTime: '14 мар, 23:05',
          baggage: '30 кг + 7 кг ручная кладь',
        },
        {
          direction: 'return',
          airline: 'Emirates',
          flightNumber: 'EK 133',
          departureCity: 'Дубай',
          departureAirport: 'DXB',
          departureDateTime: '21 мар, 09:35',
          arrivalCity: 'Москва',
          arrivalAirport: 'DME',
          arrivalDateTime: '21 мар, 14:15',
          baggage: '30 кг + 7 кг ручная кладь',
        },
      ],
    },
  ];

  const documents: TravelDocument[] = [
    {
      id: 'doc-mlv-voucher',
      clientId,
      tourId: 'tour-maldives-4812',
      tourTitle: 'Мальдивы · Атолл Баа',
      contractNumber: 'MPT-2026-4812',
      type: 'voucher',
      typeLabel: 'Ваучер на проживание и трансфер',
      title: 'Ваучер Vakkaru Maldives Resort (Over Water Pool Villa)',
      fileFormat: 'PDF',
      fileSize: '420 КБ',
      status: 'ready',
      updatedAt: '03 дек 2026',
      summary:
        'Подтверждение бронирования номера Over Water Pool Villa, питание HB, встреча в аэропорту Мале и гидросамолёт.',
      details: [
        {label: 'Код бронирования отеля', value: 'VKR-88412-MV'},
        {label: 'Заезд / Выезд', value: '18.12.2026 — 26.12.2026 (8 ночей)'},
        {label: 'Гости', value: 'MOROZOV ALEKSANDR, MOROZOVA IRINA'},
        {label: 'Трансфер', value: 'Гидросамолёт туда и обратно включён'},
      ],
    },
    {
      id: 'doc-mlv-tickets',
      clientId,
      tourId: 'tour-maldives-4812',
      tourTitle: 'Мальдивы · Атолл Баа',
      contractNumber: 'MPT-2026-4812',
      type: 'flight_ticket',
      typeLabel: 'Маршрутная квитанция',
      title: 'Электронные авиабилеты Аэрофлот SU 320 / SU 321',
      fileFormat: 'PDF',
      fileSize: '615 КБ',
      status: 'ready',
      updatedAt: '02 дек 2026',
      summary:
        'Прямой перелёт Москва (Шереметьево C) — Мале — Москва для 2 пассажиров с багажом 23 кг.',
      details: [
        {label: 'PNR / Код брони', value: 'MP7K9Q'},
        {label: 'Номера билетов', value: '555-2489104211 / 555-2489104212'},
        {label: 'Рейс туда', value: 'SU 320 · 18 дек, 21:55 SVO → 08:40 MLE'},
        {label: 'Рейс обратно', value: 'SU 321 · 26 дек, 10:35 MLE → 17:45 SVO'},
      ],
    },
    {
      id: 'doc-mlv-insurance',
      clientId,
      tourId: 'tour-maldives-4812',
      tourTitle: 'Мальдивы · Атолл Баа',
      contractNumber: 'MPT-2026-4812',
      type: 'insurance',
      typeLabel: 'Страховой полис',
      title: 'Полис ВЗР «Ингосстрах Премиум» + отмена поездки',
      fileFormat: 'PDF',
      fileSize: '310 КБ',
      status: 'ready',
      updatedAt: '01 дек 2026',
      summary:
        'Медицинское покрытие 100 000 USD на каждого застрахованного, круглосуточный ассистанс и защита от невыезда.',
      details: [
        {label: 'Номер полиса', value: 'INS-2026-7741902'},
        {label: 'Период действия', value: '18.12.2026 — 27.12.2026'},
        {label: 'Экстренный ассистанс', value: '+7 (495) 956-55-55 (24/7)'},
      ],
    },
    {
      id: 'doc-mlv-memo',
      clientId,
      tourId: 'tour-maldives-4812',
      tourTitle: 'Мальдивы · Атолл Баа',
      contractNumber: 'MPT-2026-4812',
      type: 'memo',
      typeLabel: 'Памятка туриста',
      title: 'Памятка по въезду на Мальдивы и заполнению IMUGA',
      fileFormat: 'PDF',
      fileSize: '285 КБ',
      status: 'ready',
      updatedAt: '03 дек 2026',
      summary:
        'Пошаговая инструкция по заполнению декларации путешественника IMUGA за 96 часов до вылета и контакты поддержки.',
      details: [
        {label: 'Декларация IMUGA', value: 'Заполнить за 96 ч до вылета'},
        {label: 'Дежурный номер 24/7', value: '+7 (495) 640-18-99'},
      ],
    },
    {
      id: 'doc-mlv-contract',
      clientId,
      tourId: 'tour-maldives-4812',
      tourTitle: 'Мальдивы · Атолл Баа',
      contractNumber: 'MPT-2026-4812',
      type: 'contract',
      typeLabel: 'Договор о реализации турпродукта',
      title: 'Договор № MPT-2026-4812 (подписан ЭП)',
      fileFormat: 'PDF',
      fileSize: '540 КБ',
      status: 'ready',
      updatedAt: '12 ноя 2026',
      summary:
        'Подписанный договор с приложениями, программой тура и информацией о туроператоре.',
      details: [
        {label: 'Номер договора', value: 'MPT-2026-4812'},
        {label: 'Сумма по договору', value: '648 000 ₽ (оплачено 100%)'},
      ],
    },
    {
      id: 'doc-trk-contract',
      clientId,
      tourId: 'tour-turkey-5109',
      tourTitle: 'Турция · Белек',
      contractNumber: 'MPT-2027-5109',
      type: 'contract',
      typeLabel: 'Договор о реализации турпродукта',
      title: 'Договор № MPT-2027-5109 (раннее бронирование)',
      fileFormat: 'PDF',
      fileSize: '512 КБ',
      status: 'ready',
      updatedAt: '28 ноя 2026',
      summary:
        'Договор по условиям раннего бронирования с графиком доплаты до 15 марта 2027.',
      details: [
        {label: 'Номер договора', value: 'MPT-2027-5109'},
        {label: 'Внесена предоплата', value: '150 000 ₽ из 495 000 ₽'},
      ],
    },
    {
      id: 'doc-trk-voucher',
      clientId,
      tourId: 'tour-turkey-5109',
      tourTitle: 'Турция · Белек',
      contractNumber: 'MPT-2027-5109',
      type: 'voucher',
      typeLabel: 'Ваучер на проживание и трансфер',
      title: 'Ваучер Maxx Royal Belek Golf Resort',
      fileFormat: 'PDF',
      fileSize: '—',
      status: 'pending',
      updatedAt: 'Ожидается после 100% оплаты',
      summary:
        'Выпускается автоматически после полной оплаты тура и выписки авиабилетов за 5 дней до вылета.',
      details: [
        {label: 'Статус', value: 'Ожидает полной оплаты договора'},
      ],
    },
    {
      id: 'doc-dubai-archive',
      clientId,
      tourId: 'tour-dubai-3904',
      tourTitle: 'ОАЭ · Дубай, Палм-Джумейра',
      contractNumber: 'MPT-2026-3904',
      type: 'receipt',
      typeLabel: 'Закрывающие документы',
      title: 'Комплект документов и чек по поездке в Дубай',
      fileFormat: 'PDF',
      fileSize: '890 КБ',
      status: 'ready',
      updatedAt: '21 мар 2026',
      summary:
        'Архивный пакет документов: договор, ваучер One&Only The Palm и квитанции об оплате.',
      details: [
        {label: 'Номер договора', value: 'MPT-2026-3904'},
        {label: 'Статус поездки', value: 'Успешно завершена'},
      ],
    },
  ];

  const payments: Payment[] = [
    {
      id: 'pay-9003',
      clientId,
      tourId: 'tour-turkey-5109',
      tourTitle: 'Турция · Белек',
      contractNumber: 'MPT-2027-5109',
      amount: 150000,
      currency: 'RUB',
      method: 'sbp',
      methodLabel: 'СБП (Система быстрых платежей)',
      status: 'succeeded',
      createdAt: '28 ноя 2026, 14:22',
      receiptNumber: 'ЧК-2026-88341',
      bitrixSynced: true,
    },
    {
      id: 'pay-9002',
      clientId,
      tourId: 'tour-maldives-4812',
      tourTitle: 'Мальдивы · Атолл Баа',
      contractNumber: 'MPT-2026-4812',
      amount: 448000,
      currency: 'RUB',
      method: 'card',
      methodLabel: 'Банковская карта ···· 4821',
      status: 'succeeded',
      createdAt: '24 ноя 2026, 11:05',
      receiptNumber: 'ЧК-2026-87912',
      cardLast4: '4821',
      bitrixSynced: true,
    },
    {
      id: 'pay-9001',
      clientId,
      tourId: 'tour-maldives-4812',
      tourTitle: 'Мальдивы · Атолл Баа',
      contractNumber: 'MPT-2026-4812',
      amount: 200000,
      currency: 'RUB',
      method: 'card',
      methodLabel: 'Банковская карта ···· 4821',
      status: 'succeeded',
      createdAt: '12 ноя 2026, 16:40',
      receiptNumber: 'ЧК-2026-86405',
      cardLast4: '4821',
      bitrixSynced: true,
    },
  ];

  const messages: ChatMessage[] = [
    {
      id: 'msg-1',
      clientId,
      sender: 'manager',
      senderName: 'Елена Смирнова',
      text: 'Александр, добрый день! Все документы по вашей поездке на Мальдивы (Vakkaru Maldives) уже загружены в карточку тура: ваучер, билеты Аэрофлот, полис и памятка по декларации IMUGA.',
      timestamp: '03 дек, 15:18',
      tourRef: 'MPT-2026-4812',
      read: true,
      syncedToBitrix: true,
    },
    {
      id: 'msg-2',
      clientId,
      sender: 'client',
      senderName: 'Александр Морозов',
      text: 'Елена, спасибо! Подскажите, за сколько часов лучше заполнить IMUGA и нужно ли распечатывать ваучер на гидросамолёт?',
      timestamp: '03 дек, 16:04',
      tourRef: 'MPT-2026-4812',
      read: true,
      syncedToBitrix: true,
    },
    {
      id: 'msg-3',
      clientId,
      sender: 'manager',
      senderName: 'Елена Смирнова',
      text: 'Декларацию IMUGA открывают за 96 часов до вылета (для вас — с 14 декабря), я обязательно пришлю напоминание. Ваучер можно показать с экрана телефона, но копию в PDF удобно сохранить офлайн в личном кабинете.',
      timestamp: '03 дек, 16:11',
      tourRef: 'MPT-2026-4812',
      read: true,
      syncedToBitrix: true,
    },
    {
      id: 'msg-4',
      clientId,
      sender: 'manager',
      senderName: 'Елена Смирнова',
      text: 'Также по туру в Белек (Maxx Royal) отель подтвердил комплиментарный ранний заезд. Доплату можно вносить частями в любое время до 15 марта в разделе «Оплата».',
      timestamp: 'Сегодня, 10:15',
      tourRef: 'MPT-2027-5109',
      read: false,
      syncedToBitrix: true,
    },
  ];

  const bitrix: BitrixConnectionStatus = {
    connected: false,
    mode: 'sandbox',
    portalLabel: 'Bitrix24 CRM (демо-контур)',
    lastSyncedAt: new Date().toISOString(),
    syncedDealsCount: tours.length,
  };

  return {clients, manager, tours, documents, payments, messages, bitrix};
}
