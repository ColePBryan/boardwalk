export const ALL_COLORS = [
  'black', 'brown', 'red', 'orange', 'yellow',
  'green', 'blue', 'violet', 'grey', 'white',
  'gold', 'silver',
]

export const BAND_HEX: Record<string, string> = {
  black: '#222', brown: '#8B4513', red: '#dc0000', orange: '#ff8000',
  yellow: '#ffff00', green: '#00b000', blue: '#0050ff', violet: '#8000a0',
  grey: '#888', white: '#fff', gold: '#daa520', silver: '#c0c0c0',
}

export const COLOR_VALUES: Record<string, number> = {
  black: 0, brown: 1, red: 2, orange: 3, yellow: 4,
  green: 5, blue: 6, violet: 7, grey: 8, white: 9,
}

export const MULTIPLIERS: Record<string, number> = {
  black: 1, brown: 10, red: 100, orange: 1000, yellow: 10000,
  green: 100000, blue: 1000000, gold: 0.1, silver: 0.01,
}

export const DIGIT_COLORS = Object.keys(COLOR_VALUES)
export const MULT_COLORS = Object.keys(MULTIPLIERS)
export const TOLERANCE_COLORS = ['gold', 'silver', 'brown', 'red', 'green', 'blue', 'violet', 'grey']

export function formatOhms(ohms: number): string {
  if (ohms >= 1e6) return `${ohms / 1e6}M`
  if (ohms >= 1e3) return `${ohms / 1e3}K`
  return `${ohms}`
}

export function decodeBands(colors: string[]): string | null {
  if (colors.length !== 4) return null
  const d1 = COLOR_VALUES[colors[0]]
  const d2 = COLOR_VALUES[colors[1]]
  const mult = MULTIPLIERS[colors[2]]
  if (d1 === undefined || d2 === undefined || mult === undefined) return null
  return formatOhms((d1 * 10 + d2) * mult)
}
