import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readUiThemes, resolveUiTheme, setUiTheme } from '../../src/service/uiTheme'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('uiTheme', () => {
  it('defaults to KRAL for customers, guests and no role, and Professional for staff roles', () => {
    expect(resolveUiTheme('customer', {})).toBe('kral')
    expect(resolveUiTheme(undefined, {})).toBe('kral')
    for (const role of ['staff', 'admin', 'superadmin'] as const) expect(resolveUiTheme(role, {})).toBe('professional')
  })

  it('lets a stored choice win, per role', () => {
    setUiTheme('customer', 'professional')
    setUiTheme('admin', 'kral')
    const stored = readUiThemes()
    expect(resolveUiTheme('customer', stored)).toBe('professional')
    expect(resolveUiTheme(undefined, stored)).toBe('professional')
    expect(resolveUiTheme('admin', stored)).toBe('kral')
    expect(resolveUiTheme('staff', stored)).toBe('professional')
  })

  it('ignores an invalid or broken stored value', () => {
    localStorage.setItem('silhoufit-ui-theme', JSON.stringify({ customer: 'neon', admin: 7 }))
    expect(readUiThemes()).toEqual({})
    localStorage.setItem('silhoufit-ui-theme', '{not json')
    expect(readUiThemes()).toEqual({})
    localStorage.setItem('silhoufit-ui-theme', 'null')
    expect(readUiThemes()).toEqual({})
  })

  it('falls back to the default when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readUiThemes()).toEqual({})
    expect(() => setUiTheme('customer', 'professional')).not.toThrow()
  })
})
