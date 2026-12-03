import type { AdminAccount, CustomerAccount, StaffAccount, SuperadminAccount } from '../types/accounts'
import type { AccountPage, AccountQuery } from '../utils/accountQuery'
import { ProductListError, request, type ProductListErrorKind } from './fetchProductList'
import type { RequestOptions } from './simulateRequest'

/** A failed accounts request. `kind` suits errorKind()/SectionError; `status` tells a 401 from a 403; `detail` is the server's own message (a 400, 403 or 409). */
export class StaffApiError extends Error {
  kind: ProductListErrorKind
  detail?: string
  status?: number
  code?: string
  retryAfterMs?: number

  constructor(kind: ProductListErrorKind, detail?: string, status?: number, code?: string, retryAfterMs?: number) {
    super(`Accounts request failed (${kind}).`)
    this.kind = kind
    this.detail = detail
    this.status = status
    this.code = code
    this.retryAfterMs = retryAfterMs
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isText = (value: unknown): value is string => typeof value === 'string'
const count = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)

async function call(method: 'GET' | 'POST', path: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
  try {
    return await request(method, path, body, signal)
  } catch (failure) {
    if (failure instanceof ProductListError) throw new StaffApiError(failure.kind, failure.detail, failure.status, failure.code, failure.retryAfterMs)
    throw failure
  }
}

// The API sends no username, phone or sign-in time; the shared account shape gets neutral values, and `username` is the email's local part.
const localPart = (email: string) => email.split('@')[0]

/** A UserResponseDto as the shared account row: `isActive` becomes the Active / Inactive status. */
function toAccount(value: unknown): Omit<StaffAccount, 'role'> {
  if (!isRecord(value)) throw new StaffApiError('server')
  const { id, firstName, middleName, lastName, suffix, email, createdAt, isActive } = value
  if (!isText(id) || !isText(firstName) || !isText(lastName) || !isText(email)) throw new StaffApiError('server')
  return {
    id,
    firstName,
    ...(isText(middleName) && middleName && { middleName }),
    lastName,
    ...(isText(suffix) && suffix && { suffix }),
    username: localPart(email),
    email,
    phone: '',
    status: isActive === false ? 'inactive' : 'active',
    createdAt: isText(createdAt) ? createdAt : '',
    lastSignInAt: null,
  }
}

const toCustomerAccount = (value: unknown): CustomerAccount => {
  const account = toAccount(value)
  const { offenseCount, messagingBlockedAt, messagingBlockedReason, deactivatedReason } = value as Record<string, unknown>
  return {
    ...account,
    role: 'customer',
    deactivatedReason: isText(deactivatedReason) ? deactivatedReason : null,
    offenseCount: count(offenseCount, 0),
    messagingBlockedAt: isText(messagingBlockedAt) ? messagingBlockedAt : null,
    messagingBlockedReason: isText(messagingBlockedReason) ? messagingBlockedReason : null,
  }
}
const toStaffAccount = (value: unknown): StaffAccount => ({ ...toAccount(value), role: 'staff' })
const toAdminAccount = (value: unknown): AdminAccount => ({ ...toAccount(value), role: 'admin' })
const toSuperadminAccount = (value: unknown): SuperadminAccount => {
  const account = toAccount(value)
  return { ...account, status: account.status === 'inactive' ? 'inactive' : 'active', role: 'superadmin' }
}

export type ManagedRole = 'customer' | 'staff' | 'admin' | 'superadmin'

async function list<T>(role: ManagedRole, map: (value: unknown) => T, { search, status, messagingBlocked, sort, dir = 'asc', page = 1, limit = 10 }: AccountQuery, signal?: AbortSignal): Promise<AccountPage<T>> {
  const query = new URLSearchParams({ role, page: String(page), limit: String(limit), sortBy: sort === 'createdAt' ? 'createdAt' : 'fullName', sortOrder: dir })
  if (status) query.set('isActive', String(status === 'active'))
  if (messagingBlocked !== undefined) query.set('messagingBlocked', String(messagingBlocked))
  if (search?.trim()) query.set('search', search.trim())
  const body = await call('GET', `/users?${query}`, undefined, signal)
  const meta = isRecord(body) ? body.meta : null
  if (!isRecord(body) || !Array.isArray(body.data) || !isRecord(meta) || typeof meta.total !== 'number' || !Number.isFinite(meta.total)) throw new StaffApiError('server')
  return {
    data: body.data.map(map),
    meta: { total: meta.total, page: count(meta.page, page), limit: count(meta.limit, limit), totalPages: count(meta.totalPages, Math.ceil(meta.total / limit)) },
  }
}

/** GET /users?role=customer. Same as staff; a customer has no username. */
export const listCustomerAccounts = (query: AccountQuery, { signal }: RequestOptions = {}) => list('customer', toCustomerAccount, query, signal)

/** GET /users?role=staff. Search, isActive (from the Active / Inactive filter; none is all), sort (fullName or createdAt), direction and page are the server's. */
export const listStaffAccounts = (query: AccountQuery, { signal }: RequestOptions = {}) => list('staff', toStaffAccount, query, signal)

/** GET /users?role=admin. Same as staff. */
export const listAdminAccounts = (query: AccountQuery, { signal }: RequestOptions = {}) => list('admin', toAdminAccount, query, signal)

/** GET /users?role=superadmin. Same as staff. */
export const listSuperadminAccounts = (query: AccountQuery, { signal }: RequestOptions = {}) => list('superadmin', toSuperadminAccount, query, signal)

const changeListeners = new Set<() => void>()
/** How long a count that loaded is reused, so reopening the page or switching tabs does not ask the API again (it limits requests per minute). */
const COUNT_TTL_MS = 30_000
let counting: Promise<unknown> | null = null
const isCount = (value: unknown) => typeof value === 'number' && Number.isFinite(value)

/** Calls `listener` after an invite, deactivate or activate succeeds, so the counts can load again. Returns the way to stop. */
export const subscribeAccountChanges = (listener: () => void) => {
  changeListeners.add(listener)
  return () => void changeListeners.delete(listener)
}

function accountsChanged() {
  counting = null
  changeListeners.forEach((listener) => listener())
}

/** GET /users/count: how many accounts of a role are active and inactive. All four roles come in one call, shared while in flight and reused for 30 seconds (until an invite, deactivate or activate). A role whose entry is malformed fails alone. */
export async function countAccounts(role: ManagedRole): Promise<{ active: number; inactive: number }> {
  if (!counting) {
    const request = call('GET', '/users/count', undefined)
    counting = request
    // A change clears it while a request is still out; only forget this request, not its replacement.
    const forget = () => counting === request && (counting = null)
    request.then(() => setTimeout(forget, COUNT_TTL_MS), forget)
  }
  const shared = counting
  const body = await shared
  const entry = isRecord(body) ? body[role] : null
  if (!isRecord(entry) || !isCount(entry.active) || !isCount(entry.inactive)) {
    // A bad entry is not worth keeping: Retry must ask the server again.
    if (counting === shared) counting = null
    throw new StaffApiError('server')
  }
  return { active: entry.active as number, inactive: entry.inactive as number }
}

/** Every value the backend's Gender enum accepts. */
export type InviteGender = 'male' | 'female' | 'other' | 'unisex'

/** The fields of the backend's InviteStaffDto the form fills in. Empty optional ones are left out of the request. */
export interface InviteInput {
  email: string
  firstName: string
  middleName?: string
  lastName: string
  suffix?: string
  /** YYYY-MM-DD. */
  birthday?: string
  gender?: InviteGender
}

/** The account the server made and its own confirmation line. */
export interface Invited<T> {
  account: T
  message: string
}

const trimmed = (value?: string) => value?.trim() || undefined

async function invite<T>(role: ManagedRole, map: (value: unknown) => T, input: InviteInput): Promise<Invited<T>> {
  // The server refuses any field its InviteStaffDto does not declare (forbidNonWhitelisted), so the body is built key by key, never spread from the input.
  // An empty optional field is left out (JSON drops undefined). The invitee sets their own password from the emailed link, which lands on /auth/callback; none is ever sent or returned.
  const body = await call('POST', '/users/staff/invite', {
    email: input.email.trim().toLowerCase(),
    firstName: input.firstName.trim(),
    middleName: trimmed(input.middleName),
    lastName: input.lastName.trim(),
    suffix: trimmed(input.suffix),
    birthday: trimmed(input.birthday),
    gender: input.gender || undefined,
    role,
    redirectTo: `${window.location.origin}/auth/callback`,
  })
  if (!isRecord(body) || !isText(body.message)) throw new StaffApiError('server')
  accountsChanged()
  return { account: map(body.user), message: body.message }
}

/** POST /users/staff/invite with role staff. Supabase emails the invitation; the server makes no password. */
export const inviteStaffAccountApi = (input: InviteInput) => invite('staff', toStaffAccount, input)

/** POST /users/staff/invite with role admin (an admin or a superadmin may). */
export const inviteAdminAccountApi = (input: InviteInput) => invite('admin', toAdminAccount, input)

/** POST /users/staff/invite with role superadmin (a superadmin only; anyone else gets 403). */
export const inviteSuperadminAccountApi = (input: InviteInput) => invite('superadmin', toSuperadminAccount, input)

async function setActive(action: 'deactivate' | 'activate', id: string, payload?: { reason: string }): Promise<{ id: string }> {
  const body = await call('POST', `/users/${encodeURIComponent(id)}/${action}`, payload)
  if (!isRecord(body) || !isText(body.id)) throw new StaffApiError('server')
  accountsChanged()
  return { id: body.id }
}

/** POST /users/:id/deactivate with an optional reason (a blank one sends no body). The server bans the account in Supabase Auth, so it cannot sign in or refresh, and keeps it. An admin may deactivate staff and customers; a superadmin anyone; nobody their own. */
export const deactivateAccountApi = (id: string, reason?: string) => setActive('deactivate', id, reason?.trim() ? { reason: reason.trim() } : undefined)

/** POST /users/:id/activate (no body). The person can sign in again with their current password. */
export const activateAccountApi = (id: string) => setActive('activate', id)

/** POST /users/:id/block-messaging (admin or above). The customer keeps shopping but cannot send chat messages. An already blocked customer is a 409 with the server's sentence. Returns the updated customer. */
export async function blockMessagingApi(id: string, reason?: string): Promise<CustomerAccount> {
  return toCustomerAccount(await call('POST', `/users/${encodeURIComponent(id)}/block-messaging`, reason?.trim() ? { reason: reason.trim() } : undefined))
}

/** POST /users/:id/unblock-messaging (admin or above). A customer who is not blocked is a 409. Returns the updated customer. */
export async function unblockMessagingApi(id: string): Promise<CustomerAccount> {
  return toCustomerAccount(await call('POST', `/users/${encodeURIComponent(id)}/unblock-messaging`, undefined))
}
