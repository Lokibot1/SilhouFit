import type { Me } from './fetchMe'

export type UiTheme = 'kral' | 'professional'
type Role = NonNullable<Me['role']>
export type UiThemes = Partial<Record<Role, UiTheme>>

const KEY = 'silhoufit-ui-theme'
const isUiTheme = (value: unknown): value is UiTheme => value === 'kral' || value === 'professional'

// shortcut: the choice is per role on this device, so two accounts with the same role on one device share it;
// upgrade to a per-account value when the backend stores it. index.html repeats the default rule for the pre-paint script.
/** The stored choice wins; otherwise staff, admin and superadmin get Professional, customers, guests and no role get KRAL. */
export function resolveUiTheme(role: Me['role'], stored: UiThemes): UiTheme {
  const key: Role = role ?? 'customer'
  return stored[key] ?? (key === 'customer' ? 'kral' : 'professional')
}

/** Storage that is blocked or holds junk counts as nothing stored. */
export function readUiThemes(): UiThemes {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    if (typeof parsed !== 'object' || parsed === null) return {}
    const themes: UiThemes = {}
    for (const role of ['superadmin', 'admin', 'staff', 'customer'] as const) {
      const value = (parsed as Record<string, unknown>)[role]
      if (isUiTheme(value)) themes[role] = value
    }
    return themes
  } catch {
    return {}
  }
}

export function setUiTheme(role: Me['role'], value: UiTheme) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readUiThemes(), [role ?? 'customer']: value }))
  } catch {
    // Blocked storage: the choice lasts for this tab only (the provider keeps it in memory).
  }
}
