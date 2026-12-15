# Frontend workspace

The web application uses the shared packages in `packages/`.

| Package | Purpose |
| --- | --- |
| `@blocksignal/ui` | Tailwind styles, shadcn-style buttons and Radix dialogs with reduced-motion support |
| `@blocksignal/api-client` | Typed HTTP requests and response validation |
| `@blocksignal/contracts` | Zod schemas and exact wei display formatting |
| `@blocksignal/visualization` | D3 scales and timing paths |
| `@blocksignal/config` | Shared TypeScript configuration and API URL defaults |

The app uses TanStack Query for server state and fee mutations. The timing
dialog uses TanStack Table for sorting and pagination. Motion handles the
dialog transition and respects the system reduced-motion preference.

Install from the repository root with `pnpm install --frozen-lockfile`.
Run `pnpm --dir apps/web dev` for development. Check the stack with
`pnpm --dir apps/web test:stack`, `test:unit`, `lint`, `typecheck` and `build`.

The shadcn configuration lives in `apps/web/components.json`. Its UI and
utility aliases resolve to `packages/ui/src` through the app TypeScript
configuration. Tailwind scans the shared UI source from the app stylesheet.
Workspace packages export TypeScript source for Next.js to compile.
