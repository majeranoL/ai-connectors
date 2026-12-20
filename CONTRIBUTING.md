# Contributing to ai-connectors

Thanks for helping. Bug reports, recipes and fixes are all welcome.

## Before you start

- For anything bigger than a small fix, open an issue first so we can agree on the approach.
- Keep ai-connectors neutral between agents: a feature should work for Claude Code and Codex alike, and leave room for a third agent later.
- ai-connectors must never read, store or forward anyone's login tokens.

## Working on the code

```sh
npm install
npm test           # builds, then runs every test
npm run typecheck
```

Tests never call the real CLIs. Use the scripted `FakeAgent` in `test/helpers.ts` for runner tests, the samples in `test/fixtures` for adapter parsing, and the stand-in programs in `test/fixtures/bin` for end-to-end tests. If you change how a CLI's output is read, add or update a sample from that CLI's documentation.

Windows is the main platform, so every push runs the tests on Windows as well as Linux. Paths, `.cmd` wrappers from npm and line endings are the usual Windows surprises; `src/adapters/resolve.ts` explains how ai-connectors starts the CLIs there.

To try the desktop app from a checkout, run `npm run app`. `npm run dist:app` builds an unsigned installer for your system in `release/`.

## Reporting a problem

Open an issue with the "Something isn't working" form. The output of `ai-connectors doctor` (the Checks tab in the app) answers most first questions, and in the app, **Copy a problem report** under Settings copies your versions and the newest errors to paste in. Never paste login tokens or API keys; ai-connectors doesn't need them.

## Releasing (maintainers)

1. Set the new version in `package.json` (`npm version 0.2.0 --no-git-tag-version`), commit it, and push.
2. Tag that commit and push the tag: `git tag v0.2.0 && git push origin v0.2.0`.
3. The Release workflow runs the tests, builds the Windows, macOS and Linux installers, and makes a draft release with them and a `SHA256SUMS.txt`.
4. Read the draft on GitHub, edit the notes, and publish it. Publishing runs the npm workflow, which publishes the command to npm if the repository has an `NPM_TOKEN` secret.

The installers aren't code-signed yet, so Windows shows a SmartScreen warning the first time someone opens one.

## Sign your work (DCO)

Every commit needs a `Signed-off-by` line, which certifies the [Developer Certificate of Origin](https://developercertificate.org/): that you wrote the change or have the right to submit it under this project's license.

```sh
git commit -s -m "Explain the change"
```

## License

By contributing, you agree that your contributions are licensed under the Apache License 2.0.
