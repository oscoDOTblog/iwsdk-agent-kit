# Contributing

Keep changes generic across IWSDK presets and SDK versions. Never commit game-specific assets, credentials, private paths or unrelated source code.

- **Tests.** Add tests for installer, runtime guard and CLI changes, and run `npm test` before opening a PR. It must pass from a plain terminal and from inside Claude Code, Codex or OpenCode; `tests/setup.mjs` clears their session markers, and CI checks each one.
- **Removing something `init` installs.** Add its hash or default value to `src/retired.mjs`, so that `init` cleans up unedited copies, and add an upgrade test.
- **What every session loads.** Keep the `AGENTS.md` section in `src/install.mjs` short; a test caps it at 2,000 characters. Procedures belong in `skills/`.
- **IWSDK versions.** `testedIwsdk` in `package.json` is the range `doctor` accepts without a warning. Raise `max` once the "Check against IWSDK releases" workflow passes on that release. To run it yourself, install the packed kit in a real app and run `node tests/live/check.mjs /path/to/app`.
- **Changelog.** Note user-visible changes in `CHANGELOG.md`, including renamed commands and upgrade steps.
- **Releases.** Bump `version` in `package.json` in the PR. Once it merges and tests pass on `main`, CI tags it (`v0.8.1`), and projects installed with `#semver:^0.8.0` pick it up with `npm update iwsdk-agent-kit`.
- **Live checks.** List any check that needs a signed-in CLI or a headset separately in your PR. Mocked tests do not cover them.
