# AGENTS.md

To change the site's public `/AGENTS.md`, edit `packages/content/agent-guide.md`, not this file.

Before changing an area, read `README.md` and the feature README it links under "Where things are".

## Ask first

Get the user's approval before:

- Anything that costs money or is hard to undo: paid services or plans, `test:live`, deploys (every push to `main` deploys), secrets, D1 migrations, R2 writes, and any other `cf` resource command without `--local`. Claude Code and OpenCode prompt for only some of these.
- Changing the architecture, CI or `apps/api/cloudflare.config.ts`.
- Building a new feature or module, adding or replacing a dependency, or writing a utility longer than a few lines. First search the repo's dependencies, the framework's and platform's docs, then npm. Bring a short recommendation and wait for approval.
- Adding a tracking provider or a new purpose for visitor data (`apps/site/src/README.md` › Analytics).

## Never

- Stop a dev server or preview you didn't start. The user's `bun run dev` and `bun run preview` are shared.
- Bypass a failing gate (`--no-verify`, skipped tests, loosened lint rules). Fix the cause.

## Comments

Comment only behaviour forced on us by something we can't change, such as a dependency, a platform or a protocol, and link its issue or docs. If our own code needs a comment to defend a workaround, change the design instead.

## Definition of done

1. `.githooks/pre-push` passes.
2. A UI change has passed the `verify-murugappan-dev` browser check in light and dark themes.
3. For a dependency upgrade, or a change to the API, MCP, chat, auth or visitor data, one fresh subagent has reviewed the diff, and every finding is fixed or answered. Ask it for wrong behaviour, changed contracts and tests that can't fail, not style. For an upgrade, have it compare the old and new package versions, since the gates don't show what a dependency changed.
