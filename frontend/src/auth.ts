import { clearPersistedNip46, clearPersistedNsec, type LoginAccount } from '@nostr-wot/ui'
import type { NostrSigner } from '@nostr-wot/signers'
import { getEventHash, verifyEvent } from 'nostr-tools'
import { api } from './api'

export const NIP46_RELAYS = [
  'wss://public.obelisk.ar',
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
]

/** Only the server cookie persists. The dialog owns this signer for one challenge. */
export async function authenticate({ signer, pubkey, signal }: LoginAccount) {
  signal.throwIfAborted()
  const { challenge } = await api.challenge(signal)
  signal.throwIfAborted()
  if (!challenge || typeof challenge !== 'string') throw new Error('Missing admin challenge.')
  const request = {
    kind: 22242, pubkey, created_at: Math.floor(Date.now() / 1000), content: '',
    tags: [['relay', window.location.origin.replace(/^http/, 'ws')], ['challenge', challenge]],
  }
  const expected = getEventHash(request)
  const timeout = AbortSignal.timeout(30_000)
  const check = async () => {
    const current = await signer.getPublicKey()
    signal.throwIfAborted()
    timeout.throwIfAborted()
    if (current !== pubkey) throw new Error('The selected account changed.')
    const event = await signer.signEvent(request)
    if (event.pubkey !== pubkey || event.id !== expected || getEventHash(event) !== expected || !verifyEvent(event)) {
      throw new Error('The signer returned a different account or challenge.')
    }
    return event
  }
  const event = await Promise.race([check(), new Promise<never>((_, reject) => {
    timeout.addEventListener('abort', () => reject(timeout.reason), { once: true })
  })])
  signal.throwIfAborted()
  timeout.throwIfAborted()
  await api.login(event, signal)
}

/** Also forget credentials saved by earlier versions on explicit logout. */
export async function clearStoredSigners(signer?: NostrSigner | null) {
  try { await signer?.close?.() } catch { /* already closed */ }
  await clearPersistedNip46()
  await clearPersistedNsec()
}
