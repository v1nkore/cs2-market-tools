import fs from 'node:fs';
import path from 'node:path';
import { SNAPSHOT_DIR } from './snapshot.mjs';

export function readLisHistory(current, directory = SNAPSHOT_DIR, warn = console.warn) {
  const asOf = Date.parse(current.generatedAt);
  const snapshots = [];
  if (fs.existsSync(directory)) {
    for (const file of fs.readdirSync(directory).filter(f => f.endsWith('.json')).sort()) {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
        if (!Number.isFinite(Date.parse(data.generatedAt)) || !Array.isArray(data.rows)) {
          throw new Error('некорректные generatedAt или rows');
        }
        if (Date.parse(data.generatedAt) <= asOf) snapshots.push(data);
      } catch (error) {
        warn(`История: пропущен ${file}: ${error.message}`);
      }
    }
  }
  // Build runs before the new snapshot is saved; include the current prices too.
  snapshots.push(current);
  const ranges = Object.create(null);
  const seen = new Set();
  let since = null;
  for (const data of snapshots) {
    for (const row of data.rows) {
      if (!row) continue;
      const price = row.lis_rub;
      if (typeof row.name !== 'string' || !Number.isFinite(price) || price <= 0) continue;
      const key = JSON.stringify([data.generatedAt, row.name, price]);
      if (seen.has(key)) continue;
      seen.add(key);
      const date = new Date(data.generatedAt).toISOString();
      if (!since || date < since) since = date;
      const range = ranges[row.name];
      if (!range) {
        ranges[row.name] = { min: price, minAt: date, max: price, maxAt: date, count: 1 };
      } else {
        range.count++;
        if (price < range.min || (price === range.min && date < range.minAt)) {
          range.min = price;
          range.minAt = date;
        }
        if (price > range.max || (price === range.max && date < range.maxAt)) {
          range.max = price;
          range.maxAt = date;
        }
      }
    }
  }
  return { ranges, since };
}
