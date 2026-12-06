// Holdings stay outside all shared exports. Prices use kopecks, basis uses 1/10000 ₽.
export function buildPlan(config, data, history = new Map()) {
  const prices = new Map((data?.rows ?? []).map(r => [r.name, r]));
  const seen = new Set();
  const items = config.items.map(({name, qty, cost, targetQty, targetAvg}) => {
    const add = targetQty - qty;
    if (!name || typeof name !== 'string' || seen.has(name) || !Number.isSafeInteger(qty) ||
        qty < 1 || !Number.isSafeInteger(targetQty) || add < 0 || !Number.isFinite(cost) || cost < 0 ||
        (add && (!Number.isFinite(targetAvg) || targetAvg <= 0 || targetAvg >= cost / qty)))
      throw new Error('Invalid holding or averaging goal');
    seen.add(name);
    const base = {name, qty, cost, targetQty, add, avg: cost / qty};
    const row = prices.get(name);
    const cents = add && Math.floor((Math.round(targetAvg * 10000) * targetQty - Math.round(cost * 10000)) / (100 * add));
    const math = cents > 0 ? cents / 100 : null;
    const signal = priceSignal(row,history.get(name),base.avg);
    const {limit,hold}=signal;
    if (!add) return {...base,...signal,spend:0,after:cost,projected:base.avg,budget:0};
    const atLimit = limit ? (cost + limit * add) / targetQty : null;
    const need = limit && limit < targetAvg
      ? Math.ceil((Math.round(cost * 10000) - qty * Math.round(targetAvg * 10000)) /
          (Math.round(targetAvg * 10000) - Math.round(limit * 10000))) : null;
    const levels = row?.lis_levels;
    let remaining = add, sum = 0;
    for (const [price, count] of levels ?? []) {
      const take = Math.min(remaining, count);
      sum += take * Math.round(price * 100);
      remaining -= take;
    }
    const spend = remaining ? null : sum / 100;
    const after = remaining ? null : cost + spend;
    return {...base, targetAvg, ...signal, math, atLimit, need,
      budget: hold ? 0 : limit ? limit * add : null, spend, after, projected: after == null ? null : after / targetQty};
  });
  const watch = (data?.rows ?? []).filter(r=>!seen.has(r.name)).map(row=>({
    name:row.name, first:true, ...priceSignal(row,history.get(row.name),Infinity)
  }));
  return {watch, asOf: config.asOf, offersAt: data?.lis_offers_updated_at, generatedAt: data?.generatedAt, rate: data?.usd_rate, items};
}

function priceSignal(row, info, avg) {
  // The desired portfolio average is a separate scenario, never a forecast.
  const trend = info ?? null;
  const market = row?.good_limit_rub ?? null;
  const entry = trend?.entry ?? null;
  const ceiling = entry > 0 && market > 0 ? Math.min(entry, market, 3000) : null;
  // If typical offers would raise the average, wait for a genuinely cheaper offer.
  const hold = ceiling != null && ceiling >= avg && !(row?.lis_rub > 0 && row.lis_rub < avg);
  const limit = hold ? null : ceiling != null && ceiling >= avg ? row.lis_rub : ceiling;
  const available=limit && row?.lis_levels?.length
    ? row.lis_levels.reduce((sum,[price,count])=>sum+(price<=limit?count:0),0) : null;
  return {entry,trend,market,limit,hold,available,min:row?.lis_rub ?? null};
}
