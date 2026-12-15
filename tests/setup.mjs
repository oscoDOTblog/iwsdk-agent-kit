// Loaded with `node --import` before any test. The kit reads coordinator session markers from the environment, so a
// test run started from inside Claude Code, Codex or OpenCode would otherwise inherit that session and fail provider
// checks that assume a plain terminal. Tests that need a coordinator set one explicitly.
for (const name of ['IWSDK_AGENT_COORDINATOR', 'CODEX_THREAD_ID', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT',
  'OPENCODE', 'OPENCODE_SESSION_ID', 'IWSDK_RUNTIME_SCOPE', 'IWSDK_RUNTIME_GUARD_DIR']) {
  delete process.env[name];
}
