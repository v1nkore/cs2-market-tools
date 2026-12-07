// Перегенерация index.html (строка const DATA, шапка, ссылка списка) и comparison.xlsx
// из data.json. Вызывается из scrape.mjs или вручную: node build.mjs [data.json]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { bestPrice, MAX_PREMIUM_PCT, withPriceLimit } from './offers.mjs';
import { readLisHistory } from './history.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function build(dataPath = path.join(__dirname, 'data.json')) {
  const data = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));
  data.rows = data.rows.map(withPriceLimit);
  const history = readLisHistory(data);
  const htmlPath = path.join(__dirname, 'index.html');
  let html = fs.readFileSync(htmlPath, 'utf-8');

  const compactRows = data.rows
    .map(r => [String(r.id), r.name, r.url, r.qty, r.lis_rub, r.steam_rub ?? 0, r.buff_rub ?? 0, r.youpin_rub ?? 0, r.category || '', r.rarity || '', r.c5_rub ?? 0, r.good_qty ?? null, r.good_limit_rub]);

  const dataLine = 'const DATA = ' + JSON.stringify({
    usd_rate: data.usd_rate,
    usd_rate_source: data.usd_rate_source,
    usd_rate_updated_at: data.usd_rate_updated_at,
    cny_rate: data.cny_rate,
    offers_warning: data.lis_offers_warning,
    offers_at: data.lis_offers_updated_at,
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
  ws.addRow([`Сравнение цен LIS-SKINS vs минимум YouPin, BUFF и C5, обновлено ${stamp}`]);
  ws.addRow([`Список: ${data.listUrl}`]);
  ws.addRow(['Курс LIS-SKINS USD→RUB', data.usd_rate, data.usd_rate_source || '', 'Курс CNY→RUB', data.cny_rate]);
  ws.addRow([]);
  const header = ws.addRow(['Скин', 'Всего LIS', 'LIS-SKINS $', 'LIS-SKINS ₽', 'Steam ₽', 'YouPin ₽', 'BUFF ₽', 'C5 ₽',
    'Мин. Китай ₽', 'Переплата ₽', 'Переплата %', 'Мин. LIS ₽', 'Макс. LIS ₽', 'В лимите, шт.', 'Лимит LIS ₽', 'Категория', 'Редкость']);
  header.font = { bold: true };
  const first = 6;
  const diff = r => bestPrice(r) && r.lis_rub > 0 ? (r.lis_rub - bestPrice(r)) / bestPrice(r) : Infinity;
  const excelRows = [...data.rows].sort((a, b) => (diff(a) - diff(b)) || a.name.localeCompare(b.name));
  excelRows.forEach((r, i) => {
    const n = first + i;
    const best = bestPrice(r);
    const quote = value => Number.isFinite(value) && value > 0 ? value : null;
    const limit = r.good_limit_rub;
    ws.addRow([
      r.name, r.qty, r.lis_usd,
      { formula: `ROUND(C${n}*$B$3,2)`, result: r.lis_rub },
      r.steam_rub, quote(r.youpin_rub), quote(r.buff_rub), quote(r.c5_rub),
      { formula: `IF(COUNT(F${n}:H${n})=0,"",MIN(F${n}:H${n}))`, result: best ?? '' },
      { formula: `IF(OR(D${n}<=0,NOT(ISNUMBER(I${n}))),"",D${n}-I${n})`, result: Number.isFinite(diff(r)) ? r.lis_rub - best : '' },
      { formula: `IF(ISNUMBER(J${n}),J${n}/I${n},"")`, result: Number.isFinite(diff(r)) ? diff(r) : '' },
      history.ranges[r.name]?.min ?? null, history.ranges[r.name]?.max ?? null,
      r.good_qty == null || limit == null ? null : {
        formula: `IF(AND($B$3=${data.usd_rate},O${n}=${limit}),${r.good_qty},"")`, result: r.good_qty },
      { formula: `IF(ISNUMBER(I${n}),MIN(3000,INT(ROUND(I${n}*100,0)*${100 + MAX_PREMIUM_PCT}/100)/100),"")`, result: limit ?? '' },
      r.category || '', r.rarity || '',
    ]);
  });
  if (excelRows.length) ws.addConditionalFormatting({
    ref: `A${first}:Q${first + excelRows.length - 1}`,
    rules: [{ type: 'expression', formulae: [`AND(ISNUMBER($O${first}),$D${first}>0,$D${first}<=$O${first})`],
      style: { fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF7F1' } } } }],
  });
  ws.getColumn(1).width = 52;
  for (let c = 2; c <= 17; c++) ws.getColumn(c).width = c >= 16 ? 20 : 16;
  for (let i = first; i < first + excelRows.length; i++) {
    ws.getCell(i, 11).numFmt = '0.0%';
    for (const c of [3,4,5,6,7,8,9,10,12,13,15]) ws.getCell(i, c).numFmt = '#,##0.00';
  }
  await wb.xlsx.writeFile(path.join(__dirname, 'comparison.xlsx'));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  build(process.argv[2]).then(() => console.log('build: ok')).catch(e => { console.error(e); process.exit(1); });
}
