import { SIMULATED_AUTH } from '../config/accountPolicy'
import { ProductListError, request, type ProductListErrorKind } from './fetchProductList'
import { addSampleOrder, allSampleOrders, cancelSampleOrderById, confirmSampleOrderReceived, findSampleOrder } from './sampleOrders'
import { getSession } from './session'
import { simulateRequest, type RequestOptions } from './simulateRequest'

export const ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'PAYMENT_FAILED',
  'PAID',
  'PROCESSING',
  'DISPATCHED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
  'REFUNDED',
] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

export const PAYMENT_STATUSES = ['UNPAID', 'PENDING', 'PAID', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED'] as const
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]

export const SHIPMENT_STATUSES = ['QUOTED', 'PENDING_DISPATCH', 'DISPATCHING', 'ASSIGNING_DRIVER', 'ON_GOING', 'PICKED_UP', 'COMPLETED', 'CANCELLED', 'FAILED'] as const
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number]

export interface CustomerOrderItem {
  id: string
  /** Null once the variant was deleted; such a line cannot be bought again. */
  variantId: string | null
  name: string
  sku: string
  size: string | null
  color: string | null
  unitPrice: number
  qty: number
  total: number
  imageUrl: string | null
}

export interface CustomerShipment {
  courier: string
  serviceType: string
  status: ShipmentStatus
  trackingUrl: string | null
  driverName: string | null
  driverPhone: string | null
  driverPlate: string | null
  deliveryFee: number
  pickupTime: string | null
  deliveredAt: string | null
}

/** One update from the courier about the delivery. `status` is the courier's status, or the kind of event when it sent none. */
export interface ShipmentEvent {
  id: string
  status: string
  at: string
}

export interface CustomerOrder {
  id: string
  /** SHF-YYYYMMDD-XXXXXX */
  orderNumber: string
  status: OrderStatus
  paymentStatus: PaymentStatus
  subtotal: number
  shipping: number
  discount: number
  total: number
  currency: string
  sellerNotes: string | null
  courierNotes: string | null
  /** The address as it was when the order was placed. */
  address: { recipientName: string; phone: string; line: string; city: string; postalCode: string }
  paidAt: string | null
  cancelledAt: string | null
  cancellationReason: string | null
  /** When the shopper confirmed the parcel arrived; null until they do. */
  receivedAt: string | null
  createdAt: string
  items: CustomerOrderItem[]
  shipment: CustomerShipment | null
  /** Newest first. Empty when the server sends none. */
  shipmentEvents: ShipmentEvent[]
}

export interface OrdersPage {
  data: CustomerOrder[]
  meta: { total: number; page: number; limit: number; totalPages: number; hasNextPage: boolean }
}

/** 'undeliverable': the courier cannot serve the address (out of area, too far, bad phone); another address is the fix. 'no-coordinates': the saved address has no map pin. 'not-cancellable': the order moved on. 'quote-expired': the delivery fee quote ran out or no longer fits. 'already-paid': the payment service already took the payment, but the order has not caught up yet. 'simulated' is kept for callers that gate on it. */
export type OrdersErrorKind = ProductListErrorKind | 'simulated' | 'no-coordinates' | 'not-cancellable' | 'quote-expired' | 'already-paid' | 'undeliverable'

export class OrdersError extends Error {
  kind: OrdersErrorKind
  /** Copy the screen can show as it is (what happened, why, what to do), when the server's answer allows one. */
  detail?: string
  status?: number
  retryAfterMs?: number
  /** The server's machine-readable `code`, when it sent one. */
  code?: string
  /** The server's `retryable` flag; false means asking again cannot help. */
  retryable?: boolean

  constructor(kind: OrdersErrorKind, detail?: string, status?: number, retryAfterMs?: number, code?: string, retryable?: boolean) {
    super(`The orders request failed (${kind}).`)
    this.kind = kind
    this.detail = detail
    this.status = status
    this.retryAfterMs = retryAfterMs
    this.code = code
    this.retryable = retryable
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
export const isMoney = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
export const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
export const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === 'string' && (list as readonly string[]).includes(value)

function toItem(value: unknown): CustomerOrderItem {
  if (!isRecord(value)) throw new OrdersError('server')
  const { id, productName, variantSku, unitPrice, quantity, totalPrice } = value
  if (typeof id !== 'string' || typeof productName !== 'string' || !isMoney(unitPrice) || !isMoney(quantity) || !isMoney(totalPrice)) throw new OrdersError('server')
  return {
    id,
    variantId: text(value.variantId),
    name: productName,
    sku: typeof variantSku === 'string' ? variantSku : '',
    size: text(value.variantSize),
    color: text(value.variantColor),
    unitPrice,
    qty: quantity,
    total: totalPrice,
    imageUrl: text(value.imageUrl),
  }
}

function toShipment(value: unknown): CustomerShipment | null {
  if (value === null || value === undefined) return null
  if (!isRecord(value) || !oneOf(SHIPMENT_STATUSES, value.status) || typeof value.courier !== 'string') throw new OrdersError('server')
  return {
    courier: value.courier,
    serviceType: typeof value.serviceType === 'string' ? value.serviceType : '',
    status: value.status,
    trackingUrl: text(value.trackingUrl),
    driverName: text(value.driverName),
    driverPhone: text(value.driverPhone),
    driverPlate: text(value.driverPlateNumber),
    deliveryFee: isMoney(value.deliveryFee) ? value.deliveryFee : 0,
    pickupTime: text(value.pickupTime),
    deliveredAt: text(value.deliveredAt),
  }
}

/** Reads GET /orders/:id's `shipmentEvents`, newest first. An entry that cannot be read is skipped, so one bad row never hides the order. */
function toShipmentEvents(value: unknown): ShipmentEvent[] {
  if (!Array.isArray(value)) return []
  const events: ShipmentEvent[] = []
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const status = text(entry.courierStatus) ?? text(entry.eventType)
    const at = text(entry.eventTimestamp) ?? text(entry.createdAt)
    if (typeof entry.id === 'string' && status && at && !Number.isNaN(Date.parse(at))) events.push({ id: entry.id, status, at })
  }
  return events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

export function toOrder(value: unknown): CustomerOrder {
  if (!isRecord(value) || !isRecord(value.shippingAddressSnapshot) || !Array.isArray(value.items)) throw new OrdersError('server')
  const { id, orderNumber, status, paymentStatus, subtotalAmount, shippingAmount, totalAmount, createdAt } = value
  if (typeof id !== 'string' || typeof orderNumber !== 'string' || typeof createdAt !== 'string') throw new OrdersError('server')
  if (!oneOf(ORDER_STATUSES, status) || !oneOf(PAYMENT_STATUSES, paymentStatus)) throw new OrdersError('server')
  if (!isMoney(subtotalAmount) || !isMoney(shippingAmount) || !isMoney(totalAmount)) throw new OrdersError('server')
  const a = value.shippingAddressSnapshot
  const s = (key: string) => (typeof a[key] === 'string' ? (a[key] as string) : '')
  return {
    id,
    orderNumber,
    status,
    paymentStatus,
    subtotal: subtotalAmount,
    shipping: shippingAmount,
    discount: isMoney(value.discountAmount) ? value.discountAmount : 0,
    total: totalAmount,
    currency: typeof value.currency === 'string' ? value.currency : 'PHP',
    sellerNotes: text(value.sellerNotes),
    courierNotes: text(value.courierNotes),
    address: {
      recipientName: s('recipientName'),
      phone: s('phone'),
      line: [s('streetAddress'), s('addressLine2'), s('barangay')].filter(Boolean).join(', '),
      city: [s('cityMunicipality'), s('province')].filter(Boolean).join(', '),
      postalCode: s('postalCode'),
    },
    paidAt: text(value.paidAt),
    cancelledAt: text(value.cancelledAt),
    cancellationReason: text(value.cancellationReason),
    receivedAt: text(value.receivedAt),
    createdAt,
    items: value.items.map(toItem),
    shipment: toShipment(value.shipment),
    shipmentEvents: toShipmentEvents(value.shipmentEvents),
  }
}

type Operation = 'create' | 'quote' | 'read' | 'cancel' | 'pay' | 'receive'

const STOCK_WORDS = /stock|unavailable|no longer available|invalid quantity/i

const QUOTE_EXPIRED_COPY = 'The delivery fee ran out before your order went through. Check the new fee, then place your order again.'

const ADDRESS_CODES = ['OUT_OF_SERVICE_AREA', 'ROUTE_TOO_FAR', 'INVALID_MARKET', 'INVALID_DELIVERY_ROUTE', 'INCOMPLETE_ADDRESS']
const OUR_SIDE_CODES = ['PICKUP_LOCATION_NOT_CONFIGURED', 'PICKUP_LOCATION_INVALID', 'COURIER_SERVICE_UNAVAILABLE', 'COURIER_AUTH_ERROR']

/** Turns the API's failure into one the screen can explain; an abort passes through untouched. */
function toOrdersError(failure: unknown, operation: Operation): unknown {
  if (!(failure instanceof ProductListError)) return failure
  const { kind, detail, status, retryAfterMs, code, retryable } = failure
  const told = detail ?? ''
  if (code && ADDRESS_CODES.includes(code)) return new OrdersError('undeliverable', `${told} Choose another delivery address.`.trim(), status, undefined, code, retryable)
  if (code === 'INVALID_PHONE_NUMBER') {
    return new OrdersError('undeliverable', "The phone number on this address can't be used by our courier. Edit the address with a Philippine mobile number like 0917 123 4567.", status, undefined, code, retryable)
  }
  if (code && OUR_SIDE_CODES.includes(code)) {
    return new OrdersError('server', "Delivery isn't available right now because of a problem on our side. Your order was not placed. Contact us and we'll sort it out.", status, undefined, code, false)
  }
  if (code === 'QUOTATION_ORIGIN_MISMATCH' || code === 'QUOTATION_DESTINATION_MISMATCH') return new OrdersError('quote-expired', QUOTE_EXPIRED_COPY, status)
  if (kind === 'validation') {
    if (operation === 'cancel') return new OrdersError('not-cancellable', undefined, status)
    if (operation === 'pay' && /already been paid/i.test(told)) return new OrdersError('already-paid', undefined, status)
    if (operation === 'quote' && /coordinates/i.test(told)) return new OrdersError('no-coordinates', 'Pin this address on the map so we can deliver to it.', status)
    if (operation === 'create') {
      if (/coordinates/i.test(told)) return new OrdersError('no-coordinates', 'Pin this address on the map so we can deliver to it.', status)
      if (/quotation/i.test(told)) return new OrdersError('quote-expired', QUOTE_EXPIRED_COPY, status)
      if (STOCK_WORDS.test(told)) return new OrdersError('validation', `${told}. Go back to your cart and adjust the quantity.`, status)
      return new OrdersError('validation', 'Your cart changed. Reload your cart, then check out again.', status)
    }
  }
  if (kind === 'not-found' && (operation === 'create' || operation === 'quote')) return new OrdersError('not-found', 'That address is gone. Pick another delivery address.', status)
  if (kind === 'forbidden') return new OrdersError('forbidden', 'Your session ended. Sign in again.', status)
  return new OrdersError(kind, told || undefined, status, retryAfterMs, code, retryable)
}

async function call(method: 'GET' | 'POST', path: string, body: unknown, signal: AbortSignal | undefined, operation: Operation) {
  try {
    return await request(method, path, body, signal)
  } catch (failure) {
    throw toOrdersError(failure, operation)
  }
}

/** True for a simulated (dev) account: its orders are the in-memory samples, and screens tag them as sample data. */
export const usesSampleOrders = () => SIMULATED_AUTH && !!getSession()?.simulated

/** A simulated account's answer: the in-memory sample orders, after a short wait like a real request. */
const sample = <T>(read: () => T, { signal, delayMs = 300 }: RequestOptions) => simulateRequest(delayMs, signal, () => false).then(read)

export interface CreateOrderInput {
  addressId: string
  cartItemIds?: string[]
  shippingFee?: number
  quotationId?: string
  sellerNotes?: string
  courierNotes?: string
}

export interface ShippingQuote {
  quotationId: string
  shippingFee: number
  /** When the quote stops being accepted, as an ISO time. */
  expiresAt: string
}

/** Feature: Orders – Quote shipping */
/** POST /orders/quote-shipping. The delivery fee for a saved, pinned address; the API limits it to 20 a minute. */
export async function quoteShipping(addressId: string, { signal }: RequestOptions = {}): Promise<ShippingQuote> {
  const body = await call('POST', '/orders/quote-shipping', { addressId }, signal, 'quote')
  if (!isRecord(body) || typeof body.quotationId !== 'string' || !isMoney(body.shippingFee) || typeof body.expiresAt !== 'string' || Number.isNaN(Date.parse(body.expiresAt))) throw new OrdersError('server')
  return { quotationId: body.quotationId, shippingFee: body.shippingFee, expiresAt: body.expiresAt }
}

/** Feature: Orders – Place order */
/** POST /orders. The API works out every amount, shipping included, so no total, shipping fee, payment method or label is sent (it rejects unknown keys). It takes the `quotationId` of a fee shown to the shopper. `shippingFee` only feeds the sample orders. */
export async function createOrder(input: CreateOrderInput, { signal, delayMs }: RequestOptions = {}): Promise<CustomerOrder> {
  const body = {
    addressId: input.addressId,
    ...(input.cartItemIds && { cartItemIds: input.cartItemIds }),
    ...(input.quotationId && { quotationId: input.quotationId }),
    ...(input.sellerNotes && { sellerNotes: input.sellerNotes }),
    ...(input.courierNotes && { courierNotes: input.courierNotes }),
  }
  const order = usesSampleOrders()
    ? await sample(() => addSampleOrder({ shippingFee: input.shippingFee, sellerNotes: body.sellerNotes, courierNotes: body.courierNotes }), { signal, delayMs })
    : toOrder(await call('POST', '/orders', body, signal, 'create'))
  invalidate()
  return order
}

/** Feature: Orders – Pay for order */
/**
 * POST /orders/:id/checkout-session. Resolves to the payment provider's hosted page; send the browser there.
 * The provider returns the customer to the success page, or to the order if they back out. The API only accepts
 * redirect URLs on an origin in its ALLOWED_ORIGINS.
 */
export async function createCheckoutSession(orderId: string, { signal }: RequestOptions = {}): Promise<string> {
  const body = {
    successUrl: `${window.location.origin}/checkout/success?order=${encodeURIComponent(orderId)}`,
    cancelUrl: `${window.location.origin}/orders/${encodeURIComponent(orderId)}`,
  }
  const result = await call('POST', `/orders/${encodeURIComponent(orderId)}/checkout-session`, body, signal, 'pay')
  const url = isRecord(result) && typeof result.checkoutUrl === 'string' ? result.checkoutUrl : ''
  // Only ever send the browser to a secure page.
  if (!URL.canParse(url) || new URL(url).protocol !== 'https:') throw new OrdersError('server')
  return url
}

/** Feature: Orders – List orders */
/** GET /orders?page&limit&status, newest first. */
export async function fetchOrdersPage(
  { page = 1, limit = 10, status }: { page?: number; limit?: number; status?: OrderStatus },
  { signal, delayMs }: RequestOptions = {},
): Promise<OrdersPage> {
  if (usesSampleOrders()) {
    return sample(() => {
      const matching = allSampleOrders().filter((order) => !status || order.status === status)
      const totalPages = Math.ceil(matching.length / limit)
      return { data: matching.slice((page - 1) * limit, page * limit), meta: { total: matching.length, page, limit, totalPages, hasNextPage: page < totalPages } }
    }, { signal, delayMs })
  }
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (status) query.set('status', status)
  const body = await call('GET', `/orders?${query}`, undefined, signal, 'read')
  const meta = isRecord(body) ? body.meta : null
  if (!isRecord(body) || !Array.isArray(body.data) || !isRecord(meta) || !isMoney(meta.total)) throw new OrdersError('server')
  return {
    data: body.data.map(toOrder),
    meta: {
      total: meta.total,
      page: Number(meta.page) || page,
      limit: Number(meta.limit) || limit,
      totalPages: Number(meta.totalPages) || 0,
      hasNextPage: meta.hasNextPage === true,
    },
  }
}

/** Feature: Orders – View order */
/** GET /orders/:id. A 404 also means the order belongs to someone else. */
export async function fetchOrder(id: string, { signal, delayMs }: RequestOptions = {}): Promise<CustomerOrder> {
  if (usesSampleOrders()) {
    return sample(() => {
      const found = findSampleOrder(id)
      if (!found) throw new OrdersError('not-found')
      return found
    }, { signal, delayMs })
  }
  return toOrder(await call('GET', `/orders/${encodeURIComponent(id)}`, undefined, signal, 'read'))
}

/** Feature: Orders – Cancel order */
/** POST /orders/:id/cancel. Only an unpaid PENDING_PAYMENT order can be cancelled; anything else is 'not-cancellable'. */
export async function cancelOrder(id: string, reason?: string, { signal, delayMs }: RequestOptions = {}): Promise<CustomerOrder> {
  const body = reason ? { cancellationReason: reason } : {}
  const order = usesSampleOrders()
    ? await sample(() => {
        const cancelled = cancelSampleOrderById(id, reason)
        if (!cancelled) throw new OrdersError(findSampleOrder(id) ? 'not-cancellable' : 'not-found')
        return cancelled
      }, { signal, delayMs })
    : toOrder(await call('POST', `/orders/${encodeURIComponent(id)}/cancel`, body, signal, 'cancel'))
  invalidate()
  return order
}

/** Feature: Orders – Confirm received */
/** POST /orders/:id/confirm-received. Only a DELIVERED order can be confirmed, and confirming twice keeps the first time. Needs the backend ticket "Customer order-received confirmation". */
export async function confirmOrderReceived(id: string, { signal, delayMs }: RequestOptions = {}): Promise<CustomerOrder> {
  const order = usesSampleOrders()
    ? await sample(() => {
        const confirmed = confirmSampleOrderReceived(id)
        if (!confirmed) throw new OrdersError(findSampleOrder(id) ? 'validation' : 'not-found')
        return confirmed
      }, { signal, delayMs })
    : toOrder(await call('POST', `/orders/${encodeURIComponent(id)}/confirm-received`, {}, signal, 'receive'))
  invalidate()
  return order
}

// Every order, per signed-in email so two accounts in one tab never see each other's orders.
const TTL_MS = 30_000
const PAGE_LIMIT = 100
const MAX_PAGES = 5
let cache: { owner: string; list: CustomerOrder[]; at: number } | null = null
let inflight: { owner: string; promise: Promise<CustomerOrder[]> } | null = null
// Bumped by every new read and every change, so a read that finishes late never overwrites newer data.
let generation = 0
const listeners = new Set<() => void>()
const merged = new Set<(list: CustomerOrder[]) => void>()
// Polling reads only the newest orders, at most once per gap.
const POLL_LIMIT = 20
const POLL_GAP_MS = 10_000
let polling: Promise<void> | null = null
let polledAt = 0

const owner = () => getSession()?.email ?? ''
const aborted = () => new DOMException('The request was aborted.', 'AbortError')

function invalidate() {
  generation += 1
  cache = null
  inflight = null
  listeners.forEach((run) => run())
}

/** Forgets the cached orders (sign out). */
export function clearOrdersCache() {
  generation += 1
  cache = null
  inflight = null
}

/** Calls `run` whenever an order is placed or cancelled, so a page that already read the list can refresh. Returns the unsubscribe. */
export function onOrdersChanged(run: () => void): () => void {
  listeners.add(run)
  return () => {
    listeners.delete(run)
  }
}

/** Calls `run` with the whole cached list whenever polling merged a change into it, so every screen follows the one cache. Returns the unsubscribe. */
export function onOrdersMerged(run: (list: CustomerOrder[]) => void): () => void {
  merged.add(run)
  return () => {
    merged.delete(run)
  }
}

/** What a shopper can see change on an order. The API's orders carry no updatedAt, so this stands in for it. */
export const orderSignature = (order: CustomerOrder) =>
  [order.status, order.paymentStatus, order.paidAt, order.cancelledAt, order.shipment?.status, order.shipment?.driverName, order.shipment?.deliveredAt].join('|')

/**
 * shortcut: polling; replace with a realtime channel when the backend broadcasts order changes
 * Reads only the newest page of orders and merges what differs into the cache (no 500-order re-read), then tells the
 * onOrdersMerged listeners. Does nothing when no list is cached yet. Callers share one request, and a read within
 * POLL_GAP_MS of the last one is skipped, so the bell and the orders page together cost one request per tick.
 */
export function pollOrders(): Promise<void> {
  if (polling) return polling
  if (!cache || cache.owner !== owner() || Date.now() - polledAt < POLL_GAP_MS) return Promise.resolve()
  const who = owner()
  const mine = generation
  polling = fetchOrdersPage({ page: 1, limit: POLL_LIMIT })
    .then(({ data }) => {
      polledAt = Date.now()
      // A change or a full read finished meanwhile: that data is newer than this answer.
      if (mine !== generation || !cache || cache.owner !== who) return
      const known = new Map(cache.list.map((order) => [order.id, order]))
      const changed = data.filter((order) => {
        const old = known.get(order.id)
        return !old || orderSignature(old) !== orderSignature(order)
      })
      if (changed.length === 0) return
      const updated = new Map(changed.map((order) => [order.id, order]))
      const list = [...changed.filter((order) => !known.has(order.id)), ...cache.list.map((order) => updated.get(order.id) ?? order)]
      cache = { ...cache, list }
      merged.forEach((run) => run(list))
    })
    .finally(() => {
      polling = null
    })
  return polling
}

async function readAll(): Promise<CustomerOrder[]> {
  const all: CustomerOrder[] = []
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await fetchOrdersPage({ page, limit: PAGE_LIMIT })
    all.push(...result.data)
    if (!result.meta.hasNextPage) break
  }
  return all
}

/**
 * Every order, newest first (up to 500), through a 30-second cache. The API has no search, date filter or counts, so the
 * tabs, counts and search all work on this list. Concurrent callers share one request; aborting stops that caller waiting.
 * `force` always asks the server. A failure is never cached.
 */
export function loadAllOrders({ signal, force = false }: { signal?: AbortSignal; force?: boolean } = {}): Promise<CustomerOrder[]> {
  const who = owner()
  let shared: Promise<CustomerOrder[]>
  if (!force && cache && cache.owner === who && Date.now() - cache.at < TTL_MS) {
    shared = Promise.resolve(cache.list)
  } else if (!force && inflight && inflight.owner === who) {
    shared = inflight.promise
  } else {
    const mine = ++generation
    const promise = readAll()
    inflight = { owner: who, promise }
    shared = promise
    promise.then(
      (list) => {
        if (mine !== generation) return
        cache = { owner: who, list, at: Date.now() }
        inflight = null
      },
      () => {
        if (mine === generation) inflight = null
      },
    )
  }
  if (!signal) return shared
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(aborted())
    signal.addEventListener('abort', () => reject(aborted()), { once: true })
    shared.then(resolve, reject)
  })
}

/** The cached list when it is still fresh, for an instant first paint. */
export function getCachedOrders(): CustomerOrder[] | null {
  return cache && cache.owner === owner() && Date.now() - cache.at < TTL_MS ? cache.list : null
}

/** An order in the cached list, whatever its age: the detail page paints it first, then reads the server's. */
export function getCachedOrder(id: string): CustomerOrder | null {
  return cache && cache.owner === owner() ? (cache.list.find((order) => order.id === id) ?? null) : null
}
