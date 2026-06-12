# UpDown — UI Design Language ("Claude-style": clean, calm, technological, asset-safe)

> Principle: **trust comes from clarity, not decoration.** The whole app is as quiet as the Claude interface: generous whitespace, flat surfaces, no gradients / glassmorphism / neon. Amounts and probabilities are the visually heaviest elements on every screen.

## Design tokens (global CSS vars, light + dark)

| Token | Light | Dark |
|---|---|---|
| `--bg` | `#FAF9F5` (warm cream) | `#1A1915` |
| `--surface` | `#FFFFFF` | `#23221E` |
| `--ink` | `#1F1E1D` | `#EDEAE3` |
| `--ink-2` (secondary) | `#6E6A63` | `#A8A49B` |
| `--accent` (the ONLY accent) | `#D97757` coral — primary buttons, selected states | same |
| `--win` | `#2E7D4F` (low-sat green) | `#5DBE8A` |
| `--loss` | `#A3322B` (low-sat red) | `#E07B74` |
| `--border` | `rgba(31,30,29,0.12)` 0.5–1px | `rgba(237,234,227,0.14)` |
| radius | cards 12px, buttons 10px, pills 999px | — |

- Headings: serif (`Source Serif 4`); body: Inter.
- **All amounts/probabilities in tabular numerals** (`JetBrains Mono` or Inter `font-variant-numeric: tabular-nums`) — numbers never shift width; this is the quiet backbone of "my money is handled precisely".
- Red/green ONLY for win/loss semantics, never as page chrome.

## Motion (restrained)

Countdown ring sweeps linearly; settlement = one soft pulse + number roll-up. No bounce, no shake, no confetti. Skeleton screens for loading — never spinners that flash.

## Trust hardware (specific components)

1. **Verification dot** next to every key number: green dot + "verified on-chain 3s ago"; hover/tap reveals the dual-source reconciliation (server value vs our chain-derived value).
2. **Max loss always on-screen**, same font size as the win amount: "Pay 10 → win 18.4 · Max loss 10".
3. Data anomaly → buttons quietly disable + grey info bar ("Price feed delayed — betting paused"). Never red alarms.
4. Empty states carry guidance copy; errors say what happens to funds ("Your deposit is on-chain; display will catch up").
5. Footer, every page: *"Every number independently re-priced from on-chain data · Status →"*

## Implementation

Tailwind v4 + hand-written token layer + Radix primitives (no off-the-shelf UI kit skins — avoid template-look). D3: land tokens + 3 base components (Button, Card, Num). D6: full polish pass against this document, light/dark mobile screenshots as the checklist artifact.
