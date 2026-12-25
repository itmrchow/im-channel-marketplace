# Discord

English | [繁體中文](./README.zh-TW.md)

Connect a Discord bot to your Claude Code with an MCP server.

When the bot receives a message, the MCP server forwards it to Claude and provides tools to reply, react, and edit messages.

## Prerequisites

- [Bun](https://bun.sh) — the MCP server runs on Bun. Install with `curl -fsSL https://bun.sh/install | bash`.

## Quick Setup
> Default pairing flow for a single-user DM bot. See [ACCESS.md](./ACCESS.md) for groups and multi-user setups.

**1. Create a Discord application and bot.**

Go to the [Discord Developer Portal](https://discord.com/developers/applications) and click **New Application**. Give it a name.

Navigate to **Bot** in the sidebar. Give your bot a username.

Scroll down to **Privileged Gateway Intents** and enable **Message Content Intent** — without this the bot receives messages with empty content.

**2. Generate a bot token.**

Still on the **Bot** page, scroll up to **Token** and press **Reset Token**. Copy the token — it's only shown once. Hold onto it for step 5.

**3. Invite the bot to a server.**

Discord won't let you DM a bot unless you share a server with it.

Navigate to **OAuth2** → **URL Generator**. Select the `bot` scope. Under **Bot Permissions**, enable:

- View Channels
- Send Messages
- Send Messages in Threads
- Read Message History
- Attach Files
- Add Reactions

Integration type: **Guild Install**. Copy the **Generated URL**, open it, and add the bot to any server you're in.

> For DM-only use you technically need zero permissions — but enabling them now saves a trip back when you want guild channels later.

**4. Install the plugin.**

These are Claude Code commands — run `claude` to start a session first.

Install the plugin:
```
/plugin install discord@im-channel-marketplace
/reload-plugins
```

**5. Give the server the token.**

```
/discord:configure MTIz...
```

Writes `DISCORD_BOT_TOKEN=...` to `~/.claude/channels/discord/.env`. You can also write that file by hand, or set the variable in your shell environment — shell takes precedence.

> To run multiple bots on one machine (different tokens, separate allowlists), point `DISCORD_STATE_DIR` at a different directory per instance.

**6. Relaunch with the channel flag.**

The server won't connect without this — exit your session and start a new one:

```sh
claude --channels plugin:discord@im-channel-marketplace
```

**7. Pair.**

With Claude Code running from the previous step, DM your bot on Discord — it replies with a pairing code. If the bot doesn't respond, make sure your session is running with `--channels`. In your Claude Code session:

```
/discord:access pair <code>
```

Your next DM reaches the assistant.

**8. Lock it down.**

Pairing is for capturing IDs. Once you're in, switch to `allowlist` so strangers don't get pairing-code replies. Ask Claude to do it, or `/discord:access policy allowlist` directly.

## Access control

See **[ACCESS.md](./ACCESS.md)** for DM policies, guild channels, mention detection, delivery config, skill commands, and the `access.json` schema.

Quick reference: IDs are Discord **snowflakes** (numeric — enable Developer Mode, right-click → Copy ID). Default policy is `pairing`. Guild channels are opt-in per channel ID.

## Fork additions

This fork extends the upstream plugin with operational features for running the bot as an always-on agent (e.g. inside a tmux session on a VM):

- **Subscription-based inbound (`discord-poller.ts`)** — a bot token allows exactly one gateway session, so a standalone poller holds it for the whole platform. It works out which conversation each event belongs to and pushes it over Server-Sent Events to whichever server process serves that conversation. The server binds no port of its own and acts purely over REST, so several conversations can each run their own agent session against one bot token.
  - `DISCORD_STATE_DIR` is **required by the poller** and has no default: it exits immediately when unset, so a stray or test run cannot inherit the default path and take over the live gateway. The server process still defaults to `~/.claude/channels/discord`.
  - `AGENT_SCOPE` names the conversation this process serves (e.g. `discord-dm-12345`). Without a valid value the server still serves its MCP tools but receives no messages, and says so on stderr.
  - The server connects out to `127.0.0.1:7853` (override with `DISCORD_POLLER_PORT`) and reconnects with exponential backoff.
  - The former `/inject` HTTP endpoint (`DISCORD_INJECT_PORT`) is gone — the server binds nothing now. Local processes that push text into a session use the `internal-inject` channel instead.
  - The poller judges its own gateway liveness: seeing neither a heartbeat ACK nor a dispatch for 5 minutes, it treats the connection as a zombie (socket still ESTABLISHED, logically dead) and exits so the supervisor rebuilds it. This is a mitigation, not a fix — the library's own recovery chain is bounded at roughly 77s, so an observed multi-hour silence points at a failure that has not been identified yet. Rebuilding the process is the one recovery that does not depend on knowing what broke. Every check and every gateway event (`shardError` / `shardDisconnect` / `shardReconnecting` / `shardResume` / `shardReady` plus the library's `debug` channel, minus the per-heartbeat ACK line) goes to stderr, so a recurrence leaves a diagnosable trail in the journal.
  - Role mentions no longer trigger the bot: matching one needs the gateway's member cache, which a subscribing server does not have. Mention the bot directly, or add a `mentionPatterns` regex — see `ACCESS.md`.
- **Bot-layer control commands** — `/ctx` (context usage), `/clear` (clear context), `/restart` (restart the agent). The bot process drives these directly via tmux, so they keep working even when the agent is wedged or dead. Restricted to paired owners. Set `DISCORD_CONTROL_COMMANDS` (comma-separated, e.g. `ctx,restart`) to narrow which of them the bot layer intercepts — the rest are relayed to the agent as ordinary messages, so a skill can give them its own meaning. Unset means all three, matching earlier behaviour.
- **Startup notice** — after a restart, the bot messages the paired owner(s) that the agent is back, listing loaded plugin versions and flagging any that changed across the restart. Claimed atomically, so multi-channel setups send exactly one notice.
- **Read receipt** — inbound messages get an emoji reaction (default 👀) as a "seen" ack. Configure via `ackReaction` in `access.json` (see [ACCESS.md](./ACCESS.md)).
- **Orphan watchdog** — the server exits when its parent agent process dies (plus SIGHUP handling), so no stale bot process lingers holding the token.

## Re-authenticating Claude Code over IM (`/reauth`)

When the poller has `REAUTH_BIN` set (path to im-core `scripts/reauth.sh`), it
intercepts two commands before routing, so they never reach the agent:

- `/reauth` — admin, private chat only: starts `claude setup-token` on the host
  and DMs you the authorization link.
- `/authcode <code>` — paste the code shown after authorizing (within the time
  stated in the link message). Discord does not let a bot delete your DM message; the code is useless once the flow ends.

Non-admins get no reply. Admins in a group are told to use a private chat. The
admin list, timers and every write to the host live in the im-core executor;
see im-core's README. Without `REAUTH_BIN` both commands route like any text.

## Tools exposed to the assistant

| Tool | Purpose |
| --- | --- |
| `reply` | Send to a channel. Takes `chat_id` + `text`, optionally `reply_to` (message ID) for native threading and `files` (absolute paths) for attachments — max 10 files, 25MB each. Auto-chunks; files attach to the first chunk. Optional `buttons` + `requester_message_id`: see [Confirm buttons on a reply](#confirm-buttons-on-a-reply). Returns the sent message ID(s). |
| `react` | Add an emoji reaction to any message by ID. Unicode emoji work directly; custom emoji need `<:name:id>` form. |
| `edit_message` | Edit a message the bot previously sent. Useful for "working…" → result progress updates. Only works on the bot's own messages. |
| `fetch_messages` | Pull recent history from a channel (oldest-first). Capped at 100 per call. Each line includes the message ID so the model can `reply_to` it; messages with attachments are marked `+Natt`, and quote-replies carry `reply_to: <id>` of the referenced message. Discord's search API isn't exposed to bots, so this is the only lookback. |
| `download_attachment` | Download all attachments from a specific message by ID to `~/.claude/channels/discord/inbox/`. Returns file paths + metadata. Use when `fetch_messages` shows a message has attachments. |
| `get_message` | Fetch one message by ID and return its full detail — author, ISO timestamp, complete text, and any attachments' name/type/size. Use it to read the message an inbound quote-reply points at (`reply_to_message_id`). Returns a clear "unavailable" note (not an error) when the message is deleted, missing, or unreadable. |

Inbound messages trigger a typing indicator automatically — Discord shows
"botname is typing…" while the assistant works on a response.

## Confirm buttons on a reply

`reply` can put option buttons under its message, so a confirmation no longer
depends on the user typing back. Without the two parameters below, `reply`
behaves as before.

| Parameter | Meaning |
| --- | --- |
| `buttons` | Option labels, one button each, e.g. `["確認","取消"]`. 1 to 25 options, each at most 80 characters (an emoji counts as two), single line, not blank, no duplicates. Anything outside these limits is a tool error and nothing is sent; labels are never truncated. |
| `requester_message_id` | Required with `buttons`: `message_id` of the inbound message from the person who asked for the operation. The plugin looks up who sent it. A message this server has not received in this chat since it started is an error: ask the user to send the request again. |

One set covers the whole message. When the text is split into several messages,
only the last one carries the buttons (and each part is 300 characters shorter,
to leave room for the outcome line). The tool result ends with
`buttons on id: <message_id> (requester user_id: <id>)`: keep the message ID for
that operation, and check that the requester is who you meant.

**Before acting on a press**, check both that the tag has `button_choice` and
that its `message_id` is the one your own `reply` reported for that operation.

**Who can press:** the sender of the requester message, and admins. Admins are
decided by im-core's `im_is_admin`, so the server's environment needs
`IM_CORE_DIR` and `AGENT_SCOPES_DIR` (plus `ONCALL_ROLES_DB_URL` /
`ONCALL_A0_USER_ID` if roles live in the database). Without them, or if the check
fails or takes over 2 seconds, only the requester can press. Anyone else sees
「只有發起的人或管理員可以按」 and nothing happens.

**A press counts only on its own message.** Button data aimed at any other
message is refused: nothing is rewritten and nothing reaches the conversation.

**Once, for 3 minutes:** the first accepted press sends the result to the
conversation, then removes the buttons and writes who chose what on the message. Unpressed buttons are removed after 3 minutes with
「按鈕已失效，請重新操作」, and nothing reaches the conversation. A restart also
expires them: the message is rewritten the first time somebody presses.
`edit_message` on a message with waiting buttons withdraws them. If rewriting a
message fails, the next press on it tries again.

**What the conversation receives:** content `按鈕結果：<label>` with these
attributes on the `<channel>` tag:

| Attribute | Value |
| --- | --- |
| `button_choice` | Label of the pressed button (`"`, `<`, `>` are replaced by look-alikes). |
| `button_index` | Position in `buttons`, starting at 0. |
| `button_pressed_by` | `requester` or `admin`. |
| `message_id` | The message that carried the buttons. |
| `requester_message_id` | As passed to `reply`. |
| `requester_id` | The requester that message ID resolved to. |
| `chat_id` | The conversation. |
| `user`, `user_id` | Who pressed. Both are the user ID: a click carries no username. |
| `ts` | When the press was handled. |

Only a tag with the `button_choice` attribute is a button press. A typed or
quoted message that says the same thing has no such attribute, and a `<channel`
tag written inside any text is defused (its `<` becomes `‹`) before it reaches
the conversation.

Permission request buttons are a separate mechanism and are not affected.

## Inbound message fields

Each inbound message arrives as a `<channel source="discord" ...>` notification
whose attributes carry structured metadata:

| Field | Meaning |
| --- | --- |
| `chat_id` | Channel ID — pass it back to `reply`. |
| `message_id` | ID of this message — usable as `reply_to` for native threading. |
| `user` / `user_id` | Sender's username and snowflake ID. |
| `ts` | ISO 8601 timestamp. |
| `attachment_count` / `attachments` | Present when the message has attachments — name/type/size list. |
| `reply_to_message_id` | Present when the sender quote-replied — ID of the referenced message. Pass it to `get_message` to read the quoted message's full text. |
| `reply_to_user` | Author of the referenced message (`me` = the bot itself). Omitted when the referenced message can't be fetched (e.g. deleted). `"`/`<`/`>` in the name are replaced with look-alikes to keep the metadata attribute intact. |

The reply reference lives in metadata (not message text) so it can't be forged
by a sender typing a look-alike string. It carries only the referenced ID and
author — no inline preview; the assistant calls
`get_message(chat_id, reply_to_message_id)` to read the quoted message's full
content on demand. This keeps every inbound notification small (a large quoted
message never bloats it) and always exposes the complete text rather than a
truncated slice.

## Attachments

Attachments are **not** auto-downloaded. The `<channel>` notification lists
each attachment's name, type, and size — the assistant calls
`download_attachment(chat_id, message_id)` when it actually wants the file.
Downloads land in `~/.claude/channels/discord/inbox/`.

Same path for attachments on historical messages found via `fetch_messages`
(messages with attachments are marked `+Natt`).
