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

## Sign your work (DCO)

Every commit needs a `Signed-off-by` line, which certifies the [Developer Certificate of Origin](https://developercertificate.org/): that you wrote the change or have the right to submit it under this project's license.

```sh
git commit -s -m "Explain the change"
```

## License

By contributing, you agree that your contributions are licensed under the Apache License 2.0.
