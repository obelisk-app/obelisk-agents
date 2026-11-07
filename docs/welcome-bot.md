# Welcome bot

One Nostr identity, one process, two languages:

| Relay | Welcome destination | Language | Improvements and bugs |
| --- | --- | --- | --- |
| `public.obelisk.ar` | `44ddc5b35c0a9521` — #introductions | English | `8bff946997abcd60` |
| `lacrypta-relay.obelisk.ar` | `7609b189230ee3e4` — #bienvenida | Spanish | `4193b9a615c5f68a` |

The bot watches relay-signed kind 39002 group membership lists, using the
relay's NIP-11 public key to reject unofficial lists. Its first successful
sync baselines existing members without sending welcomes. Later additions
receive one welcome per pubkey per relay, posted in the destination above.
Joining another channel or leaving and rejoining does not repeat the welcome.
Whitelisting alone is not a membership event: the member must join a group
whose member list is visible to the bot.

`WELCOME_BOT_NSEC` lives in the ignored `.env.local`. The public npub is in
`welcome-bot-npub.txt`. Whitelist that npub on both relays. Destination channels
are currently open; if access changes, admit the bot to them as a regular
member. No admin role is needed. The bot publishes kind 9 welcomes; the profile
tool separately publishes its kind 0 metadata and logo.

Optional `WELCOME_BOT_GROUPS` overrides the destinations as comma-separated
`wss://relay|groupId` values. Configure one destination per supported relay.
Welcome history, member-list versions and the durable pending outbox use
`lib/state.mjs` under the PM2 state directory. `WELCOME_BOT_STATE_PATH` can
override the path. Retries reuse the same signed event ID. Do not delete the
state unless intentionally resetting the welcome history.

Foreground testing must use the same state directory as PM2:

```sh
OBELISK_AGENTS_STATE_DIR=/var/lib/obelisk-agents/state node --env-file-if-exists=.env.local bots/welcome-bot.mjs
pm2 start ecosystem.config.cjs --only obelisk-welcome-bot
pm2 save
```

Stop the PM2 bot before testing foreground. Check with:

```sh
node --test tests/welcome.test.mjs
pm2 logs obelisk-welcome-bot
```
