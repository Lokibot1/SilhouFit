import { useReducedMotion } from 'motion/react'
import { Fragment, useLayoutEffect, useRef, type ReactNode } from 'react'
import type { ThreadMessage } from '../../hooks/useConversation'
import { lastSeenId, lastSentId, needsTimeDivider } from '../../utils/chatThread'
import { formatChatDay, formatMessageTime, manilaDay } from '../../utils/format'
import { SpinnerIcon } from '../form/icons'
import { SECONDARY_BUTTON_SM } from '../ui/buttonStyles'
import { MessageBubble } from './MessageBubble'

/** How far from the bottom (px) still counts as reading the latest message. */
const NEAR_BOTTOM = 96

interface MessageListProps {
  messages: ThreadMessage[]
  selfId?: string
  /** The viewer is staff: real sender names and roles instead of KRAL. */
  staff?: boolean
  /** The viewer cannot send (messaging blocked): failed messages offer Remove only. */
  blocked?: boolean
  /** The dock's small window: smaller text and pictures. */
  compact?: boolean
  /** When the other person last read the thread, and who they are: their tiny avatar shows under the viewer's last message once they have read it. */
  otherReadAt?: string | null
  other?: { name: string; avatar: ReactNode }
  hasMore: boolean
  loadingEarlier: boolean
  onLoadEarlier: () => void
  onRetry: (id: string) => void
  onRemove: (id: string) => void
}

/** The thread: oldest at the top, a date separator per day. It follows new messages only while the reader is near the bottom. */
export function MessageList({ messages, selfId, staff, blocked, compact, otherReadAt, other, hasMore, loadingEarlier, onLoadEarlier, onRetry, onRemove }: MessageListProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const previous = useRef({ first: '', height: 0 })
  const reduced = useReducedMotion()
  const sentId = lastSentId(messages, selfId)
  const seenId = lastSeenId(messages, selfId, otherReadAt)

  useLayoutEffect(() => {
    const element = scroller.current!
    const first = messages[0]?.id ?? ''
    const last = messages[messages.length - 1]
    if (previous.current.first && first !== previous.current.first) {
      // Earlier messages were added above: keep what the reader was looking at in place.
      element.scrollTop += element.scrollHeight - previous.current.height
    } else if (nearBottom.current || (last && last.senderId === selfId)) {
      // The first view jumps to the latest message; after that it glides, unless the reader prefers less motion.
      element.scrollTo({ top: element.scrollHeight, behavior: previous.current.height === 0 || reduced ? 'auto' : 'smooth' })
    }
    previous.current = { first, height: element.scrollHeight }
  }, [messages, selfId, reduced])

  return (
    <div
      ref={scroller}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
        nearBottom.current = scrollHeight - scrollTop - clientHeight < NEAR_BOTTOM
      }}
      className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-3 pt-4 pb-2 sm:px-4"
    >
      {hasMore && (
        <div className="mb-4 flex justify-center">
          <button type="button" onClick={onLoadEarlier} disabled={loadingEarlier} aria-busy={loadingEarlier} className={SECONDARY_BUTTON_SM}>
            {loadingEarlier && <SpinnerIcon />}
            Load earlier messages
          </button>
        </div>
      )}
      <div role="log" aria-live="polite" aria-label="Messages">
        <ol className="grid grid-cols-[minmax(0,1fr)] gap-3">
        {messages.map((message, index) => (
          <Fragment key={message.key ?? message.id}>
            {(index === 0 || manilaDay(message.createdAt) !== manilaDay(messages[index - 1].createdAt)) && (
              <li role="separator" className="font-ui py-1 text-center text-sm text-fg-muted">
                {formatChatDay(message.createdAt)}
              </li>
            )}
            {needsTimeDivider(messages[index - 1], message) && (
              <li role="separator" className="font-ui text-center text-xs text-fg-muted tabular-nums">
                <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt)}</time>
              </li>
            )}
            <MessageBubble message={message} enter={message.fresh} mine={message.senderId === selfId} staff={staff} blocked={blocked} compact={compact} last={message.id === sentId} seen={message.id === seenId && other && otherReadAt ? { ...other, at: otherReadAt } : undefined} onRetry={onRetry} onRemove={onRemove} />
          </Fragment>
        ))}
        </ol>
      </div>
      {messages.length === 0 && (
        <p className="py-10 text-center text-base text-fg-muted">
          No messages yet. Write the first message below.
        </p>
      )}
    </div>
  )
}
