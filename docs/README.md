# UpDown Docs

This folder is the maintenance entrypoint for UpDown. The root README is for
users and Sui Overflow judges; these documents are for operators and future
implementation work.

## Public And Submission

- [Submission runbook](submission.md) - final checklist, demo script, judge
  wallet prep, acceptance pass, and submission artifacts.
- [Product spec](PRODUCT.md) - product thesis, screen-level behavior, cut line,
  and hackathon fit.
- [Build log](build-log.md) - shipped work, verification notes, gotchas, and
  daily evidence.

## Deployment

- [Current deployment](deployment/current.md) - VPS Docker Compose backend,
  Vercel static frontend, Cloudflare tunnel, OAuth settings, and verification.
- [Legacy deployment archive](deployment/legacy-fly/README.md) - old
  managed-hosting config kept for reference only. It is not the current demo
  path.

## Technical References

- [DeepBook Predict integration handbook](PROTOCOL.md) - protocol objects,
  testnet IDs, server endpoints, keeper model, and known risks.
- [Design language](DESIGN.md) - UI principles, tokens, motion, and trust
  components.
- [Implementation plan](PLAN.md) - current progress, constraints, remaining
  tasks, and risk register.
