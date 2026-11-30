import { useState } from 'react';
import { CATEGORIES, CONDITIONS, type Category, type Condition, type Gender } from '@/domain/entities';
import { parseMoneyInput } from '@/domain/money';
// The file parsers load when a file is picked, not with the dashboard (its first load stays under its budget).
const parsers = () => Promise.all([import('@/data/import-csv'), import('@/data/import-json')]);
import { type InventoryMergeResult, repo } from '@/data/repo';
import { useI18n } from '@/i18n';
import { Drawer, Modal, useToast } from '@/ui/components/overlays';
import { Button, Field, Input, Select, Stages } from '@/ui/components/primitives';

export function useMoneyField(initial: number | null) {
  const { num } = useI18n();
  const [raw, setRaw] = useState(initial === null ? '' : num(initial / 100, 2));
  const parsed = parseMoneyInput(raw);
  return { raw, setRaw, cents: parsed === undefined ? null : parsed, invalid: parsed === undefined };
}

export function CategorySelect({ value, onChange, id, 'aria-label': ariaLabel }: { value: Category; onChange: (c: Category) => void; id?: string; 'aria-label'?: string }) {
  const { t } = useI18n();
  return <Select id={id} aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value as Category)} options={CATEGORIES.map((c) => ({ value: c, label: t(`category.${c}`) }))} />;
}

export function ConditionSelect({ value, onChange, id, 'aria-label': ariaLabel }: { value: Condition | ''; onChange: (c: Condition | '') => void; id?: string; 'aria-label'?: string }) {
  const { t } = useI18n();
  return (
    <Select
      id={id}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value as Condition | '')}
      options={[{ value: '', label: '—' }, ...CONDITIONS.map((c) => ({ value: c, label: t(`condition.${c}`) }))]}
    />
  );
}

export function AddItemDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [category, setCategory] = useState<Category>('JACKET');
  const [size, setSize] = useState('');
  const [condition, setCondition] = useState<Condition | ''>('VERY_GOOD');
  const cost = useMoneyField(null);
  const price = useMoneyField(null);
  const [date, setDate] = useState('');
  const [storage, setStorage] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [touched, setTouched] = useState(false);
  const valid = title.trim() && brand.trim() && !cost.invalid && !price.invalid;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!valid) return;
    setState('saving');
    await repo.addItem({
      title: title.trim(),
      brand: brand.trim(),
      model: model.trim() || null,
      category,
      gender: 'MEN' as Gender,
      size: size.trim() || null,
      condition: condition || null,
      purchasePriceCents: cost.cents,
      purchaseDate: date ? new Date(date).getTime() : null,
      purchaseSource: null,
      priceCents: price.cents,
      listedAt: null,
      views: null,
      favorites: null,
      url: null,
      storageLocation: storage,
    });
    setState('saved');
    toast('success', t('add.saved'), title);
    setTimeout(() => {
      setState('idle');
      setTitle('');
      setModel('');
      setSize('');
      cost.setRaw('');
      price.setRaw('');
      setStorage('');
      setTouched(false);
      onClose();
    }, 450);
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={t('add.title')}
      footer={
        <>
          <Button variant="ghost" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="add-item" loading={state === 'saving'} icon={state === 'saved' ? 'check' : 'plus'}>
            {state === 'saving' ? t('add.saving') : state === 'saved' ? t('common.saved') : t('add.submit')}
          </Button>
        </>
      }
    >
      <form id="add-item" className="stack-4" onSubmit={submit} noValidate>
        <Field label={t('buy.fTitle')} htmlFor="f-title" error={touched && !title.trim() ? t('add.required') : null}>
          <Input id="f-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Veste Harrington Ralph Lauren" aria-invalid={touched && !title.trim()} />
        </Field>
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <Field label={t('buy.fBrand')} htmlFor="f-brand" error={touched && !brand.trim() ? t('add.required') : null}>
            <Input id="f-brand" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Ralph Lauren" aria-invalid={touched && !brand.trim()} />
          </Field>
          <Field label={t('buy.fModel')} optional htmlFor="f-model">
            <Input id="f-model" value={model} onChange={(e) => setModel(e.target.value)} placeholder="Harrington" />
          </Field>
          <Field label={t('buy.fCategory')} htmlFor="f-cat">
            <CategorySelect id="f-cat" value={category} onChange={setCategory} />
          </Field>
          <Field label={t('buy.fSize')} optional htmlFor="f-size">
            <Input id="f-size" value={size} onChange={(e) => setSize(e.target.value)} placeholder="M" />
          </Field>
          <Field label={t('buy.fCondition')} htmlFor="f-cond">
            <ConditionSelect id="f-cond" value={condition} onChange={setCondition} />
          </Field>
          <Field label={t('item.field.purchaseDate')} optional htmlFor="f-date">
            <Input id="f-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label={t('item.field.purchasePrice')} optional htmlFor="f-cost" error={cost.invalid ? t('add.invalidAmount') : null}>
            <Input id="f-cost" money value={cost.raw} onChange={(e) => cost.setRaw(e.target.value)} placeholder="—" aria-invalid={cost.invalid} />
          </Field>
          <Field label={t('add.listedPrice')} optional htmlFor="f-price" error={price.invalid ? t('add.invalidAmount') : null}>
            <Input id="f-price" money value={price.raw} onChange={(e) => price.setRaw(e.target.value)} placeholder="—" aria-invalid={price.invalid} />
          </Field>
          <Field label={t('storage.label')} optional htmlFor="f-storage">
            <Input id="f-storage" value={storage} maxLength={40} onChange={(e) => setStorage(e.target.value)} placeholder={t('storage.ph')} />
          </Field>
        </div>
        <p className="t-small t-faint">{t('onboarding.s3Body')}</p>
      </form>
    </Drawer>
  );
}

/**
 * « + Saisir le coût d'achat », in place: one click opens a field already focused, Entrée saves, Échap closes. The
 * figures around it (profit, ROI) follow at once.
 */
export function InlineCost({ itemId }: { itemId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const cost = useMoneyField(null);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="fill-costs" onClick={() => setOpen(true)} data-testid="inline-cost">
        {t('cost.inlineAdd')}
      </button>
    );
  return (
    <form
      className="inline-cost"
      onSubmit={async (e) => {
        e.preventDefault();
        if (cost.invalid || cost.cents === null) return;
        await repo.setPurchasePrice(itemId, cost.cents);
        toast('success', t('common.saved'));
        setOpen(false);
      }}
    >
      <Input
        autoFocus
        money
        aria-label={t('item.field.purchasePrice')}
        value={cost.raw}
        onChange={(e) => cost.setRaw(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        placeholder="18"
        style={{ width: 92, height: 28 }}
        aria-invalid={cost.invalid}
      />
      <span className="t-small t-faint">{t('cost.inlineEnter')}</span>
    </form>
  );
}

export function CostEditor({ itemId, initial, onDone }: { itemId: string; initial: number | null; onDone?: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const cost = useMoneyField(initial);
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cost.invalid) return;
    setState('saving');
    await repo.setPurchasePrice(itemId, cost.cents);
    setState('saved');
    toast('success', t('common.saved'));
    setTimeout(() => {
      setState('idle');
      onDone?.();
    }, 600);
  };
  return (
    <form className="row" onSubmit={save} style={{ alignItems: 'flex-end' }}>
      <Field label={t('item.field.purchasePrice')} htmlFor={`cost-${itemId}`} error={cost.invalid ? t('add.invalidAmount') : null}>
        <Input id={`cost-${itemId}`} money value={cost.raw} onChange={(e) => cost.setRaw(e.target.value)} placeholder="18" style={{ width: 120 }} aria-invalid={cost.invalid} />
      </Field>
      <Button type="submit" variant="primary" loading={state === 'saving'} icon={state === 'saved' ? 'check' : undefined}>
        {state === 'saving' ? t('common.saving') : state === 'saved' ? t('common.saved') : t('item.saveCost')}
      </Button>
    </form>
  );
}

export function SaleModal({ open, onClose, itemId, suggested, date: initialDate = null }: { open: boolean; onClose: () => void; itemId: string; suggested: number | null; date?: number | null }) {
  const { t } = useI18n();
  const toast = useToast();
  const price = useMoneyField(suggested);
  const [date, setDate] = useState(() => new Date(initialDate ?? Date.now()).toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (price.invalid || price.cents === null) return;
    setBusy(true);
    await repo.recordSale(itemId, price.cents, new Date(date).getTime() + 12 * 3600_000);
    setBusy(false);
    toast('success', t('item.sold'));
    onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t('item.recordSale')}>
      <form className="stack-4" onSubmit={submit}>
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <Field label={t('item.salePrice')} htmlFor="sale-price" error={price.invalid ? t('add.invalidAmount') : null}>
            <Input id="sale-price" money value={price.raw} onChange={(e) => price.setRaw(e.target.value)} aria-invalid={price.invalid} />
          </Field>
          <Field label={t('sales.col.date')} htmlFor="sale-date">
            <Input id="sale-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy} icon="check" disabled={price.cents === null}>
            {t('item.confirmSale')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** The same « Importer » for both files: a CSV as before, a JSON inventory merged into the stock (data/import-json). */
export function ImportCsvModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [stage, setStage] = useState<'READING' | 'MATCHING' | 'COMPLETE' | null>(null);
  const [result, setResult] = useState<{ n: number; skipped: number } | null>(null);
  const [merged, setMerged] = useState<InventoryMergeResult | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const refuse = (msg: string) => {
    setStage(null);
    setRefusal(msg);
    toast('error', t('import.json.refused'), msg);
  };
  const onJson = async (f: File, json: Awaited<ReturnType<typeof parsers>>[1]) => {
    // Refused before it is even read: nothing past 10 Mo.
    if (f.size > json.JSON_IMPORT_MAX_BYTES) return refuse(json.jsonImportMessage({ code: 'TOO_BIG' }, t));
    try {
      setStage('READING');
      const text = await f.text();
      setStage('MATCHING');
      const parsed = json.parseInventoryJson(text);
      if (!parsed.ok) return refuse(json.jsonImportMessage(parsed.error, t));
      const r = await repo.mergeInventory(parsed.rows);
      setStage('COMPLETE');
      setMerged(r);
      toast('success', t('import.json.result', { ...r, conflicts: r.conflicts.length }));
    } catch {
      // One transaction: a failure leaves the stock as it was.
      refuse(t('import.json.failed'));
    }
  };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setResult(null);
    setMerged(null);
    setRefusal(null);
    try {
      setStage('READING');
      const [csv, json] = await parsers();
      if (json.isJsonFile(f)) return await onJson(f, json);
      const text = await f.text();
      setStage('MATCHING');
      const { items, skipped } = csv.mapCsv(csv.parseCsv(text));
      // The same merge as a JSON inventory: one transaction, the same sheet twice adds nothing.
      const r = await repo.mergeInventory(csv.csvInventoryRows(items));
      setStage('COMPLETE');
      setResult({ n: items.length, skipped });
      setMerged(r);
      toast('success', t('import.json.result', { ...r, conflicts: r.conflicts.length }));
    } catch {
      setStage(null);
      toast('error', t('import.error'));
    }
  };
  return (
    <Modal
      open={open}
      onClose={() => {
        setStage(null);
        setResult(null);
        setMerged(null);
        setRefusal(null);
        onClose();
      }}
      title={t('import.title')}
    >
      <p className="t-muted t-small">{t('import.body')}</p>
      <p className="t-muted t-small">{t('import.bodyJson')}</p>
      <label className="choice" style={{ justifyContent: 'center' }}>
        <input
          type="file"
          accept=".csv,text/csv,.json,application/json"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            // The same file can be picked again (a re-import changes nothing, and says so).
            e.target.value = '';
            void onFile(f);
          }}
        />
        <span className="btn btn--primary">{t('import.pick')}</span>
      </label>
      {stage && <Stages stages={['READING', 'MATCHING', 'COMPLETE']} current={stage} labelKey={(s) => t(`import.stage${s}`)} />}
      {result && <p className="t-small">{t('import.result', result)}</p>}
      {refusal && (
        <p className="t-small t-neg" role="alert" data-testid="import-refused">
          {t('import.json.refused')} — {refusal}
        </p>
      )}
      {merged && (
        <div className="stack-3" data-testid="import-merged">
          <p className="t-small">{t('import.json.result', { ...merged, conflicts: merged.conflicts.length })}</p>
          {merged.conflicts.length > 0 && (
            <>
              <p className="t-small t-warn">{t('import.json.conflicts', { n: merged.conflicts.length })}</p>
              <ul className="t-small">
                {merged.conflicts.slice(0, 5).map((c) => (
                  <li key={c.itemId}>{t('import.json.conflictLine', { title: c.title, cost: c.keptCents, amount: c.fileCents })}</li>
                ))}
              </ul>
              {merged.conflicts.length > 5 && <p className="t-small t-faint">{t('import.json.more', { n: merged.conflicts.length - 5 })}</p>}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
