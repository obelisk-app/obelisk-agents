import { useState } from 'preact/hooks'
import { GuidedLoginModal, type LoginAccount } from '@nostr-wot/ui'
import { NIP46_RELAYS, authenticate } from '../auth'
import { LOGIN_METHOD_ICONS } from './loginIcons'
import { Icon } from './ui'

export function Login({ onLogin }: { onLogin: () => Promise<void> }) {
  const [open, setOpen] = useState(true)
  const title = 'Sign in to Obelisk Agents'
  const complete = async (account: LoginAccount) => {
    await authenticate(account)
    if (!account.signal.aborted) await onLogin()
  }

  return (
    <div class="min-h-screen lc-grid-bg relative overflow-hidden flex items-center justify-center px-4 py-10">
      <div class="lc-orb" style="top:-10%;left:-10%" />
      <div class="lc-orb lc-orb-2" style="bottom:-20%;right:-10%" />

      <div class="relative w-full max-w-5xl grid lg:grid-cols-[1.1fr_1fr] gap-10 items-center">
        <div class="animate-fade-in-up hidden lg:block">
          <div class="lc-brand-mark mb-6">⛩</div>
          <h1 class="text-5xl font-extrabold tracking-tight leading-[1.05]">
            Obelisk <span class="text-lc-green lc-glow-text">Agents</span>
          </h1>
          <p class="text-lc-muted text-lg mt-4 max-w-md">
            The control plane for the Obelisk bot fleet — supervise, configure and build Nostr
            bots and LLM agents across our NIP-29 relays.
          </p>
          <ul class="mt-8 space-y-3 text-sm">
            {[
              ['Live fleet', 'PM2 status, logs and restarts for every bot'],
              ['Nostr-native', 'each bot has its own key, profile and avatar'],
              ['Operator', 'describe a bot, Codex builds and ships it'],
            ].map(([title, text]) => (
              <li key={title} class="flex items-start gap-3">
                <span class="lc-check">✓</span>
                <span><span class="font-semibold text-lc-white">{title}</span>
                  <span class="text-lc-muted"> — {text}</span></span>
              </li>
            ))}
          </ul>
        </div>

        <div class="lc-card lc-glow p-8 w-full max-w-md mx-auto animate-fade-in-up">
          <div class="lg:hidden text-center mb-6">
            <div class="lc-brand-mark mx-auto mb-3">⛩</div>
            <h1 class="text-2xl font-extrabold">Obelisk <span class="text-lc-green">Agents</span></h1>
          </div>
          <h2 class="text-xl font-bold">Admin sign-in</h2>
          <p class="text-sm text-lc-muted mt-1 mb-6">
            Sign a one-time challenge with your Nostr identity. Only fleet admins get in; your key
            never leaves your signer.
          </p>

          <button class="lc-pill-primary w-full !py-3 text-base gap-2" onClick={() => setOpen(true)}>
            <Icon.bolt /> Sign in with Nostr
          </button>
        </div>
      </div>

      <GuidedLoginModal
        open={open} onClose={() => setOpen(false)} onComplete={complete}
        title={title} subtitle="Use the Nostr key authorized as a fleet admin."
        methods={['nip07', 'nip46', 'import']} methodIcons={LOGIN_METHOD_ICONS}
        hideUnavailableNip07 noExtensionCta={false} allowKeyFile
        nip46Relays={NIP46_RELAYS} nip46Perms="sign_event:22242"
        nip46Metadata={{ name: 'Obelisk Agents', url: window.location.origin }}
        pendingLabel="Approve the admin sign-in request in your signer."
        confirmImport={({ back, confirm }) => (
          <div class="space-y-4">
            <button type="button" class="nui-back" onClick={back}>Back</button>
            <p>Only use a private key on a trusted device. It will sign one admin challenge in this browser.</p>
            <button type="button" class="lc-pill-primary w-full" onClick={() => void confirm()}>Sign in with this key</button>
          </div>
        )}
        guide={{
          methods: {
            nip07: { label: 'Browser extension', hint: 'Use your Nostr extension' },
            nip46: { label: 'Signer app', hint: 'Scan a QR code or paste a bunker link' },
            import: { label: 'Private key or key file', hint: 'Use your backup on a trusted device' },
            generate: { label: '', hint: '' },
          },
          dialogLabel: title, closeLabel: 'Close', fileIcon: LOGIN_METHOD_ICONS.import, setup: () => null,
          translate: value => value,
          errorMessage: () => 'Sign-in failed. Check your admin account and approve the request to try again.',
          stepHeader: (_, back) => <button type="button" class="nui-back" onClick={back}>Back</button>,
        }}
      />
    </div>
  )
}
