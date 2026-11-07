#!/usr/bin/env node
// Welcomes newly admitted group members once per relay. Publishes kind 9 only;
// tools/set-profile.mjs publishes this bot's kind 0 profile separately.
import { finalizeEvent } from 'nostr-tools';
import { identityFromEnv } from '../lib/secret.mjs';
import { createPool, parseGroupList } from '../lib/pool.mjs';
import { createStateStore } from '../lib/state.mjs';
import { hardBreaks } from '../lib/markdown.mjs';
import { WELCOME_DESTINATIONS, welcomeText, observeMembers } from '../lib/welcome.mjs';

const { sk, pk, npub } = identityFromEnv('WELCOME_BOT_NSEC');
const groups = parseGroupList(process.env.WELCOME_BOT_GROUPS || WELCOME_DESTINATIONS.map(d => `${d.relay}|${d.groupId}`).join(','));
const destinations = groups.map(group => {
  const settings = WELCOME_DESTINATIONS.find(d => d.relay === group.relay);
  if (!settings) throw new Error('Welcome bot supports only the configured public and La Crypta relays');
  return { ...settings, ...group };
});
if (new Set(destinations.map(d => d.relay)).size !== destinations.length) throw new Error('Configure only one welcome destination per relay');
const pool = createPool(sk);
const store = createStateStore({ fileName: 'obelisk-welcome-bot-state.json', envName: 'WELCOME_BOT_STATE_PATH', logPrefix: 'welcome-bot' });
const state = store.loadState();
state.relays ??= {};
state.pending ??= {};
let stopping = false;
let delivering = false;
const subscriptions = new Set();
const retries = new Set();
const save = () => store.saveState(state);
async function deliver() {
  if (delivering || stopping) return;
  delivering = true;
  try {
    for (const [key, job] of Object.entries(state.pending)) {
      if (stopping) break;
      if (job.nextAttempt > Date.now()) continue;
      try {
        await Promise.any(pool.publish([job.relay], job.event));
        delete state.pending[key];
        save();
        console.log(`[welcome-bot] Welcome delivered on ${job.relay}`);
      } catch {
        job.nextAttempt = Date.now() + 30000;
        save();
        console.warn(`[welcome-bot] Welcome queued on ${job.relay}; check whitelist/group access. Retrying in 30 seconds.`);
      }
    }
  } finally { delivering = false; }
}
function queueWelcome(destination, member) {
  if (member === pk) return;
  const key = `${destination.relay}|${member}`;
  if (state.pending[key]) return;
  state.pending[key] = { relay: destination.relay, event: finalizeEvent({ kind: 9,
    created_at: Math.floor(Date.now() / 1000), tags: [['h', destination.groupId], ['p', member]],
    content: hardBreaks(welcomeText(destination, member)),
  }, sk) };
}
function schedule(callback) {
  const timer = setTimeout(() => { retries.delete(timer); if (!stopping) void callback(); }, 10000);
  retries.add(timer);
}
async function watch(destination) {
  if (stopping) return;
  let relayPubkey;
  try {
    const url = new URL(destination.relay);
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    const response = await fetch(url, { headers: { Accept: 'application/nostr+json' }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Relay metadata unavailable');
    relayPubkey = (await response.json()).pubkey;
    if (!/^[a-f0-9]{64}$/.test(relayPubkey)) throw new Error('Relay signing key missing');
  } catch {
    console.warn(`[welcome-bot] Unable to verify relay signing key: ${destination.relay}; retrying.`);
    schedule(() => watch(destination));
    return;
  }
  if (stopping) return;
  const relayState = state.relays[destination.relay] ??= { ready: false, known: [], versions: {} };
  const initial = new Map();
  let active = true;
  let synced = false;
  const sub = pool.subscribe([destination.relay], { kinds: [39002], authors: [relayPubkey] }, {
    onauth: pool.automaticallyAuth(destination.relay),
    onevent(event) {
      if (!active || event.pubkey !== relayPubkey) return;
      if (!relayState.ready) {
        const id = event.tags.find(tag => tag[0] === 'd')?.[1];
        if (!id) return;
        const previous = initial.get(id);
        if (!previous || previous.created_at < event.created_at || (previous.created_at === event.created_at && event.id < previous.id)) initial.set(id, event);
        return;
      }
      for (const member of observeMembers(relayState, event)) queueWelcome(destination, member);
      save();
      void deliver();
    },
    oneose() {
      if (!active) return;
      if (!relayState.ready && initial.size) {
        for (const event of initial.values()) observeMembers(relayState, event);
        relayState.ready = true;
        initial.clear();
        save();
        console.log(`[welcome-bot] Baselined ${relayState.known.length} existing members on ${destination.relay}; no historical welcomes.`);
      }
      if (relayState.ready) {
        synced = true;
        console.log(`[welcome-bot] Watching new members on ${destination.relay} → #${destination.channel} (${destination.language})`);
      }
    },
    onclose(reasons) {
      active = false;
      subscriptions.delete(sub);
      if (stopping) return;
      console.warn(`[welcome-bot] Subscription closed on ${destination.relay}: ${reasons.join('; ')}. Retrying.`);
      schedule(() => watch(destination));
    },
  });
  subscriptions.add(sub);
  // An empty sync may be an AUTH rejection or hidden member list; retry safely.
  const check = setTimeout(() => {
    retries.delete(check);
    if (synced || !active || stopping) return;
    active = false;
    subscriptions.delete(sub);
    sub.close();
    console.warn(`[welcome-bot] No authoritative member lists on ${destination.relay}; check whitelist. Retrying.`);
    schedule(() => watch(destination));
  }, 15000);
  retries.add(check);
}
console.log(`[welcome-bot] running as ${npub}`);
for (const destination of destinations) void watch(destination);
const interval = setInterval(() => void deliver(), 5000);
function stop() {
  stopping = true;
  clearInterval(interval);
  for (const retry of retries) clearTimeout(retry);
  for (const sub of subscriptions) sub.close();
  save();
  pool.close(destinations.map(d => d.relay));
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
