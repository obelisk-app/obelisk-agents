import { nip19 } from 'nostr-tools';

export const WELCOME_DESTINATIONS = [
  { relay: 'wss://public.obelisk.ar', groupId: '44ddc5b35c0a9521', language: 'en',
    channel: 'introductions', feedbackId: '8bff946997abcd60' },
  { relay: 'wss://lacrypta-relay.obelisk.ar', groupId: '7609b189230ee3e4', language: 'es',
    channel: 'bienvenida', feedbackId: '4193b9a615c5f68a' },
];
export function welcomeText(destination, pubkey) {
  const mention = `nostr:${nip19.npubEncode(pubkey)}`;
  const host = new URL(destination.relay).host;
  const channel = `https://obelisk.ar/${destination.language === 'es' ? 'es/' : ''}app?c=${destination.groupId}&relay=${host}`;
  const feedback = `https://obelisk.ar/es/app?c=${destination.feedbackId}&relay=${host}`;
  return destination.language === 'es'
    ? `👋 ¡Bienvenido/a a La Crypta, ${mention}!\n\nPresentate en [#bienvenida](${channel}): contanos quién sos, qué te interesa y cómo llegaste a la comunidad.\n\n¿Tenés una idea para mejorar Obelisk o encontraste un bug? Compartilo en [#Obelisk](${feedback}), nuestro canal para reportar mejoras y errores.\n\n¡Qué bueno tenerte por acá! 🧉`
    : `👋 Welcome to Obelisk, ${mention}!\n\nIntroduce yourself in [#introductions](${channel}): tell us a little about yourself, your interests, and what brought you here.\n\nHave an idea to improve Obelisk or found a bug? Post it in [#feedback-bugs](${feedback}), our channel for reporting improvements and bugs.\n\nGlad to have you here!`;
}
export function observeMembers(state, event) {
  const groupId = event.tags.find(tag => tag[0] === 'd')?.[1];
  if (!groupId) return [];
  const previous = state.versions[groupId];
  if (previous && (previous.at > event.created_at || (previous.at === event.created_at && previous.id <= event.id))) return [];
  state.versions[groupId] = { at: event.created_at, id: event.id };
  const known = new Set(state.known);
  const added = [];
  for (const tag of event.tags) {
    if (tag[0] !== 'p' || !/^[a-f0-9]{64}$/.test(tag[1]) || known.has(tag[1])) continue;
    known.add(tag[1]);
    added.push(tag[1]);
  }
  state.known = [...known];
  return added;
}
