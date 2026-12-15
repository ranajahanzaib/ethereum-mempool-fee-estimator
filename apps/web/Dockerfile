FROM node:lts-slim AS build
WORKDIR /app
RUN corepack enable
COPY pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY packages packages
RUN pnpm install --frozen-lockfile
COPY apps/web apps/web
ARG NEXT_PUBLIC_API_URL=http://localhost:8080
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
RUN pnpm --dir apps/web build

FROM node:lts-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable && groupadd --system app && useradd --system --gid app --home-dir /nonexistent app
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/packages ./packages
COPY --from=build --chown=app:app /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=build --chown=app:app /app/apps/web ./apps/web
COPY --from=build --chown=app:app /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=build --chown=app:app /app/pnpm-lock.yaml ./pnpm-lock.yaml
USER app
EXPOSE 3000
CMD ["pnpm", "--dir", "apps/web", "start", "--hostname", "0.0.0.0"]
