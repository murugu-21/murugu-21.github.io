# murugappan.dev

[![Code Coverage](https://qlty.sh/gh/murugu-21/projects/murugu-21.github.io/coverage.svg)](https://qlty.sh/gh/murugu-21/projects/murugu-21.github.io)

My portfolio and blog, live at https://murugappan.dev. It's an Astro site served by one Cloudflare Worker, which also runs the AI chat (Jarvis), a public API and an MCP server.

## Where things are

```text
apps/site/           the Astro site
apps/api/            the Worker: chat, API, MCP, audio, 404
apps/tts/            makes the blog's read-aloud audio, run by hand on a Mac
apps/brand/          the X profile banners
packages/content/    the site's content, including blog posts
packages/contracts/  types and schemas the site and the Worker share
packages/utils/      small shared helpers
tooling/             lint and format config, and the agent shell (tooling/agents/)
```

More detail lives next to the code:

- [Site](apps/site/src/README.md): folder layout, analytics, the resume.
- [Blog](packages/content/blog/README.md): writing a post, diagrams, tags.
- [Read-aloud audio](apps/tts/README.md)
- [Worker](apps/api/README.md): routes, the 404, Jarvis.
- [Public API](apps/api/src/modules/api/README.md) and [MCP server](apps/api/src/modules/mcp/README.md)
- [Contracts](packages/contracts/README.md) and [banners](apps/brand/README.md)
- The site's public `/AGENTS.md` is the template `packages/content/agent-guide.md`, whose `{{placeholders}}` `packages/content/agent-docs.ts` fills.

## Run it locally

```bash
bun install
bunx astro sync --root apps/site && bun run types   # once, after cloning
bun run dev       # site on :4399, Worker on :8787
bun run build     # builds the site, then the Worker
bun run preview   # serves the built site and Worker on :8787
```

Things that will trip you up:

- In `dev`, the Worker can't see the built pages, so the chat's page fetching and the 404 page don't work there. Use `preview` for those.
- To use the chat from `:4399`, add `PUBLIC_CHAT_HOST=localhost:8787` to `apps/site/.env`.
- Read-aloud audio in `dev` and `preview` comes from the Worker's local R2, which starts empty, so the Listen button falls back to the browser voice. Copy a post's audio from `apps/api` with `bunx cf r2 objects get blog/breeze/<slug>.mp3 --bucket-name murugappan-dev-audio > <slug>.mp3`, then `bunx cf r2 objects put blog/breeze/<slug>.mp3 --bucket-name murugappan-dev-audio --file <slug>.mp3 --content-type audio/mpeg --local --persist-to .cloudflare/state`. Repeat for the `.json` with `--content-type application/json`.
- `preview` runs the built Worker, so rebuild after changing `apps/api/src/` or `packages/content/`.
- Local settings go in `apps/site/.env` (site) and `apps/api/.dev.vars` (Worker).
- On macOS, Claude Code and OpenCode run their shell commands through `tooling/agents/agent-shell`, a sandbox that refuses writes to `/tmp` and to the guard's own files. Agent scratch work goes in `scrap/`.
  - `bun install` turns the guard on, so rerun it after moving the checkout, then restart the agent.
  - Code that hardcodes `/tmp`, or a `vp` task that drops `TMPDIR` (pass it with `untrackedEnv`), fails with `EPERM` there.
  - It can't nest in another macOS sandbox, so Claude Code's `/sandbox` mode, or an agent launching another `claude`, fails.
  - Set `CLAUDE_CODE_TMPDIR` in your shell or user settings, or Claude Code's scratchpad stays in `/tmp`, where writes fail.

## Imports

Packages import each other by name and full file path, like `@murugappan/content/posts.ts`. Inside an app, use the `#src/*` imports, plus `#test/*` for the Worker's test fixtures. Lint controls which folder may import which (`LAYERS` in `tooling/lint.config.ts`).

A package can import only what its own `package.json` declares (`linker = "isolated"` in `bunfig.toml`). The root's own dependencies are the exception, since every package can reach them, so declare those too, even though nothing fails without them.

## Tests and checks

`.githooks/pre-push` runs every check CI runs.

- Before the first run, install Chromium with `bunx playwright install --only-shell chromium` and set up Python with `uv sync --locked --project apps/tts`.
- `bun run test:live` runs the tests that call the real DeepSeek API. They cost money, so the normal run skips them.
- The type checker is TypeScript 7, so point your editor at the TypeScript 7 language service.
- `bun run check:effect` relies on the plugin entry in `apps/api/tsconfig.json`. Without it, it checks nothing and passes.
- `tooling/oxlint/anti-slop/` is vendored from [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop). See its `UPSTREAM.md` before changing it.
- In CSS, use the `--font-fira-code` variable, never `"Fira Code"`. The build renames the font.

## Build settings

These env vars change the build. All are optional locally.

- `GITHUB_TOKEN`: any token with public read access, for the GitHub card and pinned repos (`apps/site/scripts/fetch-github.ts`). Leave it unset locally and run `gh auth login` once instead: the step then signs in through gh.
- `POST_HOG_TOKEN` and `POST_HOG_URL`: turn on analytics.
- `POSTHOG_API_KEY` and `POSTHOG_PROJECT_ID`: upload source maps for error tracking.
- `RESUME_PHONE`: adds a phone number to the resume.
- `PUBLIC_TURNSTILE_SITE_KEY`: the Turnstile site key the chat widget passes before it connects. A build in Workers Builds fails without it, because the deployed chat would refuse every visitor. See [the Worker's README](apps/api/README.md#jarvis).

## Browser support

Chrome and Edge 123+, Firefox 128+ and Safari 17.5+, including iOS. Older browsers get sent to a notice page. Open `/outdated/?from=/about/` to see it.

The floor comes from `light-dark()` colours, Tailwind 4 and the Popover API in the phone menu. If you use a newer feature, either make it fail gracefully or raise the floor. Raising it means changing `MIN_VERSIONS` in `apps/site/src/lib/browser-support.ts` and `redirectIfOutdated` in `apps/site/src/lib/inline/outdated-browser.ts` together.

## Deploying

Every push to `main` deploys. Cloudflare Workers Builds does the deploy, and GitHub Actions only runs checks. Weekly jobs check links and run Lighthouse against the live site, and Renovate opens dependency updates.

The build settings live in the Cloudflare dashboard, not in this repo:

- Build command `bun run build`. Deploy command `bun run deploy`, which applies D1 migrations, then runs `cf deploy` with `apps/api/cloudflare.config.ts`.
- Build env vars: the ones above, plus `BUN_VERSION` (match `packageManager` in `package.json`).
- The Worker secrets, each a `bindings.secret()` in `apps/api/cloudflare.config.ts`. Set each from `apps/api` with `read -rs VALUE && bunx cf workers secrets update <NAME> --worker murugappan-dev --type secret_text --text "$VALUE"; unset VALUE`, which keeps the value out of shell history.

## Git history

History starts at the Astro migration. Run `git blame --ignore-revs-file .git-blame-ignore-revs` so formatting sweeps don't hide the commit that changed a line.

## Credits

- Design inspired by [Soumyajit4419's Portfolio](https://github.com/soumyajit4419/Portfolio). The hero desk illustration is adapted from it.
- Originally based on [developerFolio](https://github.com/saadpasta/developerFolio).
