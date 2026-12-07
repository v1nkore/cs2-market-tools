import { Readable } from 'node:stream';

export const OFFERS_URL = 'https://lis-skins.com/market_export_json/api_csgo_full.json';

export function bestPrice(row) {
  const values = [row.youpin_rub, row.buff_rub, row.c5_rub].filter(n => Number.isFinite(n) && n > 0);
  return values.length ? Math.min(...values) : null;
}

export const MAX_PREMIUM_PCT = 5;

// Floor to kopecks before comparing offers, including the exact boundary.
export function goodLimit(best) {
  return best > 0 ? Math.min(300000, Math.floor(Math.round(best * 100) * (100 + MAX_PREMIUM_PCT) / 100)) / 100 : null;
}

export const toRub = (usd, rate) => Math.round(usd * rate * 100) / 100;

// The full LIS response exceeds the maximum JS string size. Frame each top-level
// item individually, preserving strings, escaped quotes and nested stickers.
// Validate the wrapper and separators before returning any counts.
export async function readOffers(stream, names) {
  const wanted = new Set(names);
  const offers = new Map();
  let header = '', tail = '', item = '', depth = 0, quoted = false, escaped = false;
  let started = false, ended = false, needComma = false, any = false;
  for await (let chunk of stream.setEncoding('utf8')) {
    if (!started) {
      header += chunk;
      const match = /"items"\s*:\s*\[/.exec(header);
      if (!match) {
        if (header.length > 65536) throw Error('LIS: массив items не найден');
        continue;
      }
      const at = match.index + match[0].length;
      chunk = header.slice(at);
      header = header.slice(0, at);
      started = true;
    }
    if (ended) { tail += chunk; continue; }
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (!depth) {
        if (/\s/.test(c)) continue;
        if (c === ']' && needComma) { ended = true; tail = chunk.slice(i); break; }
        if (needComma && c === ',') { needComma = false; continue; }
        if (needComma || c !== '{') throw Error('LIS: некорректный массив лотов');
        start = i;
        depth = 1;
      } else if (quoted) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        const lot = JSON.parse(item + chunk.slice(start, i + 1));
        item = '';
        needComma = true;
        if (!wanted.has(lot.name)) continue;
        if (lot.id == null || !Number.isFinite(lot.price) || lot.price <= 0) throw Error('LIS: неверная цена или ID лота');
        if (!offers.has(lot.name)) offers.set(lot.name, new Map());
        offers.get(lot.name).set(String(lot.id), lot.price);
        any = true;
      }
    }
    if (depth) item += chunk.slice(start);
    if (item.length > 2000000 || tail.length > 65536) throw Error('LIS: неверный формат выгрузки');
  }
  if (!ended || !any) throw Error('LIS: неполный или пустой прайс-лист');
  const meta = JSON.parse(header + tail);
  if (meta.status !== 'success' || !(meta.last_update > 0)) throw Error('LIS: неверный статус прайс-листа');
  return { offers, updatedAt: new Date(meta.last_update * 1000).toISOString() };
}

export async function fetchOffers(names) {
  const res = await fetch(OFFERS_URL, { signal: AbortSignal.timeout(240000), headers: { 'Accept-Encoding': 'gzip' } });
  if (!res.ok) throw Error('LIS: HTTP ' + res.status);
  return readOffers(Readable.fromWeb(res.body), names);
}

// Recompute both fields together, including when rebuilding from saved price levels.
export function withPriceLimit(row) {
  const limit = goodLimit(bestPrice(row));
  let count = null;
  if (limit != null && row.lis_levels?.length) {
    count = row.lis_levels.reduce((sum, [price, qty]) => price <= limit ? sum + qty : sum, 0);
  } else if (limit != null && row.lis_rub > limit) {
    count = 0; // The grouped minimum alone can rule out all lots.
  }
  return { ...row, good_limit_rub: limit, good_qty: count };
}

export function withOffers(row, lots, rate) {
  let price = row.lis_usd, qty = row.qty;
  const levels = new Map();
  if (lots?.size) {
    price = Infinity;
    qty = lots.size;
    for (const usd of lots.values()) {
      price = Math.min(price, usd);
      const rub = toRub(usd, rate);
      levels.set(rub, (levels.get(rub) ?? 0) + 1);
    }
  }
  return withPriceLimit({ ...row, qty, lis_usd: price, lis_rub: toRub(price, rate),
    lis_levels: lots?.size ? [...levels].sort(([a], [b]) => a - b) : null,
    lis_detailed: Boolean(lots?.size) });
}
