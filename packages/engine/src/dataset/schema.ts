export const MARKETS = ["ES", "DE", "FR", "IT", "NL", "BE", "AT", "PT", "SE", "PL"] as const;
export type MarketCode = (typeof MARKETS)[number];

export const DEVICES = ["desktop", "mobile"] as const;
export type DeviceType = (typeof DEVICES)[number];

export const PRODUCT_LINES = ["polished_steel", "enameled", "burner_kit", "accessories"] as const;
export type ProductLine = (typeof PRODUCT_LINES)[number];

export interface CheckoutSessionRow {
  readonly session_id: string;
  readonly event_date: string; // YYYY-MM-DD
  readonly market: MarketCode;
  readonly device: DeviceType;
  readonly product_line: ProductLine;
  readonly reached_cart: 1;
  readonly reached_shipping: 0 | 1;
  readonly reached_payment: 0 | 1;
  readonly completed_order: 0 | 1;
  readonly order_value_eur: number;
}

export const DATASET_WINDOWS = {
  baseline: { start: "2026-01-01", end: "2026-01-30" },
  current: { start: "2026-01-31", end: "2026-03-01" },
} as const;
