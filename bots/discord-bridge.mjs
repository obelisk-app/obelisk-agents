#!/usr/bin/env node
// Two-way text/attachment-link bridge. Configure DISCORD_BRIDGE_MAPPINGS as
// [{"channelId":"123...","group":"wss://public.obelisk.ar|groupId","direction":"both"}].
// Only explicit mappings are forwarded. Publishes Nostr kinds 9 and 0 (profile tool).
import { Client, Events, GatewayIntentBits, escapeMarkdown } from 'discord.js';
import { finalizeEvent } from 'nostr-tools';
import { identityFromEnv } from '../lib/secret.mjs';
import { createPool } from '../lib/pool.mjs';
import { createStateStore } from '../lib/state.mjs';
import { hardBreaks } from '../lib/markdown.mjs';
import { parseMappings, chunks, authorHeading, renderNostrProfiles, replyParentId, findReplyLink, discordSourceId } from '../lib/discord-bridge.mjs';

const mappings = parseMappings(process.env.DISCORD_BRIDGE_MAPPINGS || '[]');
const token = process.env.DISCORD_BRIDGE_TOKEN;
if (!token) throw new Error('DISCORD_BRIDGE_TOKEN is required');
const { sk, pk, npub } = identityFromEnv('DISCORD_BRIDGE_NSEC');
const pool = createPool(sk);
const needsMessageContent = mappings.some(m => m.direction !== 'to-discord');
async function messageContentEnabled() {
  const response = await fetch('https://discord.com/api/v10/applications/@me', {
    headers: { Authorization: `Bot ${token}` }, signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Discord application lookup HTTP ${response.status}`);
  const application = await response.json();
  return Boolean(application.flags & ((1 << 18) | (1 << 19)));
}
const canReadMessages = needsMessageContent ? await messageContentEnabled() : false;
const client = new Client({ intents: [GatewayIntentBits.Guilds,
  ...(canReadMessages
    ? [GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] : [])] });
const store = createStateStore({ fileName: 'obelisk-discord-bridge-state.json', envName: 'DISCORD_BRIDGE_STATE_PATH', logPrefix: 'discord-bridge' });
const state = store.loadState();
state.done ??= [];
state.pending ??= [];
state.links ??= [];
const done = new Set(state.done);
const pending = new Set(state.pending.map(job => job.id));
let stopping = false;
let busy = false;
const profiles = new Map();
function rememberLink(scope, eventId, messageId, pubkey) {
  if (findReplyLink(state.links, scope, { messageId })) return;
  state.links.push({ relay: scope.relay, groupId: scope.groupId, channelId: scope.channelId, eventId, messageId, pubkey });
  state.links = state.links.slice(-20000);
  save();
}
async function getGroupEvent(id, scope) {
  const event = await pool.get([scope.relay], { kinds: [9], ids: [id], '#h': [scope.groupId] },
    { maxWait: 3000, onauth: pool.automaticallyAuth(scope.relay) });
  return event?.kind === 9 && event.tags.some(t => t[0] === 'h' && t[1] === scope.groupId) ? event : null;
}
async function discordReplyContext(job) {
  if (!job.parentEventId) return {};
  const scope = { relay: job.sourceRelay, groupId: job.groupId, channelId: job.channelId };
  const known = findReplyLink(state.links, scope, { eventId: job.parentEventId });
  if (known) return { messageId: known.messageId };
  if (state.pending.some(parent => parent.type === 'discord' && parent.eventId === job.parentEventId
    && parent.sourceRelay === scope.relay && parent.groupId === scope.groupId && parent.channelId === scope.channelId)) {
    throw Object.assign(new Error('Parent message is waiting for delivery'), { code: 'PARENT_PENDING' });
  }
  const parent = await getGroupEvent(job.parentEventId, scope);
  if (parent) {
    const source = discordSourceId(parent, job.channelId, pk);
    if (source) {
      rememberLink(scope, parent.id, source, parent.pubkey);
      return { messageId: source };
    }
    const heading = await headingFor(parent.pubkey, scope.relay);
    const content = await renderNostrProfiles(parent.content.slice(0, 500), key => headingFor(key, scope.relay));
    return { quote: `> Reply to ${heading}\n${content.split('\n').map(line => `> ${line}`).join('\n')}\n\n` };
  }
  return { quote: '> Reply to an unavailable Obelisk message\n\n' };
}
async function headingFor(pubkey, relay) {
  const cached = profiles.get(pubkey);
  if (cached && cached.expires > Date.now()) return cached.heading;
  let profile = {};
  try {
    const event = await pool.get([...new Set([relay, 'wss://purplepag.es', 'wss://relay.damus.io'])],
      { kinds: [0], authors: [pubkey] }, { maxWait: 3000, onauth: pool.automaticallyAuth(relay) });
    if (event) {
      const metadata = JSON.parse(event.content);
      if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) profile = metadata;
    }
  } catch { /* A missing profile must not prevent message delivery. */ }
  const heading = authorHeading(profile);
  profiles.set(pubkey, { heading, expires: Date.now() + (Object.keys(profile).length ? 600000 : 60000) });
  if (profiles.size > 2000) profiles.delete(profiles.keys().next().value);
  return heading;
}
function save() {
  state.done = [...done].slice(-10000);
  store.saveState(state);
}
function enqueue(job) {
  if (done.has(job.id) || pending.has(job.id) || stopping) return;
  if (state.pending.length >= 10000) { console.error('[discord-bridge] Queue full; delivery deferred to source replay.'); return; }
  pending.add(job.id);
  state.pending.push(job);
  save();
  void drain();
}
async function drain() {
  if (busy || !client.isReady() || stopping) return;
  busy = true;
  try {
    // One attempt per job per tick, so a failed destination cannot block others.
    for (const job of [...state.pending]) {
      if (stopping) break;
      if (job.nextAttempt > Date.now()) continue;
      try {
        if (job.type === 'nostr') {
          await Promise.any(pool.publish([job.relay], job.event));
          if (job.discordMessageId) rememberLink(job, job.event.id, job.discordMessageId, job.event.pubkey);
        } else {
          if (!job.parts) {
            const context = await discordReplyContext(job);
            job.replyMessageId = context.messageId;
            const heading = await headingFor(job.authorPubkey, job.sourceRelay);
            const content = await renderNostrProfiles(job.content, pubkey => headingFor(pubkey, job.sourceRelay));
            job.parts = chunks(`${context.quote || ''}${heading}\n${content}`);
            save();
          }
          const channel = await client.channels.fetch(job.channelId);
          if (!channel?.isTextBased() || !channel.send) throw new Error('Mapped channel cannot receive messages');
          while (job.part < job.parts.length) {
            const sent = await channel.send({ content: job.parts[job.part], allowedMentions: { parse: [], repliedUser: false },
              ...(job.part === 0 && job.replyMessageId ? { reply: { messageReference: job.replyMessageId, failIfNotExists: false } } : {}),
              nonce: BigInt('0x' + job.eventId.slice(0, 14)).toString() + String(job.part).padStart(3, '0'), enforceNonce: true });
            rememberLink({relay: job.sourceRelay, groupId: job.groupId, channelId: job.channelId}, job.eventId, sent.id, job.authorPubkey);
            job.part++;
            save();
          }
        }
        state.pending = state.pending.filter(item => item.id !== job.id);
        pending.delete(job.id);
        done.add(job.id);
        if (done.size > 10000) done.delete(done.values().next().value);
        save();
        console.log(`[discord-bridge] Delivered ${job.id}`);
      } catch (error) {
        job.attempts = (job.attempts || 0) + 1;
        job.nextAttempt = Date.now() + Math.min(300000, 5000 * 2 ** Math.min(job.attempts, 6));
        save();
        // Do not dump SDK errors: they may contain request credentials or bodies.
        console.warn(`[discord-bridge] Delivery failed (${error.code || error.name}); queued for retry.`);
      }
    }
  } finally { busy = false; }
}
async function nostrReplyContext(message, scope) {
  const messageId = message.reference?.channelId === message.channelId ? message.reference.messageId : null;
  if (!messageId) return {};
  const known = findReplyLink(state.links, scope, { messageId });
  if (known) return { tags: [['e', known.eventId, scope.relay, 'reply'], ['p', known.pubkey]] };
  const queued = state.pending.find(job => job.type === 'nostr' && job.discordMessageId === messageId
    && job.relay === scope.relay && job.groupId === scope.groupId && job.channelId === scope.channelId);
  if (queued) return { tags: [['e', queued.event.id, scope.relay, 'reply'], ['p', queued.event.pubkey]] };
  // Recover links for messages delivered before reply tracking was installed.
  const parent = await message.channel.messages.fetch(messageId).catch(() => null);
  if (parent) {
    const events = await pool.querySync([scope.relay], { kinds: [9], '#h': [scope.groupId], limit: 200 },
      { maxWait: 3000, onauth: pool.automaticallyAuth(scope.relay) });
    let matches = events.filter(event => discordSourceId(event, scope.channelId, pk) === messageId);
    if (!matches.length && parent.author.id === client.user.id) {
      const body = parent.content.slice(parent.content.indexOf('\n') + 1);
      const candidates = await Promise.all(events.filter(event => event.pubkey !== pk).map(async event => ({ event,
        content: await renderNostrProfiles(event.content, key => headingFor(key, scope.relay)) })));
      matches = candidates.filter(candidate => candidate.content === body).map(candidate => candidate.event);
    }
    if (matches.length === 1) {
      const event = matches[0];
      rememberLink(scope, event.id, messageId, event.pubkey);
      return { tags: [['e', event.id, scope.relay, 'reply'], ['p', event.pubkey]] };
    }
    const name = escapeMarkdown(parent.member?.displayName || parent.author.username);
    return { quote: `> Reply to **${name}**\n${parent.cleanContent.slice(0, 500).split('\n').map(line => `> ${line}`).join('\n')}\n\n` };
  }
  return { quote: '> Reply to an unavailable Discord message\n\n' };
}
async function handleDiscordMessage(message) {
  if (message.author.bot || message.webhookId || !message.guildId) return;
  const body = [message.cleanContent, ...message.attachments.values()].map(value => typeof value === 'string' ? value : value.url).filter(Boolean).join('\n');
  if (!body.trim()) return;
  for (const mapping of mappings.filter(m => m.channelId === message.channelId && m.direction !== 'to-discord')) {
    const context = await nostrReplyContext(message, mapping);
    const event = finalizeEvent({ kind: 9, created_at: Math.floor(Date.now() / 1000),
      tags: [['h', mapping.groupId], ['t', 'discord-bridge'], ['r', message.url], ...(context.tags || [])],
      content: hardBreaks(`${context.quote || ''}[Discord · ${escapeMarkdown(message.member?.displayName || message.author.username)}]\n${body}`),
    }, sk);
    enqueue({ id: `d:${message.id}:${mapping.relay}:${mapping.groupId}`, type: 'nostr', relay: mapping.relay,
      groupId: mapping.groupId, channelId: mapping.channelId, discordMessageId: message.id, event });
  }
}
client.on(Events.MessageCreate, message => {
  void handleDiscordMessage(message).catch(error => console.error(`[discord-bridge] Discord message handling failed (${error.code || error.name}).`));
});
client.once(Events.ClientReady, async ready => {
  console.log(`[discord-bridge] Discord connected as ${ready.user.tag}; servers: ${ready.guilds.cache.size}; mappings: ${mappings.length}`);
  if (!mappings.length) console.log('[discord-bridge] Waiting for DISCORD_BRIDGE_MAPPINGS; no messages will be forwarded.');
  if (needsMessageContent && !canReadMessages) console.log('[discord-bridge] Discord-to-Obelisk paused: enable Message Content Intent. Checking every 30 seconds; PM2 will reconnect automatically.');
  for (const guild of ready.guilds.cache.values()) {
    try {
      const channels = await guild.channels.fetch();
      for (const channel of channels.values()) if (channel?.isTextBased()) console.log(`[discord-bridge] Available channel: ${guild.name} / ${channel.name} (${channel.id})`);
    } catch { console.warn('[discord-bridge] Could not list server channels.'); }
  }
  void drain();
});
client.on(Events.Error, error => console.error(`[discord-bridge] Discord error: ${error.code || error.name}`));
// Replay a short overlap after restarts; persistent delivery IDs suppress repeats.
const since = Math.floor(Date.now() / 1000) - 300;
const subscriptions = new Set();
const subscriptionRetries = new Set();
for (const mapping of mappings.filter(m => m.direction !== 'to-obelisk')) {
  let cursor = since;
  function subscribe() {
    if (stopping) return;
    const subscription = pool.subscribe([mapping.relay], { kinds: [9], '#h': [mapping.groupId], since: cursor }, {
      // Automatic challenge signing alone does not reopen auth-required REQs.
      // Reuse the shared pool signer so nostr-tools authenticates and retries REQ.
      onauth: pool.automaticallyAuth(mapping.relay),
      oneose() {
        console.log(`[discord-bridge] Obelisk subscription synced: ${mapping.groupId}`);
      },
      onclose(reasons) {
        subscriptions.delete(subscription);
        if (stopping) return;
        console.warn(`[discord-bridge] Obelisk subscription closed (${reasons.join('; ')}); retrying in 5 seconds.`);
        const retry = setTimeout(() => {
          subscriptionRetries.delete(retry);
          subscribe();
        }, 5000);
        subscriptionRetries.add(retry);
      },
      onevent(event) {
        cursor = Math.max(cursor, Math.min(event.created_at, Math.floor(Date.now() / 1000)) - 10);
        if (event.pubkey === pk) return;
        enqueue({ id: `n:${event.id}:${mapping.channelId}`, type: 'discord', channelId: mapping.channelId,
          eventId: event.id, groupId: mapping.groupId, parentEventId: replyParentId(event.tags),
          authorPubkey: event.pubkey, sourceRelay: mapping.relay, content: event.content, part: 0 });
      },
    });
    subscriptions.add(subscription);
  }
  subscribe();
}
console.log(`[discord-bridge] running as ${npub}`);
const timer = setInterval(() => void drain(), 5000);
let checkingIntent = false;
const intentTimer = needsMessageContent && !canReadMessages ? setInterval(async () => {
  if (checkingIntent || stopping) return;
  checkingIntent = true;
  try {
    if (await messageContentEnabled()) {
      console.log('[discord-bridge] Message Content Intent enabled; restarting to activate Discord reading.');
      await stop();
    }
  } catch { console.warn('[discord-bridge] Could not check Discord intent; will retry.'); }
  finally { checkingIntent = false; }
}, 30000) : null;
async function stop() {
  stopping = true;
  clearInterval(timer);
  clearInterval(intentTimer);
  for (const retry of subscriptionRetries) clearTimeout(retry);
  for (const subscription of subscriptions) subscription.close();
  save();
  client.destroy();
  pool.close([...new Set(mappings.map(m => m.relay))]);
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
try { await client.login(token); }
catch (error) {
  console.error(`[discord-bridge] Login failed (${error.code || error.name}). Check the bot token and Message Content Intent.`);
  stopping = true;
  clearInterval(timer);
  clearInterval(intentTimer);
  client.destroy();
  pool.close([...new Set(mappings.map(m => m.relay))]);
  process.exit(1);
}
