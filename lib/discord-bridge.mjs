import { parseGroupList } from './pool.mjs';
import { escapeMarkdown } from 'discord.js';
import { nip19 } from 'nostr-tools';

export function replyParentId(tags) {
  const events = tags.filter(tag => tag[0] === 'e' && /^[0-9a-f]{64}$/i.test(tag[1]));
  return events.find(tag => tag[3] === 'reply')?.[1]
    || events.find(tag => tag[3] === 'root')?.[1]
    || events.filter(tag => !tag[3]).at(-1)?.[1] || null;
}

export function findReplyLink(links, scope, reference) {
  return links.find(link => link.relay === scope.relay && link.groupId === scope.groupId
    && link.channelId === scope.channelId
    && (reference.eventId ? link.eventId === reference.eventId : link.messageId === reference.messageId));
}

export function discordSourceId(event, channelId, bridgePubkey) {
  if (event.pubkey !== bridgePubkey) return null;
  for (const tag of event.tags) {
    if (tag[0] !== 'r') continue;
    const match = /^https:\/\/discord\.com\/channels\/\d+\/(\d+)\/(\d+)$/.exec(tag[1]);
    if (match?.[1] === channelId) return match[2];
  }
  return null;
}

export async function renderNostrProfiles(content, resolveHeading) {
  const pattern = /\b(?:nostr:)?(?:npub|nprofile)1[023456789acdefghjklmnpqrstuvwxyz]+\b/gi;
  const replacements = new Map();
  const profiles = new Map();
  for (const match of content.matchAll(pattern)) {
    const reference = match[0];
    if (replacements.has(reference)) continue;
    const encoded = reference.replace(/^nostr:/i, '').toLowerCase();
    try {
      const decoded = nip19.decode(encoded);
      const pubkey = decoded.type === 'npub' ? decoded.data : decoded.data.pubkey;
      if (!profiles.has(pubkey)) {
        // Bound external work for messages containing many distinct identities.
        const lookup = profiles.size < 20
          ? Promise.resolve().then(() => resolveHeading(pubkey)).catch(() => null)
          : Promise.resolve(null);
        profiles.set(pubkey, lookup);
      }
      replacements.set(reference, profiles.get(pubkey).then(heading =>
        heading && heading !== '**Obelisk user**' ? heading : `[Obelisk user](https://obelisk.ar/p/${nip19.npubEncode(pubkey)})`));
    } catch { /* Keep malformed references intact instead of dropping text. */ }
  }
  const resolved = new Map(await Promise.all([...replacements].map(async ([key, value]) => [key, await value])));
  return content.replace(pattern, reference => resolved.get(reference) || reference);
}

export function authorHeading(profile = {}) {
  const clean = value => typeof value === 'string' ? value.replace(/[\r\n\t]/g, ' ').trim().slice(0, 100) : '';
  const name = clean(profile.display_name) || clean(profile.displayName) || clean(profile.name);
  const address = clean(profile.nip05);
  const label = [...new Set([name, address].filter(Boolean))].join(' · ') || 'Obelisk user';
  return `**${escapeMarkdown(label)}**`;
}

export function parseMappings(raw) {
  const values = JSON.parse(raw);
  if (!Array.isArray(values)) throw new Error('DISCORD_BRIDGE_MAPPINGS must be a JSON array');
  const seen = new Set();
  return values.map(value => {
    if (!/^\d{17,20}$/.test(value.channelId)) throw new Error('Each mapping needs a Discord channelId string');
    const groups = parseGroupList(value.group);
    if (groups.length !== 1) throw new Error('Each mapping needs one relay|groupId target');
    const { relay, groupId } = groups[0];
    if (!['wss:', 'ws:'].includes(new URL(relay).protocol)) throw new Error('Group relay must use ws:// or wss://');
    const direction = value.direction || 'both';
    if (!['both', 'to-discord', 'to-obelisk'].includes(direction)) throw new Error('Invalid mapping direction');
    const key = `${value.channelId}:${relay}:${groupId}`;
    if (seen.has(key)) throw new Error('Duplicate bridge mapping');
    seen.add(key);
    return { channelId: value.channelId, relay, groupId, direction };
  });
}

export function chunks(text, limit = 2000) {
  const result = [];
  let part = '';
  for (const character of text) {
    if (part.length + character.length > limit) { result.push(part); part = ''; }
    part += character;
  }
  if (part) result.push(part);
  return result;
}
