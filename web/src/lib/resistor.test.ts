import { describe, expect, test } from 'vitest'
import { decodeBands, formatOhms, BAND_HEX, DIGIT_COLORS, MULT_COLORS, TOLERANCE_COLORS } from './resistor'

describe('decodeBands', () => {
  test('decodes 220', () => {
    expect(decodeBands(['red', 'red', 'brown', 'gold'])).toBe('220')
  })
  test('decodes 1K', () => {
    expect(decodeBands(['brown', 'black', 'red', 'gold'])).toBe('1K')
  })
  test('decodes 4.7K', () => {
    expect(decodeBands(['yellow', 'violet', 'red', 'gold'])).toBe('4.7K')
  })
  test('decodes 1M', () => {
    expect(decodeBands(['brown', 'black', 'green', 'gold'])).toBe('1M')
  })
  test('returns null for non-digit first band', () => {
    expect(decodeBands(['gold', 'red', 'brown', 'gold'])).toBeNull()
  })
  test('returns null for wrong band count', () => {
    expect(decodeBands(['red', 'red', 'brown'])).toBeNull()
  })
})

test('formatOhms matches server format_value', () => {
  expect(formatOhms(220)).toBe('220')
  expect(formatOhms(4700)).toBe('4.7K')
  expect(formatOhms(1000000)).toBe('1M')
})

test('color tables cover all 12 colors', () => {
  expect(Object.keys(BAND_HEX)).toHaveLength(12)
  expect(DIGIT_COLORS).toHaveLength(10)
  expect(MULT_COLORS).toContain('gold')
  expect(TOLERANCE_COLORS).toContain('gold')
})
