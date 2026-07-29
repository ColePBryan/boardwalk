import type { Box } from '../../lib/types'

export interface InferenceResult {
  body: Box
  inferred_colors: string[]
  corrected_colors: string[]
  inferred_value: string | null
  band_boxes: (Box & { class: string })[]
}

export interface BatchItem {
  type: string
  metadata: string
  frame: string // full-res JPEG data URL
  value?: string
  bands?: string[]
  inferred_bands?: string[]
  band_boxes?: unknown
  color?: string
  subtype?: string
  notes?: string
}

export const COLOR_MODES: Record<string, { label: string; filter: string }> = {
  normal: { label: 'Normal', filter: 'none' },
  saturate: { label: 'High Saturation', filter: 'saturate(3)' },
  contrast: { label: 'High Contrast', filter: 'contrast(2) saturate(1.5)' },
  grayscale: { label: 'Grayscale', filter: 'grayscale(1)' },
  hue90: { label: 'Hue +90°', filter: 'hue-rotate(90deg)' },
  hue180: { label: 'Hue +180°', filter: 'hue-rotate(180deg)' },
  warm: { label: 'Warm Shift', filter: 'sepia(0.6) saturate(2)' },
  invert: { label: 'Inverted', filter: 'invert(1)' },
}

export const INFER_WIDTH = 640
