# Upstream

Vendored from [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop) at
`c44ef22ca116d0ba62a3ff663a0bd13a3f3fa40b` (2026-09-10), MIT (`LICENSE`). Only the rules
`tooling/lint.config.ts` enables are copied. The files are formatted and linted as repo code.

## Copying a rule

- **Layout.** One flat folder, so nothing imports a parent. Upstream's `src/rules/`,
  `src/shared/`, `src/effect/rules/` and `src/effect/shared/` all land here. `src/index.ts` is
  `index.ts` (plugin `anti-slop`) and `src/effect/index.ts` is `effect.ts` (plugin
  `anti-slop-effect`).
- **Imports.** `@oxlint/plugins` becomes `vite-plus/lint/plugins`, which re-exports it.
  `../shared/x.ts` becomes `./x.ts`.
- **Tests.** Copy the rule's test unchanged except for its tester: import `tester` from
  `@murugappan/tooling/oxlint/rule-tester.ts` instead of building a `RuleTester`.
- **House rules.** Lint applies the repo's rules here, so fix what it reports. Reuse `ast.ts`,
  `scope.ts` and the other helpers here rather than copying upstream's versions.
- Register the rule in `index.ts` or `effect.ts` and enable it in `tooling/lint.config.ts`.

To see what differs from upstream, diff against that commit. `anti-slop-effect/no-service-constructor-imports` is left out: it matches only `./` and `../` imports of `make*` constructors, and this repo imports through `#src/` and has none.
