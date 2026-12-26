# AGENTS.md

`@robertying/thu-learn-lib` is a TypeScript client for Tsinghua's Web Learning (learn.tsinghua.edu.cn) and the registrar's calendar, published to npm as ESM and used by [learnX](https://github.com/robertying/learnX) (React Native). [CONTRIBUTING.md](CONTRIBUTING.md) has the commands, the layout of `src/` and how testing and releasing work; read it first.

## Rules

- `pnpm format`, then `pnpm typecheck`, `pnpm lint` and `pnpm test` must pass before committing (CI runs `pnpm lint --deny-warnings` and `pnpm format --check`).
- The library has to bundle in React Native (Metro): no `node:` modules or Node-only APIs in `src/`, nor packages that import them. HTML pages are read through `src/html.ts`. Requests go through the helper's `fetch` (`HelperConfig.fetch`, which tests replace); cookies are that `fetch`'s job, so only `src/cookies.ts` (the `./cookies` entry point for Node) may import fetch-cookie or tough-cookie.
- Times the library returns are `ServerTime` strings (ISO 8601 in Beijing time with the offset); keep new time fields that way.
- Errors are plain `{ reason, extra }` objects with a `FailReason`, not `Error` instances. `Learn2018Helper` methods wrap their module call in `parsed()`, which turns a parser's `TypeError` into `INVALID_RESPONSE`; wrap new ones too.
- Public API docs live on `Learn2018Helper` in `src/index.ts`; module functions only note what the helper's doc doesn't (request counts, server quirks). Server codes and their meanings go in `src/codes.ts`.
- Every user-visible change gets an entry under the next version in [CHANGELOG.md](CHANGELOG.md), marked `(_BREAKING CHANGE_)` with a migration note when it breaks callers. Only the maintainer pushes release tags (pushing one publishes to npm).
- Docs and comments say why, and what isn't plain from the code. They don't restate what the code shows, or keep lists (of files, functions, versions, counts) that a change elsewhere would leave stale: point to where the list lives instead.
- Test new or changed requests offline against `test/helpers/fake-server.ts`, shaped like the real responses, and check request counts where an API promises them.

## Live tests

- `pnpm test:live` uses a real account from `test/live/.env`. Never print or commit its values.
- The live tests are read-only unless `LIVE_ALLOW_WRITES=1`. Don't set it, or run a `LIVE_ONCE` check that leaves a trace on the account (`test/live/once.test.ts`), without the account owner's OK for that run.
- Record what a live run finds about the server in [docs/server-behavior.md](docs/server-behavior.md).
