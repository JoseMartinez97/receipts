import {
  colorTokens,
  motionTokens,
  radiusTokens,
  type SurfaceMode,
  spacingTokens,
  typographyTokens,
} from "./tokens.js";

/**
 * Emits deterministic CSS custom properties for a given surface mode
 * (`receipt` for thermal paper craft, `compact` for dense enterprise tables).
 */
export function buildCssVariables(mode: SurfaceMode): Record<string, string> {
  const palette = mode === "receipt" ? colorTokens.paper : colorTokens.compact;

  return {
    "--rc-bg-canvas": palette.canvas,
    "--rc-bg-surface": palette.surface,
    "--rc-bg-elevated": palette.surfaceElevated,
    "--rc-border-default": palette.border,
    "--rc-border-perforation": palette.perforation,
    "--rc-ink-primary": palette.inkPrimary,
    "--rc-ink-secondary": palette.inkSecondary,
    "--rc-ink-muted": palette.inkMuted,

    "--rc-status-verified-ink": colorTokens.status.verifiedInk,
    "--rc-status-verified-bg": colorTokens.status.verifiedSurface,
    "--rc-status-verified-border": colorTokens.status.verifiedBorder,
    "--rc-status-rejected-ink": colorTokens.status.rejectedInk,
    "--rc-status-rejected-bg": colorTokens.status.rejectedSurface,
    "--rc-status-rejected-border": colorTokens.status.rejectedBorder,
    "--rc-status-warning-ink": colorTokens.status.warningInk,
    "--rc-status-warning-bg": colorTokens.status.warningSurface,
    "--rc-status-warning-border": colorTokens.status.warningBorder,

    "--rc-font-sans": typographyTokens.fontFamily.sans,
    "--rc-font-mono": typographyTokens.fontFamily.mono,
    "--rc-font-tabular": typographyTokens.fontFeatureSettings.tabular,

    "--rc-radius-sm": radiusTokens.sm,
    "--rc-radius-md": radiusTokens.md,
    "--rc-radius-lg": radiusTokens.lg,

    "--rc-space-2": spacingTokens[2],
    "--rc-space-3": spacingTokens[3],
    "--rc-space-4": spacingTokens[4],
    "--rc-space-6": spacingTokens[6],

    "--rc-motion-fast": motionTokens.duration.fast,
    "--rc-motion-normal": motionTokens.duration.normal,
    "--rc-motion-print-line": motionTokens.duration.printLine,
    "--rc-motion-stamp-drop": motionTokens.duration.stampDrop,
    "--rc-motion-tear-pin": motionTokens.duration.tearPin,
    "--rc-ease-standard": motionTokens.easing.standard,
    "--rc-ease-stamp": motionTokens.easing.stampImpact,
  };
}

/**
 * Generates a full stylesheet string including `prefers-reduced-motion` overrides.
 */
export function buildThemeStylesheet(): string {
  const formatVars = (vars: Record<string, string>) =>
    Object.entries(vars)
      .map(([key, value]) => `  ${key}: ${value};`)
      .join("\n");

  const receiptVars = formatVars(buildCssVariables("receipt"));
  const compactVars = formatVars(buildCssVariables("compact"));

  return [
    `:root, [data-surface="receipt"] {\n${receiptVars}\n}`,
    `[data-surface="compact"] {\n${compactVars}\n}`,
    `@media (prefers-reduced-motion: reduce) {\n  :root {\n    --rc-motion-fast: 0ms;\n    --rc-motion-normal: 0ms;\n    --rc-motion-print-line: 0ms;\n    --rc-motion-stamp-drop: 0ms;\n    --rc-motion-tear-pin: 0ms;\n  }\n}`,
  ].join("\n\n");
}
