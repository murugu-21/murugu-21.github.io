# Public API

A free JSON API over the site's content at `/api/v1`, with no auth. Users read about it at [`/developers`](https://murugappan.dev/developers/) and [`/openapi.json`](https://murugappan.dev/openapi.json).

- `/api` is an alias for `/api/v1`, so `c.req.path` reads `/api/v1/...` either way. Show a caller `requestedPath`, the path it sent.
- `api.controller.ts` gives every API controller the shared stack (the exception filter, CORS, the read-throttle guard, the API headers interceptor, JSON 405s). Mount a new API controller there, never directly in `app.ts`, or it misses that stack. Chain its routes (`new Hono<AppEnv>().on(...)`), since tests' `apiClient` only sees chained routes.
