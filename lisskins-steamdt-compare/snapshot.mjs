import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const SNAPSHOT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'snapshots');

// Retain raw prices, missing quotes and rate provenance without overwriting history.
export function saveSnapshot(data, directory = SNAPSHOT_DIR) {
  const date = new Date(data?.generatedAt);
  if (!data?.generatedAt || !Number.isFinite(date.getTime()) || !Array.isArray(data.rows)) {
    throw new Error('Снимок: нужны корректные generatedAt и rows');
  }
  const content = JSON.stringify(data, null, 1) + '\n';
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 16);
  const stamp = date.toISOString().replace(/[:.]/g, '-');
  const target = path.join(directory, `${stamp}-${hash}.json`);
  fs.mkdirSync(directory, { recursive: true });
  try {
    fs.writeFileSync(target, content, { encoding: 'utf8', flag: 'wx' });
    return { path: target, created: true };
  } catch (error) {
    if (error.code === 'EEXIST' && fs.readFileSync(target, 'utf8') === content) {
      return { path: target, created: false };
    }
    throw error;
  }
}
