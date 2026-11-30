import { CATEGORIES, CONDITIONS, type Category, type Condition, type ItemStatus } from '@/domain/entities';
import { parseMoneyInput } from '@/domain/money';
import { categoriesInTitle, normalizeText } from '@/intelligence/normalize';
import type { JsonInventoryRow } from './import-json';

/** Minimal RFC-4180 CSV parser; auto-detects `;` (French Excel) vs `,`. */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const HEADERS: Record<string, string[]> = {
  title: ['titre', 'title', 'article', 'nom'],
  brand: ['marque', 'brand'],
  model: ['modele', 'model', 'ligne'],
  category: ['categorie', 'category', 'type'],
  size: ['taille', 'size'],
  condition: ['etat', 'condition', 'state'],
  purchasePrice: ['prix achat', 'prix_achat', 'achat', 'cout', 'purchase price', 'cost'],
  purchaseDate: ['date achat', 'date_achat', 'purchase date'],
  purchaseSource: ['source', 'source achat', 'source_achat'],
  price: ['prix', 'price', 'prix vente', 'prix affiche'],
  views: ['vues', 'views'],
  favorites: ['favoris', 'favorites', 'likes'],
  listedAt: ['date publication', 'date_publication', 'publie le', 'listed at'],
  status: ['statut', 'status', 'etat annonce'],
  url: ['url', 'lien', 'link'],
  sku: ['sku', 'reference', 'ref'],
};

const CONDITION_WORDS: [RegExp, Condition][] = [
  [/neuf avec|with tags|nwt/, 'NEW_WITH_TAGS'],
  [/neuf|new/, 'NEW_WITHOUT_TAGS'],
  [/tres bon|very good/, 'VERY_GOOD'],
  [/bon|good/, 'GOOD'],
  [/satisf/, 'SATISFACTORY'],
];

/** A category as written in a file: ERA's own code, else the words of the category and the title, else OTHER. */
export function categoryFrom(raw: string, title: string): Category {
  const catRaw = raw.toUpperCase();
  return (CATEGORIES as readonly string[]).includes(catRaw) ? (catRaw as Category) : (categoriesInTitle(normalizeText(`${catRaw} ${title}`))[0] ?? 'OTHER');
}

/** A condition as written in a file: ERA's own code or Vinted's words; anything else stays unknown. */
export function conditionFrom(raw: string): Condition | null {
  const up = raw.toUpperCase();
  return (CONDITIONS as readonly string[]).includes(up) ? (up as Condition) : (CONDITION_WORDS.find(([re]) => re.test(normalizeText(raw)))?.[1] ?? null);
}

/** "12/03/2024", "12.03.24", or anything Date.parse reads; empty or unreadable = null. */
export function parseDate(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const fr = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (fr) {
    const y = Number(fr[3]!.length === 2 ? `20${fr[3]}` : fr[3]);
    return new Date(y, Number(fr[2]) - 1, Number(fr[1])).getTime();
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

function parseIntOrNull(raw: string): number | null {
  const n = Number.parseInt(raw.replace(/\s/g, ''), 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

const STATUS_WORDS: [RegExp, ItemStatus][] = [
  [/vendu|sold/, 'SOLD'],
  [/reserv/, 'RESERVED'],
  [/masqu|hidden/, 'HIDDEN'],
  [/brouillon|draft|non poste/, 'DRAFT'],
  [/en ligne|poste|actif|active|listed/, 'LISTED'],
];

export interface CsvItem {
  title: string;
  brand: string;
  model: string | null;
  category: Category;
  gender: null;
  size: string | null;
  condition: Condition | null;
  purchasePriceCents: number | null;
  purchaseDate: number | null;
  purchaseSource: string | null;
  priceCents: number | null;
  listedAt: number | null;
  views: number | null;
  favorites: number | null;
  url: string | null;
  status: ItemStatus | null;
  /** ERA's reference (« E1C4G ») when the sheet has a column for it. */
  sku: string | null;
  /** The sheet gave one of ERA's category codes (else the category is inferred from its words and the title). */
  categoryGiven: boolean;
}

export function mapCsv(rows: string[][]): { items: CsvItem[]; skipped: number } {
  const [head, ...body] = rows;
  if (!head) return { items: [], skipped: 0 };
  const idx: Partial<Record<keyof typeof HEADERS, number>> = {};
  head.forEach((h, i) => {
    const n = normalizeText(h).replace(/_/g, ' ');
    for (const [key, aliases] of Object.entries(HEADERS)) {
      if (idx[key as keyof typeof HEADERS] === undefined && aliases.some((a) => normalizeText(a) === n)) idx[key as keyof typeof HEADERS] = i;
    }
  });
  const get = (r: string[], k: keyof typeof HEADERS) => (idx[k] === undefined ? '' : (r[idx[k]!] ?? '').trim());
  const items: CsvItem[] = [];
  let skipped = 0;
  for (const r of body) {
    const title = get(r, 'title');
    const brand = get(r, 'brand');
    if (!title || !brand) {
      skipped++;
      continue;
    }
    const categoryRaw = get(r, 'category');
    const category = categoryFrom(categoryRaw, title);
    const condition = conditionFrom(get(r, 'condition'));
    const money = (k: keyof typeof HEADERS) => {
      const v = parseMoneyInput(get(r, k));
      return v === undefined ? null : v;
    };
    items.push({
      title,
      brand,
      model: get(r, 'model') || null,
      category,
      gender: null,
      size: get(r, 'size') || null,
      condition,
      purchasePriceCents: money('purchasePrice'),
      purchaseDate: parseDate(get(r, 'purchaseDate')),
      purchaseSource: get(r, 'purchaseSource') || null,
      priceCents: money('price'),
      listedAt: parseDate(get(r, 'listedAt')),
      views: parseIntOrNull(get(r, 'views')),
      favorites: parseIntOrNull(get(r, 'favorites')),
      url: get(r, 'url') || null,
      status: STATUS_WORDS.find(([re]) => re.test(normalizeText(get(r, 'status'))))?.[1] ?? null,
      sku: get(r, 'sku').toUpperCase() || null,
      categoryGiven: category === categoryRaw.toUpperCase(),
    });
  }
  return { items, skipped };
}

/**
 * The sheet's lines as inventory rows for `EraRepository.mergeInventory`: the same merge as a JSON inventory (one
 * transaction, matched by reference then title, a known cost never replaced), so importing the same sheet twice adds
 * nothing. The listing columns only shape an article the merge creates.
 */
export function csvInventoryRows(items: readonly CsvItem[]): JsonInventoryRow[] {
  return items.map((it, index) => ({
    index,
    id: null,
    sku: it.sku,
    title: it.title,
    costCents: it.purchasePriceCents,
    brand: it.brand,
    model: it.model,
    category: it.category,
    categoryGiven: it.categoryGiven,
    size: it.size,
    condition: it.condition,
    purchaseDate: it.purchaseDate,
    purchaseSource: it.purchaseSource,
    listing: { priceCents: it.priceCents, listedAt: it.listedAt, views: it.views, favorites: it.favorites, url: it.url, status: it.status },
  }));
}
