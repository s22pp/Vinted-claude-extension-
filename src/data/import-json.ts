import type { Category, Condition, ItemStatus } from '@/domain/entities';
import { isUnknownBrand } from '@/intelligence/normalize';
import { BACKUP_FORMAT } from './backup';
import { categoryFrom, conditionFrom, parseDate } from './import-csv';

/*
 * An inventory file in JSON, through the same « Importer » as the CSV: a list of articles
 * `[{ "title": "…", "id"?: "…", "sku"?: "…", "costCents"?: 1250, … }]`. The whole file is checked before anything is
 * written: one bad element and nothing is imported, the message names it. Fields ERA does not know are ignored.
 * The merge into the stock (one transaction, a known cost never replaced) is EraRepository.mergeInventory.
 */

export const JSON_IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const JSON_IMPORT_MAX_ROWS = 10_000;
export const JSON_TITLE_MAX = 500;
/** Other texts (brand, size…) and keys: long enough for any real value, short enough to refuse a pasted blob. */
const TEXT_MAX = 500;
const KEY_MAX = 200;

/** One validated element of the file. null = not given (unknown, never 0, never guessed). */
export interface JsonInventoryRow {
  /** Position in the file (0-based). */
  index: number;
  id: string | null;
  sku: string | null;
  title: string;
  costCents: number | null;
  brand: string | null;
  model: string | null;
  /** As the CSV maps it: ERA's code, else the words of the category and the title, else OTHER. */
  category: Category;
  /** The file gave one of ERA's category codes (else the category is inferred). */
  categoryGiven: boolean;
  size: string | null;
  condition: Condition | null;
  purchaseDate: number | null;
  purchaseSource: string | null;
  /**
   * A spreadsheet (import-csv) also says how the article is listed. Used only when the article is CREATED: a matched
   * article keeps its listing as ERA knows it (the Vinted import observes it; a file never overwrites it).
   */
  listing?: { priceCents: number | null; listedAt: number | null; views: number | null; favorites: number | null; url: string | null; status: ItemStatus | null };
}

export type JsonRowProblem =
  | 'NOT_OBJECT'
  | 'TITLE_MISSING'
  | 'TITLE_TOO_LONG'
  | 'ID_INVALID'
  | 'SKU_INVALID'
  | 'ID_DUPLICATE'
  | 'SKU_DUPLICATE'
  | 'COST_INVALID'
  | 'TEXT_INVALID'
  | 'DATE_INVALID';

export type JsonImportError =
  | { code: 'TOO_BIG' | 'NOT_JSON' | 'BACKUP' | 'NOT_LIST' | 'EMPTY' }
  | { code: 'TOO_MANY'; rows: number }
  /** `first`: the element that already used this id / sku (0-based). */
  | { code: 'ROW'; index: number; problem: JsonRowProblem; field?: string; first?: number };

export type JsonImportParse = { ok: true; rows: JsonInventoryRow[] } | { ok: false; error: JsonImportError };

/** UTF-8 size of a text, without encoding it when its length already decides. */
function tooBig(text: string): boolean {
  // A UTF-16 unit is 1 to 3 bytes in UTF-8 (a surrogate pair, 4 for 2).
  if (text.length > JSON_IMPORT_MAX_BYTES) return true;
  if (text.length * 3 <= JSON_IMPORT_MAX_BYTES) return false;
  return new TextEncoder().encode(text).length > JSON_IMPORT_MAX_BYTES;
}

type Problem = { problem: JsonRowProblem; field?: string; first?: number };

/** An optional text: absent / null / blank = null; anything but a string (or too long) is refused. */
function optText(o: Record<string, unknown>, field: string): string | null | Problem {
  const v = o[field];
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') return { problem: 'TEXT_INVALID', field };
  const s = v.trim();
  if (s.length > TEXT_MAX) return { problem: 'TEXT_INVALID', field };
  return s || null;
}

const isProblem = (v: unknown): v is Problem => typeof v === 'object' && v !== null && 'problem' in v;

function optKey(o: Record<string, unknown>, field: 'id' | 'sku'): string | null | Problem {
  const v = o[field];
  if (v === undefined || v === null) return null;
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > KEY_MAX) return { problem: field === 'id' ? 'ID_INVALID' : 'SKU_INVALID' };
  return s;
}

function readRow(raw: unknown, index: number, ids: Map<string, number>, skus: Map<string, number>): JsonInventoryRow | Problem {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { problem: 'NOT_OBJECT' };
  const o = raw as Record<string, unknown>;
  const title = typeof o.title === 'string' ? o.title.trim() : '';
  if (!title) return { problem: 'TITLE_MISSING' };
  if (title.length > JSON_TITLE_MAX) return { problem: 'TITLE_TOO_LONG' };
  const id = optKey(o, 'id');
  if (isProblem(id)) return id;
  if (id !== null && ids.has(id)) return { problem: 'ID_DUPLICATE', first: ids.get(id)! };
  const sku = optKey(o, 'sku');
  if (isProblem(sku)) return sku;
  const skuKey = sku?.toUpperCase() ?? null;
  if (skuKey !== null && skus.has(skuKey)) return { problem: 'SKU_DUPLICATE', first: skus.get(skuKey)! };
  const cost = o.costCents;
  if (cost !== undefined && cost !== null && !(typeof cost === 'number' && Number.isSafeInteger(cost) && cost >= 0)) return { problem: 'COST_INVALID' };
  const texts: Record<string, string | null> = {};
  for (const f of ['brand', 'model', 'category', 'size', 'condition', 'purchaseSource']) {
    const v = optText(o, f);
    if (isProblem(v)) return v;
    texts[f] = v;
  }
  let purchaseDate: number | null = null;
  const d = o.purchaseDate;
  if (d !== undefined && d !== null) {
    purchaseDate = typeof d === 'string' ? parseDate(d) : typeof d === 'number' ? d : NaN;
    // A date written but unreadable is refused (never dropped silently); ERA stores timestamps from 1970.
    if ((typeof d === 'string' && d.trim() && purchaseDate === null) || (purchaseDate !== null && !(Number.isSafeInteger(purchaseDate) && purchaseDate >= 0))) return { problem: 'DATE_INVALID' };
  }
  if (id !== null) ids.set(id, index);
  if (skuKey !== null) skus.set(skuKey, index);
  const categoryRaw = texts.category ?? '';
  const category = categoryFrom(categoryRaw, title);
  return {
    index,
    id,
    sku,
    title,
    costCents: typeof cost === 'number' ? cost : null,
    // « Inconnue », « Sans marque »…: not a brand, nothing to fill with.
    brand: texts.brand && !isUnknownBrand(texts.brand) ? texts.brand : null,
    model: texts.model ?? null,
    category,
    categoryGiven: category === categoryRaw.toUpperCase(),
    size: texts.size ?? null,
    condition: texts.condition ? conditionFrom(texts.condition) : null,
    purchaseDate,
    purchaseSource: texts.purchaseSource ?? null,
  };
}

/** Reads and checks a whole inventory file: every element valid, or the first bad one named — never a part. */
export function parseInventoryJson(text: string): JsonImportParse {
  if (tooBig(text)) return { ok: false, error: { code: 'TOO_BIG' } };
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return { ok: false, error: { code: 'NOT_JSON' } };
  }
  if (!Array.isArray(j)) {
    const backup = typeof j === 'object' && j !== null && (j as { format?: unknown }).format === BACKUP_FORMAT;
    return { ok: false, error: { code: backup ? 'BACKUP' : 'NOT_LIST' } };
  }
  if (j.length === 0) return { ok: false, error: { code: 'EMPTY' } };
  if (j.length > JSON_IMPORT_MAX_ROWS) return { ok: false, error: { code: 'TOO_MANY', rows: j.length } };
  const ids = new Map<string, number>();
  const skus = new Map<string, number>();
  const rows: JsonInventoryRow[] = [];
  for (const [index, raw] of j.entries()) {
    const r = readRow(raw, index, ids, skus);
    if (isProblem(r)) return { ok: false, error: { code: 'ROW', index, ...r } };
    rows.push(r);
  }
  return { ok: true, rows };
}

type T = (key: string, params?: Record<string, string | number | null | undefined>) => string;

/** The refusal in the seller's words (fr.ts → import.json). */
export function jsonImportMessage(e: JsonImportError, t: T): string {
  // (`max` would be read as money by t: see MONEY_KEYS.)
  if (e.code === 'TOO_MANY') return t('import.json.TOO_MANY', { n: e.rows, limit: JSON_IMPORT_MAX_ROWS });
  if (e.code !== 'ROW') return t(`import.json.${e.code}`);
  const problem = t(`import.json.problem.${e.problem}`, { field: e.field, first: e.first === undefined ? undefined : e.first + 1 });
  return t('import.json.row', { n: e.index + 1, index: e.index, problem });
}

/** The file picked is read as JSON (else as CSV, as before). */
export const isJsonFile = (f: { name: string; type: string }) => /\.json$/i.test(f.name) || f.type === 'application/json';
