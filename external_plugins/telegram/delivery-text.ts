/**
 * What may leave a server for the conversation, shared byte-for-byte by the
 * telegram and discord servers (see discord/shared-parity.test.ts).
 */
import { sanitizeMetaText } from './meta-text'

// Spaces, invisible characters and slashes a reader would look straight past.
const TAG_GAP = String.raw`[\s/\\\p{Default_Ignorable_Code_Point}]*`
const TAG_NAME = [...'channel'].join(String.raw`\p{Default_Ignorable_Code_Point}*`)
// Followed by any of these it is another name (`channels`, `channel_id`), which
// ordinary code and messages are full of.
const LONGER_NAME = String.raw`[\w.:-]`
const CHANNEL_TAG_START = new RegExp(`<(?=${TAG_GAP}${TAG_NAME}(?!${LONGER_NAME}))`, 'giu')

/**
 * Keep user-controlled text from reading as a <channel> tag of its own. The
 * harness is not known to escape tag bodies, and a forged tag could carry any
 * attribute. A generic such as `Array<Channel>` cannot be told apart from a tag
 * and is changed too.
 *
 * @param text - Text headed for the conversation.
 * @returns The text with the `<` of every channel tag replaced by `‹`.
 */
export function neutralizeChannelTags(text: string): string {
  return text.replace(CHANNEL_TAG_START, '‹')
}

/**
 * Make one channel notification safe to send: no tag in its body, nothing in an
 * attribute value that could end the attribute.
 *
 * @param delivery - The notification body and attributes.
 * @returns A sanitized copy.
 */
export function sanitizeDelivery(delivery: { content: string; meta: Record<string, string> }): {
  content: string
  meta: Record<string, string>
} {
  return {
    content: neutralizeChannelTags(delivery.content),
    meta: Object.fromEntries(Object.entries(delivery.meta).map(([key, value]) => [key, sanitizeMetaText(value)])),
  }
}
