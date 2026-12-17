export type SurfaceMode = "receipt" | "compact";

export const colorTokens = {
  paper: {
    canvas: "#F3F0EA",
    surface: "#FAF8F4",
    surfaceElevated: "#FFFFFF",
    perforation: "#D7D1C7",
    border: "#E3DDD3",
    inkPrimary: "#161614",
    inkSecondary: "#4A4842",
    inkMuted: "#5C5850",
  },
  compact: {
    canvas: "#F8F9FA",
    surface: "#FFFFFF",
    surfaceElevated: "#F1F3F5",
    perforation: "#DEE2E6",
    border: "#E5E7EB",
    inkPrimary: "#111827",
    inkSecondary: "#4B5563",
    inkMuted: "#525866",
  },
  status: {
    verifiedInk: "#0F5C38",
    verifiedSurface: "#ECFDF3",
    verifiedBorder: "#A7F3D0",
    rejectedInk: "#9E1C13",
    rejectedSurface: "#FEF3F2",
    rejectedBorder: "#FECDCA",
    warningInk: "#9A3B06",
    warningSurface: "#FFFAEB",
    warningBorder: "#FEDF89",
    accentInk: "#1D4ED8",
    accentSurface: "#EFF6FF",
  },
} as const;

export const typographyTokens = {
  fontFamily: {
    sans: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    mono: '"JetBrains Mono", "IBM Plex Mono", ui-monospace, SFMono-Regular, monospace',
  },
  fontSize: {
    xs: "0.75rem",
    sm: "0.8125rem",
    base: "0.875rem",
    md: "1rem",
    lg: "1.125rem",
    xl: "1.375rem",
  },
  lineHeight: {
    tight: "1.2",
    normal: "1.45",
    receipt: "1.55",
  },
  fontFeatureSettings: {
    tabular: '"tnum" 1, "zero" 1',
  },
} as const;

export const spacingTokens = {
  1: "0.25rem",
  2: "0.5rem",
  3: "0.75rem",
  4: "1rem",
  5: "1.25rem",
  6: "1.5rem",
  8: "2rem",
  10: "2.5rem",
  12: "3rem",
} as const;

export const radiusTokens = {
  none: "0px",
  sm: "4px",
  md: "8px",
  lg: "12px",
  full: "9999px",
} as const;

export const motionTokens = {
  duration: {
    instant: "0ms",
    fast: "120ms",
    normal: "220ms",
    printLine: "90ms",
    stampDrop: "260ms",
    tearPin: "280ms",
  },
  easing: {
    standard: "cubic-bezier(0.2, 0, 0, 1)",
    stampImpact: "cubic-bezier(0.22, 1.32, 0.36, 1)",
    paperSlide: "cubic-bezier(0.16, 1, 0.3, 1)",
  },
} as const;

export const tokens = {
  color: colorTokens,
  typography: typographyTokens,
  spacing: spacingTokens,
  radius: radiusTokens,
  motion: motionTokens,
} as const;

export type DesignTokens = typeof tokens;
