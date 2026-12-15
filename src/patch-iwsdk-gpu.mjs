#!/usr/bin/env node
// Explicit opt-in compatibility command; never runs automatically on install. On Linux, @iwsdk/vite-plugin-dev launches
// the managed Chromium with `--use-angle=gl`, which cannot reach the GPU headless and silently falls back to SwiftShader
// (~1 fps; see the GPU section of docs/runtime-guard.md). This rewrites the plugin's auto-detected Linux backend to
// `gl-egl`, which works headed and headless. macOS (metal) and Windows (d3d11) are untouched, and `IWSDK_GPU=gpu` keeps
// the original `gl` as an escape hatch.
//
// Idempotent and fail-soft: it changes a file only when the plugin's dist/ holds exactly one copy of the known line, so
// an already-patched or reshaped plugin only prints a note. 1.1.0-rc.2 through 1.3.0-rc.0 all still launch Linux with
// plain `gl` (1.3 moved the line into a hashed chunk, so every dist/*.js file is searched).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ORIGINAL = "return { kind: 'hardware', useGl: 'angle', useAngle: 'gl', reason: 'auto' };";
const PATCHED = "return { kind: 'hardware', useGl: 'angle', useAngle: 'gl-egl', reason: 'auto' }; /* iwsdk-agent-kit: patch-gpu */";
const PATCHED_BEFORE = '/* iwsdk-agent-kit: scripts/patch-iwsdk-gpu.mjs */'; // marker written by 0.6 and earlier

/** Patch the project's installed plugin. Returns { changed, message }; never throws for an unknown plugin shape. */
export function patchGpu(root = process.cwd(), platform = process.platform) {
  const dist = join(root, 'node_modules/@iwsdk/vite-plugin-dev/dist');
  if (!existsSync(dist)) return { changed: false, message: '@iwsdk/vite-plugin-dev not installed; skipped' };
  if (platform !== 'linux') return { changed: false, message: 'Linux only; skipped' };
  const files = readdirSync(dist).filter(name => name.endsWith('.js')).map(name => join(dist, name));
  const texts = new Map(files.map(file => [file, readFileSync(file, 'utf8')]));
  if ([...texts.values()].some(text => text.includes(PATCHED) || text.includes(PATCHED_BEFORE))) {
    return { changed: false, message: 'already applied (Linux uses gl-egl)' };
  }
  const hits = [...texts].map(([file, text]) => [file, text.split(ORIGINAL).length - 1]).filter(([, count]) => count);
  const count = hits.reduce((total, [, n]) => total + n, 0);
  if (count === 0 && [...texts.values()].some(text => text.includes("useAngle: 'gl-egl', reason: 'auto'"))) {
    return { changed: false, message: 'already applied by hand (Linux uses gl-egl)' };
  }
  if (count !== 1) {
    return { changed: false, message: `expected one Linux auto GPU line, found ${count}; the plugin changed, so check its ` +
      'GPU settings (IWSDK_GPU) and run the GPU check (see docs/runtime-guard.md)' };
  }
  const [file] = hits[0];
  writeFileSync(file, texts.get(file).replace(ORIGINAL, PATCHED));
  return { changed: true, message: 'Linux managed browser now uses ANGLE gl-egl (hardware GPU headless)' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log('patch-iwsdk-gpu: ' + patchGpu().message);
}
