/**
 * ERA Shield — the one switch in front of every change ERA could make on Vinted (a message, an offer, a price, a
 * description, a hidden listing, a draft, a photo upload, a repost). Off until the seller turns it on in Réglages →
 * Source marché: reading their own data (import, comparables) never needs it; writing always does.
 *
 * It is checked where each write starts (the service worker's budget for every API call the Vinted tab makes, and the
 * edit-form runs that use Vinted's own page), so no path can write around it. Kept in storage.local: the service
 * worker, the dashboard and the Vinted tab all read the same value.
 */
export const WRITE_GATE_KEY = 'eraVintedWrites';
export type WriteGate = 'ON' | 'OFF';

/** Anything but a read is a write: GET (and a missing method) reads; POST, PUT, PATCH, DELETE write. */
export const isWriteMethod = (method: string | undefined): boolean => !!method && method.toUpperCase() !== 'GET';

/** Whether a call goes through: a read always; a write only when the seller has turned writes on. */
export const gateAllows = (method: string | undefined, gate: unknown): boolean => !isWriteMethod(method) || gate === 'ON';

export async function writeGate(): Promise<WriteGate> {
  const stored = (await browser.storage.local.get(WRITE_GATE_KEY)) as Record<string, unknown>;
  return stored[WRITE_GATE_KEY] === 'ON' ? 'ON' : 'OFF';
}

export async function setWriteGate(gate: WriteGate): Promise<void> {
  await browser.storage.local.set({ [WRITE_GATE_KEY]: gate });
}

export const WRITES_OFF_DETAIL = 'actions sur Vinted désactivées (Réglages → Source marché)';
