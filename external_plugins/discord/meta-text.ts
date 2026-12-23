/**
 * Sanitizer for user-controlled text bound for <channel> meta attributes.
 *
 * Inbound quote-replies carry reply_to_user (the referenced message's author)
 * as a <channel> meta attribute. Webhook/app display names allow arbitrary
 * characters (including `"`, `<`, and newlines), so the value is sanitized
 * before it lands inside a single-line attribute to prevent it from forging
 * adjacent attributes, breaking the tag across lines, or forging a whole tag.
 */

// Attribute-breaking chars → look-alikes / space. Meta values land inside a
// single-line <channel ... reply_to_user="..."> attribute; we cannot verify the
// harness escapes them, and this server already strips structural chars for
// meta-bound attachment names (safeAttName, which also drops CR/LF). Control
// chars (C0 incl. CR/LF/tab, DEL, C1 U+0080-U+009F) plus the Unicode line
// separators U+2028/U+2029 collapse to a space so the value can't break the tag
// onto a new line or forge adjacent attributes; look-alikes over `"`/`<`/`>`
// keep the name readable. Escapes are written \uXXXX (never literal control
// bytes in source).
const CONTROL_CHARS = /[\u0000-\u001F\u007F\u0080-\u009F\u2028\u2029]/g
const META_CHAR_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [CONTROL_CHARS, ' '],
  [/"/g, "'"],
  [/</g, '‹'],
  [/>/g, '›'],
]

/**
 * Neutralize characters that could break out of a <channel> meta attribute.
 *
 * Author names (webhook display names allow arbitrary characters) are
 * attacker-controlled; a `"` or `<` inside a single-line attribute value could
 * forge adjacent attributes or a whole channel tag, and a newline could break
 * the tag across lines, if the renderer does not escape. Replaces `"` -> `'`,
 * `<` -> `‹`, `>` -> `›`, and any control char (CR/LF/tab/...) -> a space.
 *
 * Args:
 *   value: raw user-controlled text bound for a meta attribute.
 * Returns:
 *   The value with attribute-breaking characters replaced by look-alikes or
 *   spaces.
 */
export function sanitizeMetaText(value: string): string {
  let out = value
  for (const [pattern, replacement] of META_CHAR_REPLACEMENTS) {
    out = out.replace(pattern, replacement)
  }
  return out
}

// The `<` of an opening or closing channel tag, also with spaces or zero-width
// characters slipped in. Only that character changes, so the text stays readable.
const CHANNEL_TAG_START = /<(?=[\s\u200B-\u200F\u2060]*\/?[\s\u200B-\u200F\u2060]*channel)/gi

/**
 * Keep user-controlled text from reading as a <channel> tag of its own. The
 * harness is not known to escape tag bodies, and a forged tag could carry any
 * attribute.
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
