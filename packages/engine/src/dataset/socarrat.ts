import { createPrng } from "./prng.js";
import {
  type CheckoutSessionRow,
  type DeviceType,
  MARKETS,
  type MarketCode,
  PRODUCT_LINES,
  type ProductLine,
} from "./schema.js";

export const DEFAULT_SOCARRAT_SEED = 20260301;

interface MarketProfile {
  readonly dailySessionsBase: number;
  readonly baselineMobileShare: number;
  readonly currentMobileShare: number;
  readonly baselineDesktopCvr: number;
  readonly currentDesktopCvr: number;
  readonly baselineMobileCvr: number;
  readonly currentMobileCvr: number;
}

/**
 * Socarrat & Co. sells Valencian paella pans across 10 EU markets.
 *
 * Germany (DE) intentionally exhibits a genuine Simpson's Paradox between
 * baseline (2026-01-01..2026-01-30) and current (2026-01-31..2026-03-01):
 *   - Desktop CVR rises (profile 46% -> 51%)
 *   - Mobile CVR rises (profile 18% -> 24%)
 *   - Mobile traffic share surges (profile 26% -> 76%) after a social campaign
 *   - As a result, aggregate DE checkout conversion drops sharply.
 *
 * Profile values are generator inputs (before weekday/weekend offsets and
 * sampling noise). Realised values for the default seed are asserted in
 * tests/dataset.test.ts, so this comment can never silently drift from the data.
 */
const MARKET_PROFILES: Record<MarketCode, MarketProfile> = {
  DE: {
    dailySessionsBase: 110,
    baselineMobileShare: 0.26,
    currentMobileShare: 0.76,
    baselineDesktopCvr: 0.46,
    currentDesktopCvr: 0.51,
    baselineMobileCvr: 0.18,
    currentMobileCvr: 0.24,
  },
  ES: {
    dailySessionsBase: 90,
    baselineMobileShare: 0.55,
    currentMobileShare: 0.56,
    baselineDesktopCvr: 0.44,
    currentDesktopCvr: 0.45,
    baselineMobileCvr: 0.28,
    currentMobileCvr: 0.29,
  },
  FR: {
    dailySessionsBase: 55,
    baselineMobileShare: 0.48,
    currentMobileShare: 0.5,
    baselineDesktopCvr: 0.4,
    currentDesktopCvr: 0.41,
    baselineMobileCvr: 0.23,
    currentMobileCvr: 0.23,
  },
  IT: {
    dailySessionsBase: 40,
    baselineMobileShare: 0.52,
    currentMobileShare: 0.54,
    baselineDesktopCvr: 0.38,
    currentDesktopCvr: 0.39,
    baselineMobileCvr: 0.21,
    currentMobileCvr: 0.22,
  },
  NL: {
    dailySessionsBase: 32,
    baselineMobileShare: 0.45,
    currentMobileShare: 0.46,
    baselineDesktopCvr: 0.45,
    currentDesktopCvr: 0.44,
    baselineMobileCvr: 0.26,
    currentMobileCvr: 0.26,
  },
  BE: {
    dailySessionsBase: 24,
    baselineMobileShare: 0.46,
    currentMobileShare: 0.48,
    baselineDesktopCvr: 0.42,
    currentDesktopCvr: 0.42,
    baselineMobileCvr: 0.24,
    currentMobileCvr: 0.25,
  },
  AT: {
    dailySessionsBase: 22,
    baselineMobileShare: 0.44,
    currentMobileShare: 0.47,
    baselineDesktopCvr: 0.43,
    currentDesktopCvr: 0.44,
    baselineMobileCvr: 0.23,
    currentMobileCvr: 0.24,
  },
  PT: {
    dailySessionsBase: 18,
    baselineMobileShare: 0.58,
    currentMobileShare: 0.58,
    baselineDesktopCvr: 0.39,
    currentDesktopCvr: 0.4,
    baselineMobileCvr: 0.24,
    currentMobileCvr: 0.25,
  },
  SE: {
    dailySessionsBase: 16,
    baselineMobileShare: 0.42,
    currentMobileShare: 0.43,
    baselineDesktopCvr: 0.47,
    currentDesktopCvr: 0.46,
    baselineMobileCvr: 0.27,
    currentMobileCvr: 0.27,
  },
  PL: {
    dailySessionsBase: 15,
    baselineMobileShare: 0.5,
    currentMobileShare: 0.51,
    baselineDesktopCvr: 0.36,
    currentDesktopCvr: 0.37,
    baselineMobileCvr: 0.19,
    currentMobileCvr: 0.2,
  },
};

const PRODUCT_BASE_PRICE_EUR: Record<ProductLine, number> = {
  polished_steel: 54,
  enameled: 68,
  burner_kit: 149,
  accessories: 29,
};

function formatUtcDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function pickProductLine(rand: () => number): ProductLine {
  const r = rand();
  if (r < 0.38) return PRODUCT_LINES[0];
  if (r < 0.72) return PRODUCT_LINES[1];
  if (r < 0.87) return PRODUCT_LINES[2];
  return PRODUCT_LINES[3];
}

export interface GenerateDatasetOptions {
  readonly seed?: number;
  readonly days?: number;
}

/**
 * Generates the seeded Socarrat & Co. checkout funnel dataset (~25,000+ rows for 60 days).
 * Weekend volume spikes with slightly lower conversion so AVG(daily_rate)
 * naturally diverges from SUM(orders) / SUM(sessions) on real rows.
 */
export function generateSocarratDataset(
  options: GenerateDatasetOptions = {},
): CheckoutSessionRow[] {
  const seed = options.seed ?? DEFAULT_SOCARRAT_SEED;
  const days = options.days ?? 60;
  const rand = createPrng(seed);

  const startEpoch = Date.UTC(2026, 0, 1);
  const rows: CheckoutSessionRow[] = [];
  let seq = 1;

  for (let dayIndex = 0; dayIndex < days; dayIndex++) {
    const date = new Date(startEpoch + dayIndex * 86_400_000);
    const eventDate = formatUtcDate(date);
    const dayOfWeek = date.getUTCDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const isCurrentPeriod = dayIndex >= 30;

    // Weekend volume surges 1.45x; weekdays stay at 0.82x so daily weights vary meaningfully.
    const dayVolumeFactor = isWeekend ? 1.45 : 0.82;
    const weekendCvrOffset = isWeekend ? -0.025 : 0.01;

    for (const market of MARKETS) {
      const profile = MARKET_PROFILES[market];
      const jitter = 0.92 + rand() * 0.16;
      const sessionCount = Math.max(
        1,
        Math.round(profile.dailySessionsBase * dayVolumeFactor * jitter),
      );

      const mobileShare = isCurrentPeriod
        ? profile.currentMobileShare
        : profile.baselineMobileShare;

      for (let i = 0; i < sessionCount; i++) {
        const device: DeviceType = rand() < mobileShare ? "mobile" : "desktop";
        const productLine = pickProductLine(rand);

        const baseCvr =
          device === "desktop"
            ? isCurrentPeriod
              ? profile.currentDesktopCvr
              : profile.baselineDesktopCvr
            : isCurrentPeriod
              ? profile.currentMobileCvr
              : profile.baselineMobileCvr;

        const targetOrderProb = Math.min(0.95, Math.max(0.05, baseCvr + weekendCvrOffset));
        const shippingProb = Math.min(0.97, targetOrderProb + 0.34);
        const paymentProb = Math.min(0.96, targetOrderProb + 0.16);

        const funnelRoll = rand();
        const completedOrder: 0 | 1 = funnelRoll < targetOrderProb ? 1 : 0;
        const reachedPayment: 0 | 1 = completedOrder === 1 || funnelRoll < paymentProb ? 1 : 0;
        const reachedShipping: 0 | 1 = reachedPayment === 1 || funnelRoll < shippingProb ? 1 : 0;

        const orderValue =
          completedOrder === 1
            ? Math.round(PRODUCT_BASE_PRICE_EUR[productLine] * (0.85 + rand() * 0.45) * 100) / 100
            : 0;

        rows.push({
          session_id: `sc_${String(seq++).padStart(6, "0")}`,
          event_date: eventDate,
          market,
          device,
          product_line: productLine,
          reached_cart: 1,
          reached_shipping: reachedShipping,
          reached_payment: reachedPayment,
          completed_order: completedOrder,
          order_value_eur: orderValue,
        });
      }
    }
  }

  return rows;
}
