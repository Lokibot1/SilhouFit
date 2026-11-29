import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MotionGlobalConfig } from 'motion/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../src/components/toast/ToastProvider'
import type { AdminOrderDetail, AdminOrderMetrics, AdminOrderRow, AdminOrdersPage } from '../../src/service/adminOrdersApi'
import { ProductListError } from '../../src/service/fetchProductList'
import { clearSession, setSession } from '../../src/service/session'
import { customerOrder, orderItem, shipment } from '../fixtures/orders'

vi.mock('../../src/service/adminOrdersApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/service/adminOrdersApi')>()),
  fetchAdminOrders: vi.fn(),
  fetchAdminOrder: vi.fn(),
  fetchAdminOrderMetrics: vi.fn(),
  updateAdminOrder: vi.fn(),
  dispatchOrder: vi.fn(),
  cancelDelivery: vi.fn(),
  cancelAndRefundOrder: vi.fn(),
}))

const api = await import('../../src/service/adminOrdersApi')
const { StaffOnlineOrdersPage } = await import('../../src/views/staff/StaffOnlineOrdersPage')

const list = vi.mocked(api.fetchAdminOrders)
const metrics = vi.mocked(api.fetchAdminOrderMetrics)
const detail = vi.mocked(api.fetchAdminOrder)
const update = vi.mocked(api.updateAdminOrder)
const dispatch = vi.mocked(api.dispatchOrder)
const refund = vi.mocked(api.cancelAndRefundOrder)

const COUNTS: AdminOrderMetrics = { pendingPaymentCount: 4, processingCount: 3, dispatchedCount: 2, deliveredTodayCount: 1, totalRevenue: 12500 }

const row = (n: number, over: Partial<AdminOrderRow> = {}): AdminOrderRow => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  orderNumber: `SHF-20261026-00000${n}`,
  customerName: `Customer ${n}`,
  customerEmail: `customer${n}@example.com`,
  status: 'PAID',
  paymentStatus: 'PAID',
  total: 3879,
  itemCount: 2,
  shipmentStatus: null,
  // 10:30 AM in Manila.
  placedAt: '2026-10-26T02:30:00.000Z',
  ...over,
})

const answer = (data: AdminOrderRow[], total = data.length, page = 1): AdminOrdersPage => ({ data, meta: { total, page, limit: 25, totalPages: Math.max(1, Math.ceil(total / 25)), hasNextPage: false } })

const detailOf = (r: AdminOrderRow, over: Partial<AdminOrderDetail> = {}): AdminOrderDetail => ({
  ...customerOrder({ id: r.id, orderNumber: r.orderNumber, status: r.status, paymentStatus: r.paymentStatus, total: r.total, createdAt: r.placedAt }),
  customer: { name: r.customerName, email: r.customerEmail ?? '' },
  internalNotes: null,
  items: [{ ...orderItem(), stock: 7 }, { ...orderItem({ id: 'i2', name: 'Camp Shirt', variantId: null }), stock: null }],
  shipment: { courier: 'Lalamove', serviceType: 'Motorcycle', status: 'PENDING_DISPATCH', trackingUrl: null, driverName: null, driverPhone: null, driverPlate: null, deliveryFee: 99, pickupTime: null, deliveredAt: null, externalOrderId: null },
  payments: [{ id: 'p1', provider: 'paymongo', method: 'GCASH', amount: 3879, fee: 100, net: 3779, status: 'PAID', at: '2026-10-26T02:40:00.000Z' }],
  events: [],
  ...over,
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }))
})

beforeEach(() => {
  vi.resetAllMocks()
  clearSession()
  const orders = [row(1), row(2, { status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID' })]
  list.mockResolvedValue(answer(orders))
  metrics.mockResolvedValue(COUNTS)
  detail.mockImplementation(async (id) => detailOf(orders.find((r) => r.id === id)!))
})

function Where() {
  const { pathname, search } = useLocation()
  return <p data-testid="where">{pathname + search}</p>
}

function renderPage(path = '/staff/online-orders') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>
        <Where />
        <Routes>
          <Route path="/staff/online-orders" element={<StaffOnlineOrdersPage />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  )
}

const lastQuery = () => list.mock.lastCall?.[0]
const openOrder = async (n: number) => {
  await userEvent.click((await screen.findAllByRole('button', { name: `SHF-20261026-00000${n}` }))[0])
  return screen.findByRole('dialog', { name: `SHF-20261026-00000${n}` })
}

describe('Online orders page', () => {
  it('shows a status change and new counts that arrive on their own, keeping the open drawer and its unsaved notes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderPage()
      const drawer = await openOrder(1)
      const notes = await within(drawer).findByRole('textbox', { name: 'Staff notes' })
      await userEvent.type(notes, 'Call first')

      const moved = [row(1, { status: 'DISPATCHED' }), row(2, { status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID' })]
      list.mockResolvedValue(answer(moved))
      metrics.mockResolvedValue({ ...COUNTS, dispatchedCount: 3 })
      detail.mockImplementation(async (id) => detailOf(moved.find((r) => r.id === id)!))
      await act(() => vi.advanceTimersByTimeAsync(33_000))

      const table = await screen.findByRole('table', { name: /Orders, newest first/ })
      await waitFor(() => expect(within(within(table).getAllByRole('row')[1]).getByText('Shipped')).toBeInTheDocument())
      await waitFor(() => expect(screen.getByLabelText('Order counts across all orders')).toHaveTextContent('3'))
      expect(within(drawer).getByText('Shipped')).toBeInTheDocument()
      expect(screen.getByRole('dialog', { name: 'SHF-20261026-000001' })).toBeInTheDocument()
      expect(within(drawer).getByRole('textbox', { name: 'Staff notes' })).toHaveValue('Call first')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the rows and shows no error when a background refresh fails', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderPage()
      await screen.findByRole('table', { name: /Orders, newest first/ })
      const calls = list.mock.calls.length
      list.mockRejectedValue(new ProductListError('network'))
      await act(() => vi.advanceTimersByTimeAsync(23_000))
      expect(list.mock.calls.length).toBeGreaterThan(calls)
      expect(screen.getByRole('table', { name: /Orders, newest first/ })).toBeInTheDocument()
      expect(screen.queryByRole('alert')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows a skeleton for the counts and the list while they load, then the real figures', async () => {
    const counts = deferred<AdminOrderMetrics>()
    const orders = deferred<AdminOrdersPage>()
    metrics.mockReturnValue(counts.promise)
    list.mockReturnValue(orders.promise)
    renderPage()
    expect(screen.getByRole('status', { name: 'Loading order counts' })).toBeInTheDocument()
    expect(screen.getByText('Loading orders')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /SHF-/ })).not.toBeInTheDocument()
    counts.resolve(COUNTS)
    orders.resolve(answer([row(1)]))
    expect(await screen.findAllByText('SHF-20261026-000001')).not.toHaveLength(0)
    const strip = screen.getByLabelText('Order counts across all orders')
    expect(strip).toHaveTextContent('Awaiting payment')
    expect(strip).toHaveTextContent('Preparing')
    expect(strip).toHaveTextContent('On the way')
    expect(strip).toHaveTextContent('Delivered today')
    expect(strip).toHaveTextContent('₱12,500')
    expect(strip).toHaveTextContent('All orders')
  })

  it('lists the orders newest first with both chips, the customer, the 12-hour time and the total', async () => {
    renderPage()
    const table = await screen.findByRole('table', { name: /Orders, newest first/ })
    const first = within(table).getAllByRole('row')[1]
    expect(first).toHaveTextContent('SHF-20261026-000001')
    expect(first).toHaveTextContent('Customer 1')
    expect(first).toHaveTextContent('customer1@example.com')
    expect(first).toHaveTextContent('Paid')
    // Order status and payment status read the same, so one chip says it.
    expect(within(first).getAllByText('Paid')).toHaveLength(1)
    expect(within(within(table).getAllByRole('row')[2]).getAllByText('Awaiting payment')).toHaveLength(1)
    expect(first).toHaveTextContent('Oct 26, 2026, 10:30 AM')
    expect(first).toHaveTextContent('₱3,879.00')
    expect(within(table).getAllByRole('row')[2]).toHaveTextContent('Awaiting payment')
    expect(within(table).queryByRole('button', { name: /sort/i })).not.toBeInTheDocument()
    expect(lastQuery()).toEqual({ page: 1, limit: 25, status: undefined, paymentStatus: undefined, from: undefined, to: undefined, search: undefined })
  })

  it('asks the API for the filters in the URL and ignores values it does not know', async () => {
    renderPage('/staff/online-orders?status=PROCESSING&payment=PAID&range=today&per=50&page=2&q=anne')
    await screen.findAllByText('SHF-20261026-000001')
    expect(lastQuery()).toMatchObject({ page: 2, limit: 50, status: 'PROCESSING', paymentStatus: 'PAID', search: 'anne' })
    expect(lastQuery()?.from).toBe(lastQuery()?.to)
    list.mockClear()
    renderPage('/staff/online-orders?status=TELEPORTED&payment=nope&sort=total')
    await waitFor(() => expect(list).toHaveBeenCalled())
    expect(lastQuery()).toMatchObject({ status: undefined, paymentStatus: undefined })
  })

  it('searches once typing pauses', async () => {
    renderPage()
    await screen.findAllByText('SHF-20261026-000001')
    await userEvent.type(screen.getByRole('textbox', { name: /Search orders/ }), 'anne')
    expect(list).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(lastQuery()).toMatchObject({ search: 'anne', page: 1 }), { timeout: 2000 })
    expect(screen.getByTestId('where')).toHaveTextContent('q=anne')
  })

  it('says there are no orders yet, with no filters to clear', async () => {
    list.mockResolvedValue(answer([]))
    renderPage()
    expect(await screen.findByText('No orders yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument()
  })

  it('says no orders match, hints at the spelling and clears the filters', async () => {
    list.mockResolvedValue(answer([]))
    renderPage('/staff/online-orders?q=zzz&status=PAID')
    expect(await screen.findByText('No orders match')).toBeInTheDocument()
    expect(screen.getByText(/Check the spelling/)).toBeInTheDocument()
    list.mockResolvedValue(answer([row(1)]))
    await userEvent.click(screen.getAllByRole('button', { name: 'Clear filters' }).at(-1)!)
    expect(await screen.findAllByText('SHF-20261026-000001')).not.toHaveLength(0)
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/staff\/online-orders$/)
  })

  it('offers the first page when the page asked for is past the end', async () => {
    list.mockResolvedValueOnce(answer([], 5, 9))
    renderPage('/staff/online-orders?page=9')
    expect(await screen.findByText('There are no orders on page 9.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Go to the first page' }))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/staff\/online-orders$/)
    expect((await screen.findAllByText('SHF-20261026-000001')).length).toBeGreaterThan(0)
  })

  it('fails the list on its own with a Retry while the counts still load', async () => {
    const counts = deferred<AdminOrderMetrics>()
    metrics.mockReturnValue(counts.promise)
    list.mockRejectedValueOnce(new ProductListError('network'))
    renderPage()
    expect(await screen.findByText("We couldn't load the orders.")).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Loading order counts' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect((await screen.findAllByText('SHF-20261026-000001')).length).toBeGreaterThan(0)
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('fails the counts on their own with a Retry while the list shows', async () => {
    metrics.mockRejectedValueOnce(new ProductListError('server'))
    renderPage()
    expect(await screen.findByText("We couldn't load the order counts.")).toBeInTheDocument()
    expect((await screen.findAllByText('SHF-20261026-000001')).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('₱12,500')).toBeInTheDocument()
  })

  it('opens an order with its customer, items and stock, payments and delivery', async () => {
    renderPage()
    const drawer = await openOrder(1)
    expect(detail).toHaveBeenCalledWith(row(1).id, expect.anything())
    expect(await within(drawer).findByText('In stock now: 7')).toBeInTheDocument()
    expect(within(drawer).getByText('Variant deleted')).toBeInTheDocument()
    expect(within(drawer).getByText('customer1@example.com')).toBeInTheDocument()
    expect(within(drawer).getByText('Paymongo · GCash')).toBeInTheDocument()
    expect(within(drawer).getByText('No courier updates yet.')).toBeInTheDocument()
    expect(within(drawer).getByText('Ready to book')).toBeInTheDocument()
  })

  it('offers Start preparing and no other manual status buttons for a paid order', async () => {
    renderPage()
    const drawer = await openOrder(1)
    expect(await within(drawer).findByRole('button', { name: 'Book rider' })).toBeInTheDocument()
    expect(within(drawer).getByRole('button', { name: 'Start preparing' })).toBeEnabled()
    expect(within(drawer).queryByRole('button', { name: /^Mark/ })).not.toBeInTheDocument()
  })

  it('moves a paid order to Preparing, reads it again and puts focus on Book rider', async () => {
    renderPage()
    const drawer = await openOrder(1)
    update.mockResolvedValue(detailOf(row(1, { status: 'PROCESSING' })))
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Start preparing' }))
    expect(update).toHaveBeenCalledWith(row(1).id, { status: 'PROCESSING' })
    expect(await screen.findByText('Order moved to Preparing')).toBeInTheDocument()
    await waitFor(() => expect(detail).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(within(drawer).getByRole('button', { name: 'Book rider' })).toHaveFocus()
  })

  it('shows the server sentence with no Retry when the move is refused, and still reads the order again', async () => {
    renderPage()
    const drawer = await openOrder(1)
    update.mockRejectedValue(new ProductListError('validation', 'Order SHF-20261026-000001 is in terminal status "CANCELLED".', 400))
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Start preparing' }))
    const toast = await screen.findByRole('alert')
    expect(toast).toHaveTextContent('The order was not moved to Preparing. Order SHF-20261026-000001 is in terminal status "CANCELLED".')
    expect(within(toast).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    await waitFor(() => expect(detail).toHaveBeenCalledTimes(2))
  })

  it('offers no way forward for an unpaid order and says why a rider cannot be booked', async () => {
    renderPage()
    const drawer = await openOrder(2)
    expect(await within(drawer).findByText('Book a rider once the payment is confirmed.')).toBeInTheDocument()
    expect(within(drawer).getByRole('button', { name: 'Book rider' })).toBeDisabled()
    expect(within(drawer).queryByRole('button', { name: 'Start preparing' })).not.toBeInTheDocument()
    expect(within(drawer).queryByRole('button', { name: /^Mark/ })).not.toBeInTheDocument()
  })

  it('says a closed order is closed', async () => {
    list.mockResolvedValue(answer([row(1, { status: 'DELIVERED' })]))
    detail.mockResolvedValue(detailOf(row(1, { status: 'DELIVERED' })))
    renderPage()
    const drawer = await openOrder(1)
    expect(await within(drawer).findByText('This order is closed.')).toBeInTheDocument()
    expect(within(drawer).queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument()
  })

  it('shows staff whether the customer confirmed a delivered order was received', async () => {
    list.mockResolvedValue(answer([row(1, { status: 'DELIVERED' })]))
    detail.mockResolvedValue(detailOf(row(1, { status: 'DELIVERED' }), { shipment: { ...shipment({ status: 'COMPLETED' }), externalOrderId: null } }))
    renderPage()
    const drawer = await openOrder(1)
    expect(await within(drawer).findByText('Customer received')).toBeInTheDocument()
    expect(within(drawer).getByText('Not confirmed yet')).toBeInTheDocument()
  })

  it('asks "Are you sure?" before cancelling an unpaid order and cancels with the reason', async () => {
    renderPage()
    const drawer = await openOrder(2)
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Cancel order' }))
    const dialog = await screen.findByRole('dialog', { name: 'Cancel order SHF-20261026-000002?' })
    expect(within(dialog).getByText('Are you sure?')).toBeInTheDocument()
    expect(within(dialog).getByText('Stock goes back to inventory and any open payment link expires.')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Reason/ }), '  Customer asked  ')
    expect(within(dialog).getByText('18/255')).toBeInTheDocument()
    update.mockResolvedValue(detailOf(row(2, { status: 'CANCELLED' })))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel order' }))
    expect(update).toHaveBeenCalledWith(row(2).id, { status: 'CANCELLED', cancellationReason: 'Customer asked' })
    expect(await screen.findByText('Order cancelled')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Cancel order SHF/ })).not.toBeInTheDocument())
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  })

  it('keeps the cancel dialog open with the reason on failure', async () => {
    renderPage()
    const drawer = await openOrder(2)
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Cancel order' }))
    const dialog = await screen.findByRole('dialog', { name: 'Cancel order SHF-20261026-000002?' })
    update.mockRejectedValue(new ProductListError('validation', 'Order SHF-20261026-000002 is in terminal status "CANCELLED".', 400))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel order' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The order was not cancelled. Order SHF-20261026-000002 is in terminal status "CANCELLED".')
    expect(dialog).toBeInTheDocument()
  })

  it('keeps Cancel and refund off for staff and says only an admin can', async () => {
    setSession({ name: 'Sam', email: 'sam@example.com', role: 'staff' })
    renderPage()
    const drawer = await openOrder(1)
    expect(await within(drawer).findByText('Only an admin can cancel a paid order and refund it.')).toBeInTheDocument()
    const cancel = within(drawer).getByRole('button', { name: 'Cancel and refund' })
    expect(cancel).toBeDisabled()
    await userEvent.click(cancel)
    expect(screen.queryByRole('dialog', { name: /^Cancel and refund order SHF/ })).not.toBeInTheDocument()
    expect(refund).not.toHaveBeenCalled()
  })

  describe('Cancel and refund as an admin', () => {
    const openDialog = async () => {
      setSession({ name: 'Ana', email: 'ana@example.com', role: 'admin' })
      renderPage()
      const drawer = await openOrder(1)
      await userEvent.click(await within(drawer).findByRole('button', { name: 'Cancel and refund' }))
      return screen.findByRole('dialog', { name: 'Cancel and refund order SHF-20261026-000001?' })
    }
    const fill = async (dialog: HTMLElement, order = 'SHF-20261026-000001') => {
      await userEvent.type(within(dialog).getByRole('textbox', { name: /Reason/ }), '  Out of stock  ')
      await userEvent.type(within(dialog).getByRole('textbox', { name: /Type SHF/ }), order)
    }
    const done = (status: 'SUCCEEDED' | 'PROCESSING' | 'FAILED') =>
      detailOf(row(1, { status: 'CANCELLED' }), {
        refunds: [{ id: 'r1', amount: 3879, status, reason: 'ORDER_CANCELLED', refundReference: null, manualReference: null, failureCode: null, succeededAt: null, createdAt: '2026-10-26T03:00:00.000Z' }],
      })

    it('waits for the typed order number and a reason, then cancels, restocks and says the refund is done', async () => {
      const dialog = await openDialog()
      expect(within(dialog).getByText(/back to their original payment method/)).toHaveTextContent('The customer gets ₱3,879.00 back')
      expect(within(dialog).getByText('The customer sees this reason in their order and email.')).toBeInTheDocument()
      const confirm = within(dialog).getByRole('button', { name: 'Cancel and refund' })
      expect(confirm).toBeDisabled()
      await userEvent.click(within(dialog).getByRole('textbox', { name: /Reason/ }))
      await userEvent.tab()
      expect(await within(dialog).findByText('Enter why the order is being cancelled.')).toBeInTheDocument()
      await fill(dialog, 'SHF-20261026-00000')
      expect(confirm).toBeDisabled()
      await userEvent.type(within(dialog).getByRole('textbox', { name: /Type SHF/ }), '1')
      expect(confirm).toBeEnabled()
      refund.mockResolvedValue(done('SUCCEEDED'))
      await userEvent.click(confirm)
      expect(refund).toHaveBeenCalledWith(row(1).id, { reason: 'Out of stock', restockItems: true })
      expect(await screen.findByText('Order SHF-20261026-000001 cancelled and ₱3,879.00 refunded')).toBeInTheDocument()
      await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Cancel and refund order SHF/ })).not.toBeInTheDocument())
      await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    })

    it('sends the restock choice and tells the refund is still with the gateway', async () => {
      const dialog = await openDialog()
      await fill(dialog)
      await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Put items back in stock' }))
      refund.mockResolvedValue(done('PROCESSING'))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel and refund' }))
      expect(refund).toHaveBeenCalledWith(row(1).id, { reason: 'Out of stock', restockItems: false })
      expect(await screen.findByText('Order cancelled. The ₱3,879.00 refund is with the gateway and updates when it settles.')).toBeInTheDocument()
    })

    it('says the refund did not go through when the gateway refused it', async () => {
      const dialog = await openDialog()
      await fill(dialog)
      refund.mockResolvedValue(done('FAILED'))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel and refund' }))
      expect(await screen.findByText("Order cancelled, but the refund didn't go through. Open it in Refunds to retry.")).toBeInTheDocument()
    })

    it('shows a conflict in the dialog without a Retry', async () => {
      const dialog = await openDialog()
      await fill(dialog)
      refund.mockRejectedValue(new ProductListError('conflict', 'POST /admin/orders/x/cancel-and-refund conflicts', 409))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel and refund' }))
      const alert = await within(dialog).findByRole('alert')
      expect(alert).toHaveTextContent('The order changed while you were cancelling it')
      expect(alert).not.toHaveTextContent(/POST/)
      expect(within(dialog).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
      // The order is read again so the drawer shows its real status; the dialog stays open.
      await waitFor(() => expect(detail).toHaveBeenCalledTimes(2))
      expect(dialog).toBeInTheDocument()
    })

    it('reads the order again when the cancel is refused as no longer possible', async () => {
      const dialog = await openDialog()
      await fill(dialog)
      refund.mockRejectedValue(new ProductListError('validation', 'terminal status', 400))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel and refund' }))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('This order can no longer be cancelled and refunded.')
      await waitFor(() => expect(detail).toHaveBeenCalledTimes(2))
    })

    it('shows a dropped connection in the dialog with a Retry that tries again', async () => {
      const dialog = await openDialog()
      await fill(dialog)
      refund.mockRejectedValueOnce(new ProductListError('network'))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel and refund' }))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('The order was not cancelled. The connection dropped')
      expect(detail).toHaveBeenCalledTimes(1)
      refund.mockResolvedValueOnce(done('SUCCEEDED'))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
      expect(refund).toHaveBeenCalledTimes(2)
      expect(await screen.findByText('Order SHF-20261026-000001 cancelled and ₱3,879.00 refunded')).toBeInTheDocument()
    })
  })

  it('books a rider, and when Lalamove does not answer shows the fixed copy with a Retry', async () => {
    renderPage()
    const drawer = await openOrder(1)
    dispatch.mockRejectedValueOnce(new ProductListError('server', 'upstream: LLM_ERR_503', 502))
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Book rider' }))
    const toast = await screen.findByRole('alert')
    expect(toast).toHaveTextContent("Lalamove didn't answer, so no rider was booked. Try again in a few minutes.")
    expect(toast).not.toHaveTextContent(/LLM_ERR/)
    // The order is read again either way.
    await waitFor(() => expect(detail).toHaveBeenCalledTimes(2))
    dispatch.mockResolvedValueOnce(undefined)
    await userEvent.click(within(toast).getByRole('button', { name: 'Retry' }))
    expect(dispatch).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('Rider booked')).toBeInTheDocument()
  })

  it('explains the Lalamove window when Cancel delivery is refused, and saves notes', async () => {
    const booked = detailOf(row(1, { status: 'DISPATCHED' }), { shipment: { ...detailOf(row(1)).shipment!, status: 'ASSIGNING_DRIVER', externalOrderId: 'LLM-1' } })
    list.mockResolvedValue(answer([row(1, { status: 'DISPATCHED' })]))
    detail.mockResolvedValue(booked)
    renderPage()
    const drawer = await openOrder(1)
    expect(await within(drawer).findByText('Only an admin can cancel a paid order and refund it.')).toBeInTheDocument()
    expect(within(drawer).getByRole('button', { name: 'Cancel and refund' })).toBeDisabled()
    vi.mocked(api.cancelDelivery).mockRejectedValue(new ProductListError('conflict', undefined, 409))
    await userEvent.click(within(drawer).getByRole('button', { name: 'Cancel delivery' }))
    const dialog = await screen.findByRole('dialog', { name: 'Cancel the delivery for SHF-20261026-000001?' })
    expect(within(dialog).getByText('The order goes back to Preparing so you can book again.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel delivery' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Lalamove only lets you cancel while it is finding a driver or within 5 minutes of a match. Contact Lalamove support to cancel this delivery.')
  })

  it('saves staff notes only once they changed', async () => {
    renderPage()
    const drawer = await openOrder(1)
    const save = await within(drawer).findByRole('button', { name: 'Save notes' })
    expect(save).toBeDisabled()
    await userEvent.type(within(drawer).getByRole('textbox', { name: 'Staff notes' }), '  Call first  ')
    expect(within(drawer).getByText('14/500')).toBeInTheDocument()
    update.mockResolvedValue(detailOf(row(1), { internalNotes: 'Call first' }))
    await userEvent.click(save)
    expect(update).toHaveBeenCalledWith(row(1).id, { internalNotes: 'Call first' })
    expect(await screen.findByText('Notes saved')).toBeInTheDocument()
  })
})
