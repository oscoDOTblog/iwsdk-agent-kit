import { dirname, join } from 'node:path';

/**
 * Codex's legacy `workspace-write` sandbox mounts every `.git` it finds read-only, including the repository's common
 * Git directory that a linked worktree commits through (`--add-dir` does not lift it). A worker there cannot write
 * `index.lock`, so it cannot commit. A permission profile with explicit nested grants can: the worktree's own Git
 * directory, the shared object store and only this branch's ref and reflog directories.
 */
export const CODEX_PROFILE = 'iwsdk-worker';
export function codexWritableRoots(feature, common) {
  if (!feature.gitDir) throw new Error('Codex worker requires its resolved worktree Git directory');
  return [feature.gitDir, join(common, 'objects'),
    dirname(join(common, 'refs', 'heads', feature.branch)),
    dirname(join(common, 'logs', 'refs', 'heads', feature.branch))];
}
export function codexSandboxArgs(feature, common) {
  const filesystem = codexWritableRoots(feature, common).map(root => `${JSON.stringify(root)}="write"`).join(',');
  return ['-c', `default_permissions="${CODEX_PROFILE}"`, '-c',
    `permissions.${CODEX_PROFILE}={extends=":workspace",filesystem={${filesystem}}}`];
}
/** No model call: prove the exact worker grants (a temp file in each root, then a Git read) before inference. */
export function codexWriteProbe(feature, common) {
  return { command: 'codex', args: ['sandbox', ...codexSandboxArgs(feature, common), '--',
    '/bin/sh', '-c', 'set -eu\nfor root do\n probe=$(mktemp "$root/.iwsdk-write-XXXXXX")\n rm -- "$probe"\ndone\ngit status --porcelain >/dev/null',
    'iwsdk-write-probe', ...codexWritableRoots(feature, common)] };
}
