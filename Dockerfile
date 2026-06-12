FROM node:22-bookworm-slim AS build

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

RUN corepack enable && corepack prepare pnpm@8.10.5 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @updown/indexer exec prisma generate --schema packages/indexer/prisma/schema.prisma
RUN pnpm --filter @updown/core build \
  && pnpm --filter @updown/chain build \
  && pnpm --filter @updown/indexer build \
  && pnpm --filter @updown/api build \
  && pnpm --filter @updown/keeper build

FROM node:22-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

RUN corepack enable && corepack prepare pnpm@8.10.5 --activate

COPY --from=build /app ./

CMD ["pnpm", "--filter", "@updown/api", "start"]
