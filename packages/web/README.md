# UpDown Web

Next.js static frontend for UpDown's Bet, Be the House, and Status screens.

Use the root [README](../../README.md) for the public project overview and
[docs/README.md](../../docs/README.md) for deployment, submission, and protocol
notes.

## Getting Started

From the repository root:

```bash
pnpm install
cd packages/web
NEXT_PUBLIC_API_URL=http://localhost:8787 pnpm dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser.

## Build

```bash
pnpm --filter @updown/web build
```

Deployment details live in
[docs/deployment/current.md](../../docs/deployment/current.md).
