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
 * (`receipt` for F1 Pit-Wall editorial console, `compact` for dense timing tables).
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

    "--rc-sheet-surface": colorTokens.receiptSheet.surface,
    "--rc-sheet-elevated": colorTokens.receiptSheet.elevated,
    "--rc-sheet-border": colorTokens.receiptSheet.border,
    "--rc-sheet-perforation": colorTokens.receiptSheet.perforation,
    "--rc-sheet-ink-primary": colorTokens.receiptSheet.inkPrimary,
    "--rc-sheet-ink-secondary": colorTokens.receiptSheet.inkSecondary,
    "--rc-sheet-ink-muted": colorTokens.receiptSheet.inkMuted,

    "--rc-f1-red": colorTokens.broadcast.red,
    "--rc-f1-red-btn": colorTokens.broadcast.redButton,
    "--rc-f1-red-hover": colorTokens.broadcast.redHover,
    "--rc-f1-red-ink": colorTokens.broadcast.redInkDark,
    "--rc-f1-purple": colorTokens.broadcast.purple,
    "--rc-f1-purple-paper": colorTokens.broadcast.purplePaper,
    "--rc-f1-green": colorTokens.broadcast.greenDark,
    "--rc-f1-amber": colorTokens.broadcast.amberDark,

    "--rc-status-verified-ink": colorTokens.status.verifiedInk,
    "--rc-status-verified-bg": colorTokens.status.verifiedSurface,
    "--rc-status-verified-border": colorTokens.status.verifiedBorder,
    "--rc-status-rejected-ink": colorTokens.status.rejectedInk,
    "--rc-status-rejected-bg": colorTokens.status.rejectedSurface,
    "--rc-status-rejected-border": colorTokens.status.rejectedBorder,
    "--rc-status-warning-ink": colorTokens.status.warningInk,
    "--rc-status-warning-bg": colorTokens.status.warningSurface,
    "--rc-status-warning-border": colorTokens.status.warningBorder,

    "--rc-dark-verified-ink": colorTokens.statusDark.verifiedInk,
    "--rc-dark-verified-bg": colorTokens.statusDark.verifiedSurface,
    "--rc-dark-verified-border": colorTokens.statusDark.verifiedBorder,
    "--rc-dark-rejected-ink": colorTokens.statusDark.rejectedInk,
    "--rc-dark-rejected-bg": colorTokens.statusDark.rejectedSurface,
    "--rc-dark-rejected-border": colorTokens.statusDark.rejectedBorder,
    "--rc-dark-warning-ink": colorTokens.statusDark.warningInk,
    "--rc-dark-warning-bg": colorTokens.statusDark.warningSurface,
    "--rc-dark-warning-border": colorTokens.statusDark.warningBorder,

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
    "--rc-ease-paper": motionTokens.easing.paperSlide,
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
