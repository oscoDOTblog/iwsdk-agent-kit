# Contributing

Keep changes generic across IWSDK presets and SDK versions. Never commit game-specific assets, credentials, private paths or unrelated source code.

- **Tests.** Add tests for installer changes, CLI adapters and orchestrator behavior, and run `npm test` before opening a PR. It must pass from a plain terminal and from inside Claude Code, Codex or OpenCode; `tests/setup.mjs` clears their session markers, and CI checks each one.
- **Agent definitions.** When you change a file in `templates/.claude`, `.codex` or `.opencode`, add its new sha256 to `templates/versions.json`. `init` only updates a project's copy that matches a listed version, and a test fails until the hash is listed.
- **What every session loads.** Keep the `AGENTS.md` section in `src/install.mjs` short; a test caps it at 2,000 characters. Procedures belong in `skills/`.
- **CLI flags.** If you change a flag in `src/backends.mjs`, update `REQUIRED_FLAGS` and check it against the current CLI's `--help`.
- **IWSDK versions.** `testedIwsdk` in `package.json` is the range `doctor` accepts without a warning. Raise `max` only after running `runtime -- dev up`, `runtime -- gpu`, `runtime -- patch-gpu` and a `cli-sync` call against that release.
- **Changelog.** Note user-visible changes in `CHANGELOG.md`, including renamed commands and upgrade steps.
- **Releases.** Bump `version` in `package.json` in the PR. Once it merges and tests pass on `main`, CI tags it (`v0.7.1`), and projects installed with `#semver:^0.7.0` pick it up with `npm update iwsdk-agent-kit`.
- **Live checks.** List any check that needs a signed-in CLI or a headset separately in your PR. Mocked tests do not cover them.
