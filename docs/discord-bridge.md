# Discord bridge

Run `bash setup-discord-token.sh` to store the Discord bot token privately.
The bridge uses its own `DISCORD_BRIDGE_NSEC` identity in `.env.local`.
Invite the Discord application to the server with View Channels, Send Messages,
and Read Message History. Enable Message Content Intent in the Developer Portal.
Admit the bridge npub to each closed Obelisk group as a member; admin is unnecessary.

Set mappings in `.env.local` using real channel and group IDs:

```dotenv
DISCORD_BRIDGE_MAPPINGS='[{"channelId":"123456789012345678","group":"wss://public.obelisk.ar|GROUP_ID","direction":"both"}]'
```

Directions: `both` (default), `to-discord`, or `to-obelisk`.
An empty array connects to Discord but forwards nothing. No groups are selected
automatically. Each mapping publishes only to its specified relay.
If Message Content Intent is disabled, Discord-to-Obelisk forwarding waits while
the bot stays online. It checks every 30 seconds and exits for PM2 to reconnect
with message reading enabled once the intent is granted.

Test foreground before PM2:

```sh
node --env-file-if-exists=.env.local bots/discord-bridge.mjs
pm2 start ecosystem.config.cjs --only obelisk-discord-bridge
pm2 save
```

After changing mappings: stop the PM2 bot, test foreground, then restart it.
The manager discovers configuration through the bot's `process.env` references.

The first version forwards new text messages and attachment URLs, with author
attribution. Discord messages are signed by the bridge, not by Discord users.
Discord bot/webhook messages and the bridge's own Nostr events are ignored.
Mentions forwarded to Discord cannot ping users or roles.
Replies work in both directions: Obelisk `e` reply tags become native Discord
replies, and Discord replies become marked `e`/`p` references on Obelisk.
Message-ID links persist in state, scoped to each relay, group, and channel.
The bridge recovers older Discord-origin parent links from its signed source
URLs, and can match recent older forwarded messages when their content uniquely
identifies the parent. Unmapped parents use a quoted preview instead; unavailable
parents get an explicit placeholder. Deleted Discord parents do not block delivery.
Edits, deletions, reactions, threads, and extended offline history backfill are not supported.
Obelisk author headers show the profile display name and NIP-05 address in bold.
The address comes from profile metadata; it is not a verified identity claim.
Profiles are cached for ten minutes; missing profiles fall back to “Obelisk user.”
Inline `nostr:npub…`, `nostr:nprofile…`, and bare npub/nprofile references also
resolve to bold names and profile addresses. Missing inline profiles become
clickable “Obelisk user” links. Malformed references retain their original text.
Discord attachment links can expire.

The retry queue and recent delivery IDs use `lib/state.mjs`. Restarting preserves
queued messages and replays a five-minute overlap from Obelisk, deduplicating
already delivered events. Closed Obelisk subscriptions retry with an overlapping
cursor and the shared pool AUTH signer. Discord has no offline history backfill.
Nostr retries reuse the signed event ID; Discord retries use nonces (Discord only
deduplicates recent nonces). A crash at delivery/state-save time can still cause a
duplicate. State retains message bodies until delivery; protect the state directory.
