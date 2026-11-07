#!/usr/bin/env bash
# Run with: bash setup-discord-token.sh
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
command -v python3 >/dev/null || { echo 'This script requires python3.' >&2; exit 1; }

python3 - <<'PY'
import getpass
import os
from pathlib import Path
import re
import tempfile

target = Path('.env.local')
try:
    # Require a terminal so getpass never falls back to visible input.
    with open('/dev/tty', 'w') as terminal:
        token = getpass.getpass('Paste your Discord bot token (hidden): ', stream=terminal).strip()
except (OSError, EOFError, KeyboardInterrupt):
    raise SystemExit('\nCancelled. Run this script in an interactive terminal.')

if not token or not re.fullmatch(r'[A-Za-z0-9_.-]+', token):
    raise SystemExit('Invalid token: paste only the bot token. Nothing was saved.')

original = target.read_text() if target.exists() else ''
lines = original.splitlines()
pattern = re.compile(r'^\s*(?:export\s+)?DISCORD_BRIDGE_TOKEN\s*=')
output = []
replaced = False
for line in lines:
    if pattern.match(line):
        if not replaced:
            output.append('DISCORD_BRIDGE_TOKEN=' + token)
            replaced = True
    else:
        output.append(line)
if not replaced:
    if output and output[-1]:
        output.append('')
    output.append('DISCORD_BRIDGE_TOKEN=' + token)

fd, temporary = tempfile.mkstemp(prefix='.env.', suffix='.local', dir='.')
try:
    with os.fdopen(fd, 'w') as handle:
        handle.write('\n'.join(output) + '\n')
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temporary, target)
finally:
    if os.path.exists(temporary):
        os.unlink(temporary)

print('Discord bot token saved in .env.local (owner-only permissions).')
print('This saves the token; the bridge still needs to be implemented and started.')
PY
