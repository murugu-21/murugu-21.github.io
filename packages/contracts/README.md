# Contracts

The types and schemas the site, the Worker and the scripts all agree on: the API, the MCP tools, the chat messages, the audio files, blog frontmatter and the resume data in `packages/content/profile.json`.

A new agent-facing discovery document is one entry in `DOCUMENTS` in `surface.ts`, which every surface renders from, plus a literal assertion in `packages/content/surface.test.ts`.
