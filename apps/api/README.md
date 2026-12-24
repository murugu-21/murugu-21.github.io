# Worker

The [public API](src/modules/api/README.md) and the [MCP server](src/modules/mcp/README.md) have their own READMEs.

## Layers

The Worker uses NestJS's names on top of Hono, with Effect for dependency injection. A file's suffix says its role, and lint holds each role to its imports (`API_ROLES` in `tooling/lint.config.ts`).

| Suffix                         | Role                                                                                                                                          |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `*.controller.ts`              | A Hono router. It applies guards, pipes and middleware, calls services through `runInRequest`, and turns the outcome into a response.         |
| `*.service.ts`                 | Business logic, as an Effect `Context.Service`. Its `layer` gets repositories, and integration services such as `MailService`, injected.      |
| `*.repository.ts`              | A `Context.Service` and the only code that reads the records in its store: posts, the dataset, R2 audio, or the contact quota Durable Object. |
| `*.guard.ts`                   | Middleware that decides whether a request may continue, and answers it when not.                                                              |
| `*.interceptor.ts`             | Middleware that wraps `next()` to change every response.                                                                                      |
| `*.pipe.ts`                    | Middleware that parses input into a typed `c.var` value, or answers the error.                                                                |
| `*.middleware.ts`              | Lower-level plumbing: CORS, body limits, 405s.                                                                                                |
| `*.filter.ts`                  | An error handler for a router: what an unhandled error answers.                                                                               |
| `*.tools.ts`, `*.resources.ts` | MCP handlers. They follow the controller rules.                                                                                               |
| `*.store.ts`                   | State held in the isolate's memory and read synchronously, like the per-edge read windows.                                                    |
| `*.client.ts`                  | Code outside Effect that calls a binding or an outside API.                                                                                   |
| `*.durable-object.ts`          | A Durable Object class.                                                                                                                       |
| no suffix                      | Pure functions and constants.                                                                                                                 |

Where things go:

- `src/modules/<name>/` holds one feature. A new endpoint goes in its module's controller. An API controller is mounted in `modules/api/api.controller.ts`, which gives it the API's shared stack.
- A unit test sits next to the file it tests. `test/` holds the tests that send a request through the whole Worker, and the fixtures, which unit tests import as `#test/fixtures.ts`.
- Tests replace providers the way Nest's `overrideProvider` does. `appLayer(Layer.succeed(PostsRepository, fake))` is the real graph with one provider faked. A test of an API route sends it through `apiClient({ layer })`, Hono's typed `testClient` over `createApp(layer)`, so a path, query or body the router doesn't accept fails the type check. `fetchWorker(path, { layer })` sends a raw request, for what that client can't express: an unknown path, a wrong method or a malformed body. Fake a repository to test how controllers render its outcomes. Test the repository itself against its binding, as `src/modules/rate-limit/contact-quota.repository.test.ts` does.

## Jarvis

Jarvis is the chat widget on every page (`apps/site/src/components/chat/`). Each conversation is a `ChatRoom` Durable Object (`src/modules/chat/chat-room.durable-object.ts`), and replies come from DeepSeek.

To run it locally, put these in `apps/api/.dev.vars`:

```bash
DEEPSEEK_API_KEY=sk-...
# Cloudflare's test secret that accepts every Turnstile token.
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
```

Then put Cloudflare's always-passing visible test key, `PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA`, in `apps/site/.env` and run `bun run build && bun run preview`. To see the interactive check, use `3x00000000000000000000FF`, which always asks for a click. Without the DeepSeek key, the chat turns itself off. Local chats call the real API and cost real money.

Things to know:

- If a lead's email fails or isn't configured, the room retries it within 5 minutes, then at growing gaps of up to a day, until it sends or the conversation expires. The Agents SDK's Tasks does the retrying. Another capture changes the details the next retry sends, not when it runs.
- A room's history is read only if D1's `rooms` table has the room, because asking a Durable Object anything creates it. If D1 is down, the read goes to the room. If D1 rejected the row when the visitor connected, their history looks empty until they reconnect.
- After changing `DEEPSEEK_MODEL`, run `bun run test:live` before pushing. It checks that the new model really emails a lead instead of only saying it did.
- Production needs a Turnstile widget in Managed mode for `murugappan.dev`, its secret as the `TURNSTILE_SECRET_KEY` secret, and its site key as `PUBLIC_TURNSTILE_SITE_KEY` in the production build.
- `agents` and `@cloudflare/ai-chat` are pinned to exact versions because minor releases break them. Read their changelogs before upgrading.
- Don't put `OPPORTUNITY_INBOX` in `.dev.vars`. It overrides the real value, and the email binding only sends to that one address.
