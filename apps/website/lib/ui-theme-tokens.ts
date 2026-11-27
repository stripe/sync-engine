// Shared timing/color invariants used across TS and globals.css.
// Keep these values aligned with the matching CSS custom properties.
export const UI_COLORS = {
  accent: "#635BFF",
  accentHover: "#5650E6",
  accentSoft: "#cdc9ff",
  accentDeep: "#2a276b",
  dbIndicator: "#837dff",
  dbIndicatorDim: "#5a54a5",
} as const

export const UI_TIMINGS = {
  copyFeedbackMs: 1100,
  enterHintMs: 620,
  openMorphMs: 620,
  closeMorphMs: 520,
  backdropFadeMs: 420,
} as const
