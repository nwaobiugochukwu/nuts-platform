/**
 * Where the nightly stock ledger check leaves its result, so the programs Prometheus scrapes (api and
 * events) can report it: the check itself runs in the workflows program, which is not scraped for these.
 */
export const STOCK_LEDGER_CHECK_KEY = 'inventory:ledger-check';

export interface StockLedgerCheckSummary {
  mismatches: number;
  /** Unix seconds when the check finished. */
  checkedAt: number;
}
