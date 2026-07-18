import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../shared/types'
import {
  parseIncidentWindow,
  parsePage,
  parsePageSize,
  positiveIdSchema,
  sessionNameSchema,
  settingsSchema
} from '../shared/validation'

describe('IPC input validation', () => {
  it('accepts valid settings and rejects unexpected or unsafe values', () => {
    expect(settingsSchema.parse(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS)
    expect(() => settingsSchema.parse({ ...DEFAULT_SETTINGS, apiPort: 70_000 })).toThrow()
    expect(() => settingsSchema.parse({ ...DEFAULT_SETTINGS, surprise: true })).toThrow()
  })

  it('bounds IDs, names, and pagination', () => {
    expect(positiveIdSchema.parse(1)).toBe(1)
    expect(() => positiveIdSchema.parse(-1)).toThrow()
    expect(sessionNameSchema.parse('  trip  ')).toBe('trip')
    expect(() => sessionNameSchema.parse('x'.repeat(81))).toThrow()
    expect(parsePage('2')).toBe(2)
    expect(parsePageSize(250)).toBe(250)
    expect(() => parsePageSize(251)).toThrow()
  })

  it('normalizes incident timestamps and rejects unbounded scans', () => {
    expect(parseIncidentWindow('2026-07-01T00:00:00Z', '2026-07-02T00:00:00Z')).toEqual({
      start: '2026-07-01T00:00:00.000Z',
      end: '2026-07-02T00:00:00.000Z'
    })
    expect(() => parseIncidentWindow('bad', '2026-07-02T00:00:00Z')).toThrow()
    expect(() => parseIncidentWindow('2026-07-01T00:00:00Z', '2026-07-20T00:00:00Z')).toThrow()
  })
})
