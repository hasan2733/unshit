# Contributing

Thanks for helping keep codebases clean.

```bash
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm test
```

1. Branch from `main` and keep each pull request focused.
2. Add a test for every new rule or bug fix.
3. Add user-visible changes under `## [Unreleased]` in `CHANGELOG.md`.
4. Use [Conventional Commits](https://www.conventionalcommits.org/).

## Where things live

New rules belong in `src/detectors/` and are registered in `src/detectors/index.ts`. Read [ARCHITECTURE.md](./ARCHITECTURE.md) first.
Maintainers release with [RELEASING.md](./RELEASING.md).

## Start here

New here? Every open issue labelled [`good first issue`](https://github.com/elbayoumi/unshit/labels/good%20first%20issue) is scoped so you can finish it without a design decision from us. Each one names the file to change, the test to add, and how to reproduce the problem.

1. Comment on the issue to say you are taking it, so two people do not write the same patch.
2. Reproduce it first. If it does not happen on `main`, say so in the issue: we will close it rather than ask you to guess.
3. Branch from `main`, make the smallest change that fixes it, and add the test the issue asks for. The test has to fail before your change and pass after it. A bug fix without that test is not merged.
4. Run `pnpm run typecheck && pnpm test`, then open the pull request and say what changed and why.
5. One issue per pull request.

If you want something larger than a `good first issue`, open an issue describing the problem first so we can agree on the approach before you write code.
