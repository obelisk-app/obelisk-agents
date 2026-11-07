import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMappings, chunks, authorHeading, renderNostrProfiles } from '../lib/discord-bridge.mjs';
import { nip19 } from 'nostr-tools';
import { replyParentId, findReplyLink, discordSourceId } from '../lib/discord-bridge.mjs';

test('replies select the marked parent over roots and ignore mention-only events', () => {
  const root = '11'.repeat(32), parent = '22'.repeat(32), mention = '33'.repeat(32);
  assert.equal(replyParentId([['e', root, '', 'root'], ['e', parent, '', 'reply'], ['e', mention, '', 'mention']]), parent);
  assert.equal(replyParentId([['e', root, '', 'root']]), root);
  assert.equal(replyParentId([['e', root], ['e', parent]]), parent);
  assert.equal(replyParentId([['e', mention, '', 'mention']]), null);
});
test('persisted reply links resolve both ways and cannot cross channel/group/relay boundaries', () => {
  const scope = {relay:'wss://example.com', groupId:'general', channelId:'123'};
  const link = {...scope, eventId:'11'.repeat(32), messageId:'456', pubkey:'22'.repeat(32)};
  const links = JSON.parse(JSON.stringify([link]));
  assert.deepEqual(findReplyLink(links, scope, {eventId:link.eventId}), link);
  assert.deepEqual(findReplyLink(links, scope, {messageId:'456'}), link);
  for (const change of [{channelId:'other'}, {groupId:'other'}, {relay:'wss://other.com'}]) {
    assert.equal(findReplyLink(links, {...scope,...change}, {eventId:link.eventId}), undefined);
  }
});
test('Discord source recovery trusts only this bridge and the mapped channel', () => {
  const event = {pubkey:'bridge', tags:[['r','https://discord.com/channels/111/222/333']]};
  assert.equal(discordSourceId(event,'222','bridge'),'333');
  assert.equal(discordSourceId(event,'444','bridge'),null);
  assert.equal(discordSourceId({...event,pubkey:'other'},'222','bridge'),null);
});

test('inline npub and nprofile references resolve to one readable identity', async () => {
  const pubkey = '11'.repeat(32);
  const npub = nip19.npubEncode(pubkey);
  const nprofile = nip19.nprofileEncode({pubkey, relays:['wss://example.com']});
  let calls = 0;
  const result = await renderNostrProfiles(`Hi nostr:${npub}! (${npub}) and nostr:${nprofile}.`, async key => {
    calls++;
    assert.equal(key, pubkey);
    return '**Fabricio · fabri@hodl.ar**';
  });
  assert.equal(result, 'Hi **Fabricio · fabri@hodl.ar**! (**Fabricio · fabri@hodl.ar**) and **Fabricio · fabri@hodl.ar**.');
  assert.equal(calls, 1);
});
test('missing profiles become readable links; malformed references preserve text', async () => {
  const npub = nip19.npubEncode('22'.repeat(32));
  assert.equal(await renderNostrProfiles(`nostr:${npub}`, async () => { throw new Error('offline'); }), `[Obelisk user](https://obelisk.ar/p/${npub})`);
  assert.equal(await renderNostrProfiles('hello nostr:npub1broken!', async () => null), 'hello nostr:npub1broken!');
});
test('author heading shows a bold profile name and address without npub', () => {
  assert.equal(authorHeading({display_name:'Fabri',name:'fabri',nip05:'fabri@hodl.ar'}), '**Fabri · fabri@hodl.ar**');
  assert.equal(authorHeading({name:'Fabri'}), '**Fabri**');
  assert.equal(authorHeading({nip05:'fabri@hodl.ar'}), '**fabri@hodl.ar**');
  assert.equal(authorHeading({}), '**Obelisk user**');
  assert.equal(authorHeading({display_name:'**fake**\nname'}), '**\\*\\*fake\\*\\* name**');
});
const mapping = { channelId: '123456789012345678', group: 'wss://public.obelisk.ar|general' };
test('mapping routes to the explicit relay and group, with two-way default', () => {
  assert.deepEqual(parseMappings(JSON.stringify([mapping])), [{ channelId: mapping.channelId, relay: 'wss://public.obelisk.ar', groupId: 'general', direction: 'both' }]);
  for (const values of [[{ ...mapping, channelId: 123 }], [{ ...mapping, direction: 'unknown' }], [mapping, mapping], [{ ...mapping, group: 'https://example.com|general' }]]) {
    assert.throws(() => parseMappings(JSON.stringify(values)));
  }
});
test('Discord chunks respect UTF-16 limit without breaking emoji', () => {
  const text = 'a'.repeat(1999) + '😀'.repeat(2001);
  const parts = chunks(text);
  assert.equal(parts.join(''), text);
  assert.ok(parts.every(part => part.length <= 2000 && !/[\uD800-\uDBFF]$/.test(part)));
});
