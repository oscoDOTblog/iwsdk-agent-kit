// Loaded with `node --import` before any test. The kit reads each coding tool's session marker from the
// environment, so a test run started from inside one would otherwise inherit it. Tests that need a marker set one.
for (const name of ['IWSDK_AGENT_COORDINATOR', 'CODEX_THREAD_ID', 'ANTIGRAVITY_AGENT', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT',
  'OPENCODE', 'OPENCODE_SESSION_ID', 'IWSDK_RUNTIME_SCOPE', 'IWSDK_RUNTIME_GUARD_DIR']) {
  delete process.env[name];
}
