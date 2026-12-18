export type SurfaceMode = "receipt" | "compact";

export const colorTokens = {
  paper: {
    canvas: "#0D0E14",
    surface: "#151720",
    surfaceElevated: "#1E212E",
    perforation: "#454C63",
    border: "#2D3244",
    inkPrimary: "#F4F6FA",
    inkSecondary: "#B8C0D4",
    inkMuted: "#96A0B8",
  },
  compact: {
    canvas: "#101219",
    surface: "#181B25",
    surfaceElevated: "#222634",
    perforation: "#4A526B",
    border: "#32384C",
    inkPrimary: "#F4F6FA",
    inkSecondary: "#BCC4D8",
    inkMuted: "#9BA5BD",
  },
  receiptSheet: {
    surface: "#FAFBFD",
    elevated: "#F1F3F7",
    border: "#C9D0DC",
    perforation: "#272B38",
    inkPrimary: "#11131A",
    inkSecondary: "#3B4254",
    inkMuted: "#525B6E",
  },
  broadcast: {
    red: "#E10600",
    redButton: "#C90500",
    redHover: "#A80400",
    redInkDark: "#FF6B6B",
    purple: "#C084FC",
    purplePaper: "#6D28D9",
    greenDark: "#4ADE80",
    amberDark: "#FBBF24",
  },
  status: {
    verifiedInk: "#0B5E36",
    verifiedSurface: "#E9F8F0",
    verifiedBorder: "#86DFB2",
    rejectedInk: "#A8121B",
    rejectedSurface: "#FDEEEF",
    rejectedBorder: "#F5A3A8",
    warningInk: "#8A4500",
    warningSurface: "#FFF7E6",
    warningBorder: "#F6C86E",
    accentInk: "#6D28D9",
    accentSurface: "#F3E8FF",
  },
  statusDark: {
    verifiedInk: "#7CE8AE",
    verifiedSurface: "#0E261B",
    verifiedBorder: "#1F7A4D",
    rejectedInk: "#FF8A8A",
    rejectedSurface: "#2C1014",
    rejectedBorder: "#C81E2B",
    warningInk: "#FCD36A",
    warningSurface: "#2A1F0B",
    warningBorder: "#B4690E",
  },
} as const;

export const typographyTokens = {
  fontFamily: {
    sans: '"Titillium Web", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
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
    fast: "130ms",
    normal: "240ms",
    printLine: "120ms",
    stampDrop: "320ms",
    tearPin: "300ms",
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
