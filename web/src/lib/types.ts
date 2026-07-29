export interface Box {
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface Detection extends Box {
  class?: string
  comp_type?: string
  confidence?: number
  value: string | null
  bands: string[]
}

export interface TrackedDetection extends Detection {
  trackId: number
}

export interface StabilizedDetection extends TrackedDetection {
  stableValue: string | null
  stableBands: string[]
}

export interface Part {
  id: string
  type: string
  value?: string
  placement?: string
  location?: { x: number; y: number } // percent of board image, optional
}

export interface Step {
  name: string
  description?: string
  parts: Part[]
}

export interface Recipe {
  name: string
  description?: string
  board_image?: string
  steps: Step[]
}

export interface BoardSummary {
  slug: string
  name: string
  description: string
  step_count: number
  part_count: number
}

// Partial view of config/parts-catalog.yaml — only what the UI reads.
// The per-value optional `image` field from the design spec (§2) is carried
// through for M2+ reference photos.
export interface Catalog {
  resistor?: {
    values?: Record<string, { bands?: string[]; image?: string }>
  }
  [partType: string]: unknown
}

export interface BoardDetail {
  slug: string
  recipe: Recipe
  catalog: Catalog
}
