// Daily Hervy price review.
// Asks the app for the full brand list at every store, compares it with the
// snapshot saved by the previous run, and writes reports/latest.json.

import fs from 'node:fs';
import path from 'node:path';

const APP = 'https://pc-11beb4c93548b0b3.onrender.com';
const BRAND = process.env.WATCH_BRAND || 'hervy';
const SNAPSHOT = 'prices/latest.json';
const REPORT = 'reports/latest.json';
const STORE_AR = { almorshedy: 'المرشدي', hyperone: 'هايبر وان', cairosales: 'كايرو سيلز' };

async function fetchSnapshot() {
  const url = `${APP}/api/watch/snapshot?brand=${encodeURIComponent(BRAND)}`;
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, attempt * 15000));
    }
  }
  throw lastErr;
}

function keyOf(store, item) {
  return `${store}:${item.id}`;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function pct(oldPrice, newPrice) {
  if (!oldPrice || !newPrice || oldPrice === newPrice) return 0;
  return Math.round(((newPrice - oldPrice) / oldPrice) * 1000) / 10;
}

const snapshot = await fetchSnapshot();
const today = new Date().toISOString().slice(0, 10);

const flat = [];
for (const store of snapshot.stores ?? []) {
  for (const item of store.items ?? []) {
    if (!item.id || !item.name) continue;
    flat.push({ store: store.retailerId, ...item });
  }
}

const previous = readJson(SNAPSHOT);
const prevByKey = new Map();
for (const row of previous?.items ?? []) prevByKey.set(keyOf(row.store, row), row);

const changes = [];
const seen = new Set();

for (const row of flat) {
  const key = keyOf(row.store, row);
  seen.add(key);
  const before = prevByKey.get(key);
  if (!before) {
    if (previous) {
      changes.push({
        kind: 'new',
        store: row.store,
        storeAr: STORE_AR[row.store] ?? row.store,
        name: row.name,
        oldPrice: null,
        newPrice: row.price,
        pct: 0,
        inStock: row.inStock,
        url: row.url,
      });
    }
    continue;
  }
  if (typeof before.price === 'number' && typeof row.price === 'number' && before.price !== row.price) {
    changes.push({
      kind: 'price',
      store: row.store,
      storeAr: STORE_AR[row.store] ?? row.store,
      name: row.name,
      oldPrice: before.price,
      newPrice: row.price,
      pct: pct(before.price, row.price),
      inStock: row.inStock,
      url: row.url,
    });
  } else if (before.inStock === true && row.inStock === false) {
    changes.push({
      kind: 'out_of_stock',
      store: row.store,
      storeAr: STORE_AR[row.store] ?? row.store,
      name: row.name,
      oldPrice: before.price ?? null,
      newPrice: row.price ?? null,
      pct: 0,
      inStock: false,
      url: row.url,
    });
  }
}

if (previous) {
  for (const row of previous.items ?? []) {
    if (seen.has(keyOf(row.store, row))) continue;
    changes.push({
      kind: 'gone',
      store: row.store,
      storeAr: STORE_AR[row.store] ?? row.store,
      name: row.name,
      oldPrice: row.price ?? null,
      newPrice: null,
      pct: 0,
      inStock: false,
      url: row.url,
    });
  }
}

changes.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));

const report = {
  date: today,
  checkedAt: snapshot.checkedAt ?? new Date().toISOString(),
  brand: BRAND,
  firstRun: !previous,
  totals: {
    products: flat.length,
    byStore: Object.fromEntries(
      (snapshot.stores ?? []).map((s) => [s.retailerId, (s.items ?? []).length])
    ),
    changed: changes.filter((c) => c.kind === 'price').length,
    new: changes.filter((c) => c.kind === 'new').length,
    gone: changes.filter((c) => c.kind === 'gone').length,
    outOfStock: changes.filter((c) => c.kind === 'out_of_stock').length,
  },
  changes,
};

fs.mkdirSync(path.dirname(SNAPSHOT), { recursive: true });
fs.mkdirSync(path.dirname(REPORT), { recursive: true });
fs.writeFileSync(
  SNAPSHOT,
  JSON.stringify({ brand: BRAND, savedAt: new Date().toISOString(), items: flat }, null, 1)
);
fs.writeFileSync(REPORT, JSON.stringify(report, null, 1));
fs.writeFileSync(`reports/${today}.json`, JSON.stringify(report, null, 1));

console.log(
  `checked ${flat.length} products, ${report.totals.changed} price changes, ` +
    `${report.totals.new} new, ${report.totals.gone} gone`
);
