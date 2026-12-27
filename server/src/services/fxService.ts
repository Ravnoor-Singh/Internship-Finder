import { http as defaultHttp, type HttpClient } from '../utils/http.js';
import { logger } from '../utils/logger.js';

/**
 * Exchange rates from the European Central Bank (via frankfurter.dev), with
 * open.er-api.com as a fallback. If no reliable rate is available we return
 * undefined and never compare amounts in different currencies.
 */
let rates: { base: 'USD'; at: number; values: Record<string, number>; source: string } | null = null;
const TTL = 12 * 3600 * 1000;

export async function loadRates(http: HttpClient = defaultHttp): Promise<typeof rates> {
  if (rates && Date.now() - rates.at < TTL) return rates;
  try {
    const d = await http.getJson<{ rates: Record<string, number> }>('https://api.frankfurter.dev/v1/latest?base=USD', { timeoutMs: 10000, cacheTtlSec: TTL / 1000 });
    rates = { base: 'USD', at: Date.now(), values: { USD: 1, ...d.rates }, source: 'ECB (frankfurter.dev)' };
  } catch {
    try {
      const d = await http.getJson<{ result: string; rates: Record<string, number> }>('https://open.er-api.com/v6/latest/USD', { timeoutMs: 10000, cacheTtlSec: TTL / 1000 });
      if (d.result !== 'success') throw new Error('bad response');
      rates = { base: 'USD', at: Date.now(), values: d.rates, source: 'open.er-api.com' };
    } catch (err) {
      logger.warn('Exchange rates unavailable; cross-currency stipends will not be compared', (err as Error).message);
    }
  }
  return rates;
}

export function convertSync(amount: number, from: string, to: string): number | undefined {
  if (from === to) return amount;
  if (!rates) return undefined;
  const a = rates.values[from];
  const b = rates.values[to];
  if (!a || !b) return undefined;
  return (amount / a) * b;
}

export function fxInfo() {
  return rates ? { source: rates.source, fetchedAt: new Date(rates.at) } : null;
}

/** For tests. */
export function setRatesForTest(values: Record<string, number> | null) {
  rates = values ? { base: 'USD', at: Date.now(), values, source: 'test' } : null;
}
