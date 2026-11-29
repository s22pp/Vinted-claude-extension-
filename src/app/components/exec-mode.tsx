import { useEffect, useState } from 'react';
import { DEFAULT_EXEC_MODE, EXEC_MODE_KEY, type ExecMode, isExecMode } from '@/data/budget-plan';
import { WRITE_GATE_KEY, type WriteGate, setWriteGate, writeGate } from '@/data/write-gate';
import { useI18n } from '@/i18n';
import { Segmented } from '@/ui/components/primitives';

/** The seller's execution mode (storage.local, shared with the worker), followed live. */
export function useExecMode(): ExecMode {
  const [mode, setMode] = useState<ExecMode>(DEFAULT_EXEC_MODE);
  useEffect(() => {
    let alive = true;
    const read = () =>
      void browser.storage.local
        .get(EXEC_MODE_KEY)
        .then((v) => alive && setMode(isExecMode(v[EXEC_MODE_KEY]) ? v[EXEC_MODE_KEY] : DEFAULT_EXEC_MODE))
        .catch(() => undefined);
    read();
    const on = (changes: Record<string, unknown>, area: string) => area === 'local' && EXEC_MODE_KEY in changes && read();
    browser.storage.onChanged.addListener(on);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(on);
    };
  }, []);
  return mode;
}

const MODES: readonly ExecMode[] = ['DIRECT', 'PRUDENT'];

/** Réglages: Direct (no local cap, the default) or Prudent (the measured limits), one click. */
export function ExecModeSwitch() {
  const { t } = useI18n();
  const mode = useExecMode();
  return (
    <div className="stack-2" data-testid="exec-mode">
      <p className="t-small" data-testid="exec-mode-line">
        {t('vinted.modeLine', { mode: mode === 'DIRECT' ? `${t('vinted.modeDIRECT')} sans limite locale` : t('vinted.modePRUDENT') })}
      </p>
      <div>
        <Segmented<ExecMode> label={t('vinted.mode')} value={mode} options={MODES.map((m) => ({ value: m, label: t(`vinted.mode${m}`) }))} onChange={(m) => void browser.storage.local.set({ [EXEC_MODE_KEY]: m })} />
      </div>
      <p className="t-small t-faint">{t(`vinted.mode${mode}_hint`)}</p>
    </div>
  );
}

/** ERA Shield's switch, followed live (storage.local, shared with the worker and the Vinted tab). */
export function useWriteGate(): WriteGate | null {
  const [gate, setGate] = useState<WriteGate | null>(null);
  useEffect(() => {
    let alive = true;
    const read = () => void writeGate().then((g) => alive && setGate(g)).catch(() => undefined);
    read();
    const on = (changes: Record<string, unknown>, area: string) => area === 'local' && WRITE_GATE_KEY in changes && read();
    browser.storage.onChanged.addListener(on);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(on);
    };
  }, []);
  return gate;
}

/**
 * Réglages → Source marché: « Actions sur Vinted ». Off, ERA only reads (import, comparables) and prepares; nothing is
 * sent to Vinted. On, the actions the seller starts or schedules (messages, offers, prices, drafts, labels, reposts)
 * are sent, each through the call budget and its read-back.
 */
export function WriteGateSwitch() {
  const { t } = useI18n();
  const gate = useWriteGate();
  if (gate === null) return null;
  return (
    <label htmlFor="write-gate" className="row" style={{ gap: 10, alignItems: 'flex-start', cursor: 'pointer' }} data-testid="write-gate">
      <input id="write-gate" type="checkbox" role="switch" className="checkbox" checked={gate === 'ON'} onChange={(e) => void setWriteGate(e.target.checked ? 'ON' : 'OFF')} style={{ marginTop: 2 }} />
      <span className="stack" style={{ gap: 2 }}>
        <span className="t-small" style={{ fontWeight: 600 }}>
          {t('shield.title')} · {gate === 'ON' ? t('shield.on') : t('shield.off')}
        </span>
        <span className="t-small t-faint">{gate === 'ON' ? t('shield.onHint') : t('shield.offHint')}</span>
      </span>
    </label>
  );
}
