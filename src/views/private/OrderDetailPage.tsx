import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useParams } from 'react-router-dom'
import { BoxIcon, CartArrowIcon, DownloadIcon, MessageIcon, SpinnerIcon, StoreIcon } from '../../components/form/icons'
import { CancelOrderModal } from '../../components/orders/CancelOrderModal'
import { OrderReviewSection } from '../../components/orders/OrderReviewSection'
import { OrderStatusChip } from '../../components/orders/OrderStatusChip'
import { OrderTimeline } from '../../components/orders/OrderTimeline'
import { OrdersBreadcrumb } from '../../components/orders/OrdersBreadcrumb'
import { OrderDetailSkeleton } from '../../components/orders/OrdersSkeleton'
import { KRAL_CONFIRM, KRAL_DANGER, KRAL_PRIMARY, KRAL_SECONDARY } from '../../components/shop/shopControls'
import { useToast } from '../../components/toast/useToast'
import { PhotoImg } from '../../components/ui/PhotoImg'
import { SampleDataBadge } from '../../components/ui/SampleDataBadge'
import { useBuyAgain } from '../../hooks/useBuyAgain'
import { useCancelOrder } from '../../hooks/useCancelOrder'
import { useCurrentUser } from '../../hooks/useCurrentUser'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { useMetaDescription } from '../../hooks/useMetaDescription'
import { useOrder } from '../../hooks/useOrders'
import { confirmOrderReceived, createCheckoutSession, OrdersError, usesSampleOrders, type CustomerOrder } from '../../service/ordersApi'
import { formatOrderTime, formatPeso, variantLabel } from '../../utils/format'
import { notificationSentence } from '../../utils/notifications'
import { adaptOrderToReceipt, buildTimeline, canBuyAgain, canCancel, canPay, hasShipped, paymentStatusLabel, shipmentEventLabel, trackingLink } from '../../utils/orders'

const DESCRIPTION = 'Follow one SilhouFit order: where it is now, what is in it, what you paid, where it is going, and what you can do next, such as cancelling or buying again.'

const SECTION = 'border border-kral-rule p-5'
const HEADING = 'font-kral-display text-lg leading-[1.05] font-extrabold text-kral-fg uppercase sm:text-xl'
const MUTED = 'font-kral-mono text-base text-kral-muted md:text-sm'

function Row({ label, children, strong = false }: { label: string; children: ReactNode; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${strong ? 'font-medium text-kral-fg' : ''}`}>
      <dt className="text-kral-muted">{label}</dt>
      <dd className="min-w-0 text-right tabular-nums">{children}</dd>
    </div>
  )
}

const UPDATES_SHOWN = 3

/** The courier's updates, latest first. Only the latest few show until the customer asks for the rest. */
function DeliveryUpdates({ events }: { events: CustomerOrder['shipmentEvents'] }) {
  const [expanded, setExpanded] = useState(false)
  const shown = expanded ? events : events.slice(0, UPDATES_SHOWN)
  const hidden = events.length - UPDATES_SHOWN
  return (
    <>
      <h3 className="font-kral-mono mt-4 text-base font-medium text-kral-fg uppercase md:text-sm">Delivery updates</h3>
      <ol id="delivery-updates" className="font-kral-mono mt-2 space-y-2 border-l border-kral-rule pl-4 text-base md:text-sm">
        {shown.map((event, index) => (
          <li key={event.id} className={index === 0 ? 'text-kral-fg' : 'text-kral-muted'}>
            <p className={index === 0 ? 'font-medium' : ''}>{shipmentEventLabel(event.status)}</p>
            <time dateTime={event.at} className="tabular-nums">
              {formatOrderTime(event.at)}
            </time>
          </li>
        ))}
      </ol>
      {hidden > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="delivery-updates"
          onClick={() => setExpanded((open) => !open)}
          className="kral-focus font-kral-mono mt-1 inline-flex min-h-11 items-center text-base font-medium text-kral-fg uppercase underline underline-offset-4 hover:text-kral-red-ink md:text-sm"
        >
          {expanded ? 'View less' : `View more (${hidden})`}
        </button>
      )}
    </>
  )
}

function OrderBody({ order, onCancel, onRefresh, onUpdate }: { order: CustomerOrder; onCancel: (order: CustomerOrder) => void; onRefresh: () => void; onUpdate: (order: CustomerOrder) => void }) {
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const { busy, buyAgain } = useBuyAgain()
  const [downloading, setDownloading] = useState(false)
  const [receiptFailed, setReceiptFailed] = useState(false)
  const [paying, setPaying] = useState(false)
  const [payFailed, setPayFailed] = useState(false)
  // The payment service says it already has the payment while the order still reads unpaid: the order is catching up.
  const [alreadyPaid, setAlreadyPaid] = useState(false)
  const { shipment } = order
  const track = trackingLink(order)
  const payable = canPay(order) && !usesSampleOrders() && !alreadyPaid

  async function payNow() {
    if (paying) return
    setPaying(true)
    setPayFailed(false)
    try {
      window.location.assign(await createCheckoutSession(order.id))
    } catch (problem) {
      if (problem instanceof OrdersError && problem.kind === 'already-paid') {
        setAlreadyPaid(true)
        toast.show({ kind: 'success', message: 'Your payment was received. Your order is updating.' })
        onRefresh()
      } else setPayFailed(true)
      setPaying(false)
    }
  }

  async function confirmReceived() {
    if (confirming) return
    setConfirming(true)
    setConfirmError(null)
    try {
      const updated = await confirmOrderReceived(order.id)
      toast.show({ kind: 'success', message: `Thanks! Order ${updated.orderNumber} is marked as received.` })
      onUpdate(updated)
    } catch (failure) {
      const kind = failure instanceof OrdersError ? failure.kind : 'server'
      setConfirmError(
        kind === 'network'
          ? "We couldn't save your confirmation because the connection dropped. Check your connection, then press Confirm order received again."
          : "We couldn't save your confirmation because something went wrong on our side. Press Confirm order received to try again.",
      )
    } finally {
      setConfirming(false)
    }
  }

  async function downloadReceipt() {
    if (downloading) return
    setDownloading(true)
    setReceiptFailed(false)
    try {
      const { renderReceiptPdf } = await import('../../utils/receiptPdf')
      const url = URL.createObjectURL(await renderReceiptPdf(adaptOrderToReceipt(order)))
      const link = document.createElement('a')
      link.href = url
      link.download = `SilhouFit-receipt-${order.orderNumber}.pdf`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast.show({ kind: 'success', message: 'Receipt downloaded.' })
    } catch {
      setReceiptFailed(true)
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
      <div className="min-w-0 space-y-6">
        {order.status === 'CANCELLED' && (
          <div role="status" className={`${SECTION} border-kral-muted`}>
            <h2 className="font-kral-mono text-base font-medium text-kral-fg uppercase">This order was cancelled</h2>
            <p className={`${MUTED} mt-1`}>
              {order.cancelledAt && <span className="tabular-nums">Cancelled {formatOrderTime(order.cancelledAt)}. </span>}
              {order.cancellationReason ? <>Reason: {order.cancellationReason}</> : 'No reason was given.'}
            </p>
          </div>
        )}

        {order.status === 'DELIVERED' && (
          <section aria-labelledby="order-received" className={`${SECTION} border-kral-fg`}>
            <h2 id="order-received" className={HEADING}>
              {order.receivedAt ? 'Order received' : 'Did your order arrive?'}
            </h2>
            {order.receivedAt ? (
              <p role="status" className={`${MUTED} mt-2`}>
                You confirmed you received this order on <span className="tabular-nums">{formatOrderTime(order.receivedAt)}</span>.
              </p>
            ) : (
              <>
                <p className={`${MUTED} mt-2`}>The courier marked this order as delivered. Confirm once the parcel is in your hands, or contact the seller if something is wrong.</p>
                <button type="button" onClick={() => void confirmReceived()} disabled={confirming} aria-busy={confirming} className={`${KRAL_CONFIRM} mt-4 w-fit`}>
                  {confirming && <SpinnerIcon />}
                  Confirm order received
                </button>
                {confirmError && (
                  <p role="alert" className="font-kral-mono mt-3 text-base leading-snug text-danger md:text-sm">
                    {confirmError}
                  </p>
                )}
              </>
            )}
          </section>
        )}

        {hasShipped(order) && shipment && (
          <section aria-labelledby="order-delivery" className={SECTION}>
            <h2 id="order-delivery" className={`${HEADING} flex items-center gap-2`}>
              <BoxIcon />
              Delivery
            </h2>
            <dl className="font-kral-mono mt-3 space-y-1 text-base md:text-sm">
              <Row label="Courier">{[shipment.courier, shipment.serviceType].filter(Boolean).join(' · ')}</Row>
              {shipment.driverName && <Row label="Driver">{shipment.driverName}</Row>}
              {shipment.driverPlate && <Row label="Plate number">{shipment.driverPlate}</Row>}
              {/* The rider's number is only for the last leg. */}
              {order.status === 'OUT_FOR_DELIVERY' && shipment.driverPhone && (
                <Row label="Driver phone">
                  <a href={`tel:${shipment.driverPhone}`} className="kral-focus inline-flex min-h-11 items-center underline underline-offset-4 hover:text-kral-red-ink">
                    {shipment.driverPhone}
                  </a>
                </Row>
              )}
            </dl>
            {order.shipmentEvents.length > 0 && <DeliveryUpdates events={order.shipmentEvents} />}
            {track && (
              <>
                {/* The courier's own tracking page, shown in place. The block behind it holds the space while it loads. */}
                <div className="mt-4 h-72 border border-kral-rule bg-kral-porcelain sm:h-96 shortest:h-56 dark:bg-kral-graphite">
                  <iframe
                    src={track}
                    title="Live delivery map"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    sandbox="allow-scripts allow-same-origin allow-popups"
                    className="size-full"
                  />
                </div>
                {/* The courier may refuse to be shown inside another page, and that cannot be detected, so the page is always one click away. */}
                <a href={track} target="_blank" rel="noopener noreferrer" className="kral-focus font-kral-mono mt-2 inline-flex min-h-11 items-center text-base font-medium text-kral-fg uppercase underline underline-offset-4 hover:text-kral-red-ink md:text-sm">
                  Map not showing? Open it in a new tab
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </>
            )}
          </section>
        )}

        <section aria-labelledby="order-progress" className={SECTION}>
          <h2 id="order-progress" className={`${HEADING} mb-4`}>
            Order progress
          </h2>
          <OrderTimeline steps={buildTimeline(order)} />
        </section>

        <section aria-labelledby="order-items" className={SECTION}>
          <h2 id="order-items" className={HEADING}>
            Items ({order.items.length})
          </h2>
          <ul className="mt-4 space-y-4">
            {order.items.map((item) => (
              <li key={item.id} className="flex min-w-0 gap-4">
                <PhotoImg tone="kral" src={item.imageUrl} alt={item.name} loading="lazy" className="h-24 w-18 shrink-0 object-cover" />
                <div className="font-kral-mono min-w-0 flex-1">
                  <h3 className="font-kral-display text-sm leading-tight font-extrabold [overflow-wrap:anywhere] text-kral-fg uppercase sm:text-base">{item.name}</h3>
                  {variantLabel(item.size, item.color) && <p className={`${MUTED} mt-1`}>{variantLabel(item.size, item.color)}</p>}
                  <div className="mt-2 text-right tabular-nums">
                    <p className="text-base text-kral-muted md:text-sm">
                      {formatPeso(item.unitPrice)} × {item.qty}
                    </p>
                    <p className="text-base font-medium text-kral-fg">{formatPeso(item.total)}</p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* A sample account's orders have made-up ids the reviews API would reject, so it gets no review section. */}
        {order.status === 'DELIVERED' && !usesSampleOrders() && <OrderReviewSection order={order} />}

        {order.sellerNotes && (
          <section aria-labelledby="order-seller-note" className={SECTION}>
            <h2 id="order-seller-note" className={HEADING}>
              Note to seller
            </h2>
            <p className={`${MUTED} mt-3 break-words text-kral-fg`}>{order.sellerNotes}</p>
          </section>
        )}

        {order.courierNotes && (
          <section aria-labelledby="order-courier-note" className={SECTION}>
            <h2 id="order-courier-note" className={HEADING}>
              Delivery notes
            </h2>
            <p className={`${MUTED} mt-3 break-words text-kral-fg`}>{order.courierNotes}</p>
          </section>
        )}
      </div>

      <aside aria-labelledby="order-summary" className={`${SECTION} space-y-4 lg:sticky lg:top-[calc(4rem+var(--site-header-extra,0px))]`}>
        <h2 id="order-summary" className={HEADING}>
          Order summary
        </h2>
        <dl className="font-kral-mono space-y-1 text-base md:text-sm">
          <Row label="Subtotal">{formatPeso(order.subtotal)}</Row>
          <Row label="Shipping">{order.shipping === 0 ? 'Free' : formatPeso(order.shipping)}</Row>
          {order.discount > 0 && <Row label="Discount">−{formatPeso(order.discount)}</Row>}
          <Row label="Total" strong>
            {formatPeso(order.total)}
          </Row>
          <Row label="Payment">{order.status === 'CANCELLED' && order.paymentStatus === 'PAID' ? 'Refund in progress' : paymentStatusLabel(order.paymentStatus)}</Row>
        </dl>

        <div className="border-t border-kral-rule pt-4">
          <h3 className="font-kral-mono text-base font-medium text-kral-fg uppercase md:text-sm">Delivering to</h3>
          <address className={`${MUTED} mt-1 leading-snug break-words not-italic`}>
            <span className="block font-medium text-kral-fg">{order.address.recipientName}</span>
            <span className="block tabular-nums">{order.address.phone}</span>
            <span className="block">{order.address.line}</span>
            <span className="block">
              {order.address.city} {order.address.postalCode}
            </span>
          </address>
        </div>

        {order.status === 'PENDING_PAYMENT' && <p className={`${MUTED} border-t border-kral-rule pt-4`}>This order is waiting for payment. It is held for a while, so pay now or cancel it below.</p>}
        {order.status === 'PAYMENT_FAILED' && <p className={`${MUTED} border-t border-kral-rule pt-4`}>Your last payment did not go through. You can try again.</p>}

        <div className="flex flex-col gap-3 border-t border-kral-rule pt-4">
          {payable && (
            <button type="button" onClick={() => void payNow()} disabled={paying} aria-busy={paying} className={KRAL_PRIMARY}>
              {paying && <SpinnerIcon />}
              Pay now
            </button>
          )}
          {alreadyPaid && order.status === 'PENDING_PAYMENT' && (
            <p role="status" className="font-kral-mono text-base leading-snug text-kral-fg md:text-sm">
              We received your payment, but this order has not caught up yet. This can take a few minutes. This page updates on its own, so there is nothing to pay again.
            </p>
          )}
          {payFailed && (
            <p role="alert" className="font-kral-mono text-base leading-snug text-danger md:text-sm">
              We couldn&apos;t open the payment page. The payment service did not answer, so nothing was charged. Press Pay now to try again.
            </p>
          )}
          {canBuyAgain(order) && (
            <button type="button" onClick={() => void buyAgain(order)} disabled={busy === order.id} aria-busy={busy === order.id} className={KRAL_SECONDARY}>
              {busy === order.id ? <SpinnerIcon /> : <CartArrowIcon size={16} />}
              Buy again
            </button>
          )}
          {order.status !== 'CANCELLED' && (
            <button type="button" onClick={() => void downloadReceipt()} disabled={downloading} aria-busy={downloading} className={KRAL_SECONDARY}>
              {downloading ? <SpinnerIcon /> : <DownloadIcon />}
              Download receipt
            </button>
          )}
          <Link to="/messages" className={KRAL_SECONDARY}>
            <MessageIcon size={16} />
            Contact seller
          </Link>
          {canCancel(order) && !alreadyPaid && (
            <button type="button" onClick={() => onCancel(order)} className={KRAL_DANGER}>
              Cancel order
            </button>
          )}
          {receiptFailed && (
            <p role="alert" className="font-kral-mono text-base leading-snug text-danger md:text-sm">
              We couldn&apos;t make your receipt. Something went wrong while building the PDF. Press Download receipt to try again.
            </p>
          )}
        </div>
      </aside>
    </div>
  )
}

/** One order; the id is the page's, so the whole page is keyed by it. */
function OrderPage({ id }: { id: string }) {
  const user = useCurrentUser()
  const { pathname, search } = useLocation()
  const { status, order, retry, refresh, update } = useOrder(id, !!user)
  const cancel = useCancelOrder((next) => (next ? update(next) : refresh()))
  const heading = useRef<HTMLHeadingElement>(null)
  useDocumentTitle(order ? `Order ${order.orderNumber} — SilhouFit` : 'Your order — SilhouFit')
  useMetaDescription(DESCRIPTION)

  // A status that changes while the page is open (polling, or the shopper's own cancel) is read out politely, without moving focus.
  const [announcement, setAnnouncement] = useState('')
  const lastStatus = useRef(order?.status)
  const nowStatus = order?.status
  useEffect(() => {
    if (!nowStatus) return
    if (lastStatus.current && lastStatus.current !== nowStatus) setAnnouncement(`${notificationSentence(nowStatus)}.`)
    lastStatus.current = nowStatus
  }, [nowStatus])

  // The heading is read out once the order (or why there is none) is on screen.
  const settled = status !== 'loading'
  useEffect(() => {
    if (settled) heading.current?.focus({ preventScroll: true })
  }, [settled])

  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />
  if (status === 'loading') return <OrderDetailSkeleton />

  return (
    <div className="mx-auto max-w-6xl px-6 pt-18 pb-24 2xl:max-w-[88rem]">
      <OrdersBreadcrumb current={order?.orderNumber ?? 'Order'} orders />
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 ref={heading} tabIndex={-1} className="font-kral-display min-w-0 text-xl leading-[1.05] font-extrabold [overflow-wrap:anywhere] text-kral-fg uppercase outline-none sm:text-3xl lg:text-4xl">
          {order ? order.orderNumber : status === 'not-found' ? 'Order not found' : 'Your order'}
        </h1>
        {order && <OrderStatusChip status={order.status} />}
        {order && usesSampleOrders() && <SampleDataBadge tone="kral" reason="This order is a placeholder for this test account. Cancelling it only changes this tab." />}
      </div>

      {status === 'not-found' && (
        <div className="mt-6 border border-kral-rule p-6 sm:p-8">
          <h2 className="font-kral-display text-xl leading-[1.05] font-extrabold text-kral-fg uppercase sm:text-2xl">We can&apos;t find this order</h2>
          <p className="font-kral-mono mt-3 max-w-xl text-base leading-relaxed text-kral-muted">
            It may belong to another account, or the link may be wrong. Open My orders to find yours.
          </p>
          <Link to="/orders" className={`${KRAL_PRIMARY} mt-6 w-fit`}>
            <StoreIcon />
            Back to my orders
          </Link>
        </div>
      )}

      {status === 'error' && !order && (
        <div role="alert" className="mt-6 border border-kral-rule p-6 sm:p-8">
          <h2 className="font-kral-display text-xl leading-[1.05] font-extrabold text-kral-fg uppercase sm:text-2xl">This order did not load</h2>
          <p className="font-kral-mono mt-3 max-w-xl text-base leading-relaxed text-kral-muted">
            The request for this order failed, most likely because the connection dropped or the service is briefly unavailable. Your order is safe. Check your connection, then try again.
          </p>
          <button type="button" onClick={retry} className={`${KRAL_PRIMARY} mt-6 w-fit`}>
            Try again
          </button>
        </div>
      )}

      {order && <OrderBody order={order} onCancel={cancel.open} onRefresh={refresh} onUpdate={update} />}

      <CancelOrderModal
        open={cancel.target !== null}
        orderNumber={cancel.target?.orderNumber ?? ''}
        pending={cancel.pending}
        error={cancel.error}
        onClose={cancel.close}
        onConfirm={(reason) => void cancel.confirm(reason)}
      />
    </div>
  )
}

export function OrderDetailPage() {
  const { id = '' } = useParams()
  return <OrderPage key={id} id={id} />
}
