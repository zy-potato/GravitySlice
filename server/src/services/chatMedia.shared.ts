import type { PoolClient } from 'pg'
import type {
  ChatImageAttachment,
  ChatMessageAttachmentInput,
  ChatMessageType,
  ChatVideoAttachment,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { chatMessagePreviewText, isGsStickerId, type GsStickerId } from '@/lib/gsStickers'

import type { ChatImageRow, MediaVideoRow } from './media.service'

const CHAT_IMAGE_REF_RE = /^\/api\/chat-media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
const CHAT_VIDEO_REF_RE = /^\/api\/chat-media\/video\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
const CHAT_VIDEO_POSTER_RE =
  /^\/api\/chat-media\/video\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/poster$/i

export type ValidatedChatAttachment =
  | { kind: 'image'; mediaId: string }
  | { kind: 'video'; mediaId: string }
  | { kind: 'sticker'; stickerId: GsStickerId }

export function validateChatAttachment(raw: unknown): ValidatedChatAttachment | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DataError('消息附件格式无效', 'invalid_input')
  }
  const att = raw as Partial<ChatMessageAttachmentInput>
  if (att.type === 'image') {
    const ref = att.image?.ref
    const m = typeof ref === 'string' ? CHAT_IMAGE_REF_RE.exec(ref) : null
    if (!m?.[1]) throw new DataError('图片信息无效，请重新选择', 'invalid_input')
    return { kind: 'image', mediaId: m[1].toLowerCase() }
  }
  if (att.type === 'video') {
    const ref = att.video?.ref
    const posterRef = att.video?.posterRef
    const m = typeof ref === 'string' ? CHAT_VIDEO_REF_RE.exec(ref) : null
    const mp = typeof posterRef === 'string' ? CHAT_VIDEO_POSTER_RE.exec(posterRef) : null
    if (!m?.[1] || !mp?.[1] || m[1].toLowerCase() !== mp[1].toLowerCase()) {
      throw new DataError('视频信息无效，请重新选择', 'invalid_input')
    }
    return { kind: 'video', mediaId: m[1].toLowerCase() }
  }
  if (att.type === 'sticker') {
    if (!isGsStickerId(att.stickerId)) {
      throw new DataError('贴纸不存在', 'invalid_input')
    }
    return { kind: 'sticker', stickerId: att.stickerId }
  }
  throw new DataError('不支持的消息附件类型', 'invalid_input')
}

export async function claimChatAttachment(
  client: PoolClient,
  senderId: string,
  target: { conversationId?: string; roomId?: string },
  parsed: ValidatedChatAttachment | null,
): Promise<{
  msgType: ChatMessageType
  mediaId: string | null
  mediaMeta: ChatImageAttachment | ChatVideoAttachment | null
  stickerId: GsStickerId | null
}> {
  if (!parsed) {
    return { msgType: 'text', mediaId: null, mediaMeta: null, stickerId: null }
  }
  if (parsed.kind === 'sticker') {
    return { msgType: 'sticker', mediaId: null, mediaMeta: null, stickerId: parsed.stickerId }
  }
  if (parsed.kind === 'image') {
    const res = await client.query<ChatImageRow>(`SELECT * FROM chat_images WHERE id = $1 FOR UPDATE`, [parsed.mediaId])
    const row = res.rows[0]
    if (!row || row.uploader_id !== senderId || row.status !== 'ready') {
      throw new DataError('图片已过期或未上传完成，请重试', 'invalid_input')
    }
    await client.query(
      `UPDATE chat_images SET status = 'attached', conversation_id = $2, room_id = $3 WHERE id = $1`,
      [row.id, target.conversationId ?? null, target.roomId ?? null],
    )
    return {
      msgType: 'image',
      mediaId: row.id,
      mediaMeta: {
        ref: `/api/chat-media/${row.id}`,
        width: row.width,
        height: row.height,
      },
      stickerId: null,
    }
  }

  const res = await client.query<MediaVideoRow>(`SELECT * FROM media_videos WHERE id = $1 FOR UPDATE`, [parsed.mediaId])
  const row = res.rows[0]
  if (!row || row.uploader_id !== senderId || row.purpose !== 'chat' || row.status !== 'ready') {
    throw new DataError('视频已过期或未处理完成，请重试', 'invalid_input')
  }
  await client.query(
    `UPDATE media_videos SET status = 'attached', conversation_id = $2, room_id = $3 WHERE id = $1`,
    [row.id, target.conversationId ?? null, target.roomId ?? null],
  )
  return {
    msgType: 'video',
    mediaId: row.id,
    mediaMeta: {
      ref: `/api/chat-media/video/${row.id}`,
      posterRef: `/api/chat-media/video/${row.id}/poster`,
      width: row.width,
      height: row.height,
      durationMs: row.duration_ms,
    },
    stickerId: null,
  }
}

export function extractChatMediaFields(row: {
  msg_type?: string | null
  media_meta?: unknown
  sticker_id?: string | null
}): {
  type?: ChatMessageType
  image?: ChatImageAttachment | null
  video?: ChatVideoAttachment | null
  stickerId?: GsStickerId | null
} {
  const t = row.msg_type
  if (t === 'image' && row.media_meta && typeof row.media_meta === 'object') {
    return { type: 'image', image: row.media_meta as ChatImageAttachment }
  }
  if (t === 'video' && row.media_meta && typeof row.media_meta === 'object') {
    return { type: 'video', video: row.media_meta as ChatVideoAttachment }
  }
  if (t === 'sticker' && isGsStickerId(row.sticker_id)) {
    return { type: 'sticker', stickerId: row.sticker_id }
  }
  return {}
}

export function previewForChatMessage(row: {
  msg_type?: string | null
  text: string
  sticker_id?: string | null
}): string {
  const t = row.msg_type === 'image' || row.msg_type === 'video' || row.msg_type === 'sticker' ? row.msg_type : 'text'
  return chatMessagePreviewText({ type: t, text: row.text, stickerId: row.sticker_id })
}
