import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '../components/toast/useToast'
import { SIMULATED_AUTH } from '../config/accountPolicy'
import {
  CHAT_BRAND_NAME,
  ChatError,
  displayName,
  fetchConversation,
  fetchMessages,
  markConversationRead,
  sendMessage,
  sendTyping,
  type ChatErrorKind,
  type ChatMessage,
  type ChatRole,
  type Conversation,
  type MessageSender,
  type SentAttachment,
} from '../service/chatApi'
import { conversationTopic } from '../service/chatRealtime'
import { fetchMe } from '../service/fetchMe'
import { getSession } from '../service/session'
import type { RequestOptions } from '../service/simulateRequest'
import { AvatarUploadError, deleteAvatar, uploadAvatar } from '../service/uploadAvatar'
import { compressImage } from '../utils/chatAttachments'
import { useChatRealtime } from './useChatRealtime'
import { useCurrentUser } from './useCurrentUser'
import { useSection } from './useSection'

/** A message as the thread shows it: `pending` and `failed` ones exist only here, under a local id, until the server confirms them. */
export interface ThreadMessage extends ChatMessage {
  status?: 'pending' | 'failed'
  /** Why a failed message was not sent; picks its copy. */
  failure?: ChatErrorKind
  /** The React key: the local id of a message the viewer sent, kept after the server confirms it so the bubble does not remount and animate again. */
  key?: string
  /** Percent of the attached files uploaded so far; only on a pending message that has files. */
  progress?: number
  /** Arrived or was sent after the thread showed, so its bubble animates in. */
  fresh?: boolean
}

/** A typing hint lasts this long unless the sender types again. */
export const TYPING_MS = 4000
/** At most one typing call per this long while the viewer types. */
export const TYPING_SEND_MS = 2500

interface Live {
  detail: Conversation
  messages: ThreadMessage[]
  hasMore: boolean
  selfId?: string
}

const ATTACHMENT_BUCKET = 'attachments'
/** The send failure kind for an upload that failed: a refused file is a validation failure, an expired sign-in a forbidden one. */
const UPLOAD_FAILURE: Record<string, ChatErrorKind> = { invalid: 'validation', unauthorized: 'forbidden' }

/** What a message the viewer is sending still holds: the chosen files, those already uploaded (so Retry does not upload them again) and the local previews to release. */
interface Outbox {
  files: File[]
  uploaded: SentAttachment[]
  previews: string[]
}

/** Joins messages by id, so a confirmed message and its Realtime echo are one. Oldest first. */
export function mergeMessages(current: ThreadMessage[], incoming: ThreadMessage[]) {
  const byId = new Map(current.map((message) => [message.id, message]))
  for (const message of incoming) byId.set(message.id, message)
  return [...byId.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
}

/** The thread with `arrived` merged in, where each message the viewer sent replaces its pending copy (the echo came before the reply) under the pending key. */
function mergeArrived(messages: ThreadMessage[], arrived: ChatMessage[], selfId?: string) {
  let result = messages
  const keyed: ThreadMessage[] = []
  for (const message of arrived) {
    const index = message.senderId === selfId ? result.findIndex((m) => m.status === 'pending' && m.content === message.content && m.attachments.length === message.attachments.length) : -1
    if (index >= 0) {
      keyed.push({ ...message, key: result[index].id, fresh: true })
      result = result.filter((_, n) => n !== index)
    } else keyed.push({ ...message, fresh: true })
  }
  return mergeMessages(result, keyed)
}

/** One conversation: its detail and latest messages (a section of its own), the live feed with its polling fallback, and sending with an optimistic copy. */
export function useConversation(conversationId: string) {
  const toast = useToast()
  const user = useCurrentUser()
  const role: ChatRole = user?.role ?? 'customer'
  const [live, setLive] = useState<Live | null>(null)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const liveRef = useRef<Live | null>(null)
  const lost = useRef(false)
  const [typingSender, setTypingSender] = useState<MessageSender | null>(null)
  const typingTimer = useRef<number>(undefined)
  const typingId = useRef<string>(undefined)
  const lastTyped = useRef(0)
  const outbox = useRef(new Map<string, Outbox>())
  useEffect(() => {
    const boxes = outbox.current
    return () => boxes.forEach((box) => box.previews.forEach((url) => URL.revokeObjectURL(url)))
  }, [])
  useEffect(() => {
    liveRef.current = live
  })

  const load = useCallback(
    async ({ signal }: RequestOptions) => {
      const [detail, page, selfId] = await Promise.all([
        fetchConversation(conversationId, { signal }),
        fetchMessages(conversationId, undefined, { signal }),
        fetchMe({ signal }).then(
          (me) => me.id,
          () => undefined,
        ),
      ])
      return { detail, page, selfId }
    },
    [conversationId],
  )
  const section = useSection(load)

  const loaded = section.state.status === 'success'
  useEffect(() => {
    if (section.state.status === 'success') {
      const { detail, page, selfId } = section.state.data
      setLive({ detail, messages: page.messages, hasMore: page.hasMore, selfId })
      void markConversationRead(conversationId).catch(() => {})
    } else setLive(null)
  }, [section.state, conversationId])

  const selfSender = (old: Live): MessageSender => ({ id: old.selfId ?? '', firstName: '', lastName: '', fullName: user?.name ?? null, role, avatarUrl: user?.avatarUrl ?? null })

  function clearTyping() {
    window.clearTimeout(typingTimer.current)
    typingId.current = undefined
    setTypingSender(null)
  }
  useEffect(() => () => window.clearTimeout(typingTimer.current), [])

  function onTyping(sender: MessageSender) {
    if (sender.id === liveRef.current?.selfId) return
    window.clearTimeout(typingTimer.current)
    typingId.current = sender.id
    setTypingSender(sender)
    typingTimer.current = window.setTimeout(clearTyping, TYPING_MS)
  }

  /** Tells the others the viewer is typing, at most once per TYPING_SEND_MS. */
  function notifyTyping() {
    const now = Date.now()
    if (now - lastTyped.current < TYPING_SEND_MS || (SIMULATED_AUTH && getSession()?.simulated)) return
    lastTyped.current = now
    sendTyping(conversationId)
  }

  /** Shows messages that are new to the thread, and marks it read when one of them is from someone else. */
  function receive(incoming: ChatMessage[]) {
    const old = liveRef.current
    if (!old) return
    const known = new Set(old.messages.map((message) => message.id))
    const arrived = incoming.filter((message) => !known.has(message.id))
    if (arrived.length === 0) return
    if (arrived.some((message) => message.senderId === typingId.current)) clearTyping()
    setLive((current) => current && { ...current, messages: mergeArrived(current.messages, arrived, current.selfId) })
    if (arrived.some((message) => message.senderId !== old.selfId)) {
      void markConversationRead(conversationId).catch(() => {})
      // A reply means they have read the thread: refresh the detail so the read receipt moves.
      refreshDetail()
    }
  }

  /** Reads the detail again so the other side's read time (the "Seen" line and tiny avatar) catches up. */
  const refreshDetail = () => void fetchConversation(conversationId).then((detail) => setLive((current) => current && { ...current, detail }), () => {})

  const sync = () => {
    void fetchMessages(conversationId).then((page) => receive(page.messages), () => {})
    // The viewer's last message is still unseen: the other side may have read it since, and nothing else would tell us.
    const old = liveRef.current
    const last = old?.messages[old.messages.length - 1]
    const otherReadAt = role !== 'customer' ? old?.detail.customerReadAt : old?.detail.staffReadAt
    if (last && !last.status && last.senderId === old?.selfId && (!otherReadAt || Date.parse(otherReadAt) < Date.parse(last.createdAt))) refreshDetail()
  }

  const connection = useChatRealtime({
    topic: conversationTopic(conversationId),
    enabled: loaded,
    onMessage: (message) => {
      if (message.conversationId === conversationId) receive([message])
    },
    onSync: sync,
    onTyping,
    onRead: refreshDetail,
  })

  useEffect(() => {
    if (connection === 'connected') lost.current = false
    else if (connection === 'reconnecting' && !lost.current) {
      lost.current = true
      toast.show({ kind: 'error', message: 'Connection lost. We are reconnecting; messages you send now may be delayed.' })
    }
  }, [connection, toast])

  const setProgress = (id: string, progress: number) => setLive((old) => old && { ...old, messages: old.messages.map((m) => (m.id === id ? { ...m, progress } : m)) })

  /** Deletes what this message uploaded (best effort); the files are no use once it is refused or removed. */
  function dropUploads(box: Outbox) {
    const selfId = liveRef.current?.selfId
    for (const { url } of box.uploaded.splice(0)) if (selfId) void deleteAvatar(url, selfId, ATTACHMENT_BUCKET)
  }

  function release(id: string) {
    outbox.current.get(id)?.previews.forEach((url) => URL.revokeObjectURL(url))
    outbox.current.delete(id)
  }

  async function deliver(id: string, content: string) {
    const box = outbox.current.get(id)
    try {
      if (box && box.uploaded.length < box.files.length) {
        const selfId = liveRef.current?.selfId ?? (await fetchMe()).id
        for (let i = box.uploaded.length; i < box.files.length; i++) {
          const file = await compressImage(box.files[i])
          const url = await uploadAvatar(file, selfId, (percent) => setProgress(id, Math.round((i * 100 + percent) / box.files.length)), undefined, ATTACHMENT_BUCKET)
          box.uploaded.push({ url, fileName: file.name.slice(0, 255), mimeType: file.type, sizeBytes: file.size })
        }
      }
      const sent = box?.uploaded.length ? await sendMessage(conversationId, content, box.uploaded) : await sendMessage(conversationId, content)
      release(id)
      setLive((old) => old && { ...old, messages: mergeMessages(old.messages.filter((m) => m.id !== id), [{ ...sent, key: id, fresh: true }]) })
    } catch (e) {
      const failure = e instanceof ChatError ? e.kind : e instanceof AvatarUploadError ? (UPLOAD_FAILURE[e.kind] ?? e.kind) : 'network'
      if (failure === 'validation' && box) dropUploads(box)
      setLive((old) => old && { ...old, messages: old.messages.map((m) => (m.id === id ? { ...m, status: 'failed', failure, progress: undefined } : m)) })
      // A block that started after this thread loaded: refresh the detail so the composer shows it. A failed refresh changes nothing.
      if (failure === 'forbidden') {
        const detail = await fetchConversation(conversationId).catch(() => undefined)
        if (detail) setLive((old) => old && { ...old, detail })
      }
    }
  }

  function send(content: string, files: File[] = []) {
    if (!live) return
    const id = `pending-${crypto.randomUUID()}`
    const now = new Date().toISOString()
    const previews = files.map((file) => URL.createObjectURL(file))
    if (files.length) outbox.current.set(id, { files, uploaded: [], previews })
    const attachments = files.map((file, index) => ({ id: `${id}-${index}`, url: previews[index], type: file.type.startsWith('video/') ? ('VIDEO' as const) : ('IMAGE' as const), mimeType: file.type, fileName: file.name, sizeBytes: file.size, displayOrder: index, createdAt: now }))
    const pending: ThreadMessage = { id, conversationId, senderId: live.selfId ?? '', content, attachments, createdAt: now, updatedAt: now, sender: selfSender(live), status: 'pending', ...(files.length && { progress: 0 }), fresh: true }
    setLive((old) => old && { ...old, messages: mergeMessages(old.messages, [pending]) })
    return deliver(id, content)
  }

  /** Sends a failed message again. The API has no way to tell it from a new one, so a copy that did reach the server shows up twice. Files already uploaded are not uploaded again. */
  function retrySend(id: string) {
    const failed = live?.messages.find((m) => m.id === id && m.status === 'failed')
    if (!failed) return
    const box = outbox.current.get(id)
    setLive((old) => old && { ...old, messages: old.messages.map((m) => (m.id === id ? { ...m, status: 'pending', failure: undefined, ...(box && { progress: Math.round((box.uploaded.length * 100) / box.files.length) }) } : m)) })
    return deliver(id, failed.content)
  }

  function removeFailed(id: string) {
    const box = outbox.current.get(id)
    if (box) dropUploads(box)
    release(id)
    setLive((old) => old && { ...old, messages: old.messages.filter((m) => m.id !== id) })
  }

  async function loadEarlier() {
    const oldest = live?.messages.find((m) => !m.status)
    if (!oldest || loadingEarlier) return
    setLoadingEarlier(true)
    try {
      const page = await fetchMessages(conversationId, oldest.createdAt)
      setLive((old) => old && { ...old, messages: mergeMessages(old.messages, page.messages), hasMore: page.hasMore })
    } catch {
      toast.show({ kind: 'error', message: 'We couldn’t load earlier messages. The connection may have dropped. Press Load earlier messages to try again.' })
    } finally {
      setLoadingEarlier(false)
    }
  }

  return {
    // A loaded answer is shown once it has been copied into `live`, so the skeleton stays up for that one render.
    section: { state: section.state.status === 'success' && !live ? ({ status: 'loading' } as const) : section.state, retry: section.retry },
    detail: live?.detail,
    messages: live?.messages ?? [],
    selfId: live?.selfId,
    hasMore: live?.hasMore ?? false,
    loadingEarlier,
    loadEarlier,
    connectionState: connection,
    sending: live?.messages.some((m) => m.status === 'pending') ?? false,
    send,
    retrySend,
    removeFailed,
    typingName: typingSender ? (role !== 'customer' || typingSender.role === 'customer' ? displayName(typingSender) : CHAT_BRAND_NAME) : undefined,
    notifyTyping,
  }
}
