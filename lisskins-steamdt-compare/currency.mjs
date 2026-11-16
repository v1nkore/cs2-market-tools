export function parseLisRubRate(payloadText) {
  const match = String(payloadText || '').match(
    /"rub","RUB","Ruble","([0-9]+(?:\.[0-9]+)?)","₽"/i,
  );
  const rate = match ? Number(match[1]) : null;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

export const LIS_CURRENCIES_URL = 'https://lis-skins.com/api/currencies';

export async function fetchLisRubRate(fetchImpl = fetch) {
  const response = await fetchImpl(LIS_CURRENCIES_URL, {
    headers: { Accept: 'application/json', 'Accept-Language': 'en' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`LIS: HTTP ${response.status} при получении курса`);
  const payload = await response.json();
  const currencies = Array.isArray(payload) ? payload : payload?.data?.data ?? payload?.data;
  const rub = Array.isArray(currencies)
    ? currencies.find(c => String(c.name || '').toLowerCase() === 'rub' || c.title === 'RUB')
    : null;
  const rate = Number(rub?.rate);
  if (!Number.isFinite(rate) || rate <= 0) throw new Error('LIS: в ответе отсутствует корректный курс RUB');
  return { rate, source: 'lis-skins:api', updatedAt: new Date().toISOString(), warning: null };
}

export async function resolveLisRubRate(explicitRate, previousData, fetchImpl = fetch) {
  if (Number(explicitRate) > 0 && Number.isFinite(Number(explicitRate))) {
    return { ...chooseLisRubRate(explicitRate, previousData), warning: null };
  }
  try {
    return await fetchLisRubRate(fetchImpl);
  } catch (error) {
    const cached = chooseLisRubRate(null, previousData);
    return { ...cached, warning: `Свежий курс LIS не получен (${error.message}). Используется сохранённый курс ${cached.rate} ₽/$ от ${cached.updatedAt || 'неизвестной даты'}.` };
  }
}

export function steamdtRubCookie() {
  return {
    name: 'SDT_MonetaryUnit',
    value: JSON.stringify({ currency: 'RUB' }),
    domain: '.steamdt.com',
    path: '/',
  };
}

export function chooseLisRubRate(explicitRate, previousData) {
  const explicit = Number(explicitRate);
  if (Number.isFinite(explicit) && explicit > 0) {
    return { rate: explicit, source: 'provided', updatedAt: new Date().toISOString() };
  }

  const cached = Number(previousData && previousData.usd_rate);
  if (Number.isFinite(cached) && cached > 0) {
    return {
      rate: cached,
      source: 'cached:data.json',
      updatedAt: previousData.usd_rate_updated_at || previousData.generatedAt || null,
    };
  }

  throw new Error('не задан курс LIS-SKINS USD→RUB и нет предыдущего значения в data.json');
}
