// Перегенерация index.html (строка const DATA, шапка, ссылка списка) и comparison.xlsx
// из data.json. Вызывается из scrape.mjs или вручную: node build.mjs [data.json]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { readLisHistory } from './history.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function build(dataPath = path.join(__dirname, 'data.json')) {
  const data = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));
  const history = readLisHistory(data);
  const htmlPath = path.join(__dirname, 'index.html');
  let html = fs.readFileSync(htmlPath, 'utf-8');

  const compactRows = data.rows
    .filter(r => r.steam_rub != null || r.youpin_rub != null)
    .map(r => [String(r.id), r.name, r.url, r.qty, r.lis_rub, r.steam_rub ?? 0, r.buff_rub ?? 0, r.youpin_rub ?? 0, r.category || '', r.rarity || '']);

  const dataLine = 'const DATA = ' + JSON.stringify({
    usd_rate: data.usd_rate,
    usd_rate_source: data.usd_rate_source,
    usd_rate_updated_at: data.usd_rate_updated_at,
    cny_rate: data.cny_rate,
    history: history.ranges,
    history_since: history.since,
    rows: compactRows,
  }) + ';';
  if (!/^const DATA = .*;$/m.test(html)) throw new Error('index.html: не найдена строка const DATA');
  html = html.replace(/^const DATA = .*;$/m, dataLine);

  const d = new Date(data.generatedAt);
  const stamp = String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + d.getFullYear() +
    ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const rateNote = String(data.usd_rate_source || '').startsWith('cached') ? ' (сохранённый)' : '';
  const metaText = `${compactRows.length} позиций избранного · курс $ ${data.usd_rate} ₽${rateNote} · курс ¥ ${data.cny_rate} ₽ · обновлено ${stamp}`;
  html = html.replace(/(id="meta-line">)[^<]*(<\/div>)/, `$1${metaText}$2`);
  html = html.replace(/(id="list-url" type="text" value=")[^"]*(")/, `$1${data.listUrl}$2`);
  const historyStart = history.since
    ? new Date(history.since).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' })
    : 'начала наблюдений';
  html = html.replace(/(id="history-note">)[^<]*(<\/p>)/, `$1Мин. и макс. LIS — зафиксированные цены с ${historyStart}, включая текущую сборку. Рубли сохранены по курсу на момент сбора; дата экстремума — при наведении.$2`);

  fs.writeFileSync(htmlPath, html, 'utf-8');

  // Excel
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Сравнение цен');
  ws.addRow([`Сравнение цен LIS-SKINS vs YouPin, обновлено ${stamp}`]);
  ws.addRow([`Список: ${data.listUrl}`]);
  ws.addRow(['Курс LIS-SKINS USD→RUB', data.usd_rate, data.usd_rate_source || '', 'Курс CNY→RUB', data.cny_rate]);
  ws.addRow([]);
  const header = ws.addRow(['Скин', 'Кол-во', 'LIS-SKINS $', 'LIS-SKINS ₽', 'Steam ₽', 'YouPin ₽', 'Переплата ₽', 'Переплата %', 'Категория', 'Редкость', 'Мин. LIS ₽', 'Макс. LIS ₽']);
  header.font = { bold: true };
  const first = 6;
  const excelRows = [...data.rows].sort((a, b) => {
    const china = r => Number.isFinite(r.youpin_rub) && r.youpin_rub > 0 ? r.youpin_rub : null;
    const diff = r => {
      const bestChina = china(r);
      return Number.isFinite(r.lis_rub) && r.lis_rub > 0 && bestChina != null ? (r.lis_rub - bestChina) / bestChina : Infinity;
    };
    return (diff(a) - diff(b)) || a.name.localeCompare(b.name);
  });
  excelRows.forEach((r, i) => {
    const n = first + i;
    ws.addRow([
      r.name, r.qty, r.lis_usd,
      { formula: `C${n}*$B$3` },
      r.steam_rub, r.youpin_rub,
      { formula: `IF(OR(D${n}<=0,F${n}<=0),"",D${n}-F${n})` },
      { formula: `IF(OR(D${n}<=0,F${n}<=0),"",(D${n}-F${n})/F${n})` },
      r.category || '', r.rarity || '',
      history.ranges[r.name]?.min ?? null, history.ranges[r.name]?.max ?? null,
    ]);
  });
  if (excelRows.length) ws.addConditionalFormatting({
    ref: `A${first}:L${first + excelRows.length - 1}`,
    rules: [{ type: 'expression', formulae: [`AND(ISNUMBER($F${first}),$F${first}>0,$D${first}>0,$D${first}<=3000,ISNUMBER($H${first}),$H${first}<=0.07)`],
      style: { fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF7F1' } } } }],
  });
  ws.getColumn(1).width = 50;
  for (const c of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) ws.getColumn(c).width = 14;
  for (let i = 0; i < excelRows.length; i++) ws.getCell(first + i, 8).numFmt = '0.0%';
  await wb.xlsx.writeFile(path.join(__dirname, 'comparison.xlsx'));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  build(process.argv[2]).then(() => console.log('build: ok')).catch(e => { console.error(e); process.exit(1); });
}
