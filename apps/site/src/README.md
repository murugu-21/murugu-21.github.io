# Site

## Folders

```text
pages/        routes
layouts/      Layout.astro wraps every page, BlogLayout.astro adds the blog header
components/   shared by every page
  home/       homepage only
  blog/       blog only
  chat/       the Jarvis chat widget
  resume/     resume only
  ui/         shadcn components
lib/          shared logic, with blog/ for blog-only logic
  inline/     functions inlined via toString(); self-contained, no coverage
styles/       global.css (Tailwind), resume.css, and blog/
data/         logo images for packages/content/profile.json
```

Put a file in the narrowest folder that covers everything that imports it.

## Analytics

The site uses [PostHog](https://posthog.com). Use the helpers in `lib/analytics.ts`: `track()` for events, `tag()` for a property on every event, and `reportError()` for errors you catch. To track a link click, add `data-ph-event` to the link.

Things to know:

- Never send anything a visitor typed.
- `lib/privacy.ts` lists everything the site stores on a visitor's device and renders `/privacy/`. If PostHog starts storing a new key, add it there too. Set `NOTICE_UPDATED` whenever `/privacy/` changes.
- A new tracking provider, a new purpose, or more data for an existing one (unmasking replay, say) needs fresh consent: update the banner text in `lib/consent.ts` and set `CONSENT_UPDATED` in `privacy.ts` to today's date. Every visitor is asked again.
- The banner hides itself from headless browsers (`hideFromBots`). To drive it in Playwright, override the user agent and client hints and set `navigator.webdriver` to false.
- Events go to `e.murugappan.dev`, PostHog's own proxy. Keep that DNS record unproxied (grey cloud) in Cloudflare, or PostHog can't renew its certificate.
- Session replay and error tracking also have to be switched on in the PostHog project.
- The site loads posthog-js's slim build with only the analytics, replay, error-tracking and toolbar extensions (`extensions` in `lib/posthog-sdk.ts`). To use another PostHog product, such as surveys or feature flags, add its bundle there. Replay linked to a feature flag also needs the feature-flags bundle, or it never starts.

## Resume

`/resume` is a print-styled page built from the same content as the site. After every build, `scripts/generate-resume.ts` prints it to `resume.pdf`.
