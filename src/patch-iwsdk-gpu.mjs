#!/usr/bin/env node
// Explicit opt-in compatibility command; never automatically runs on install. On Linux, @iwsdk/vite-plugin-dev launches the managed
// Chromium with `--use-angle=gl`, which cannot reach the GPU headless and silently falls back to
// SwiftShader (~1 fps; see the kit runtime-guard documentation). This rewrites the plugin's auto-detected Linux
// backend to `gl-egl`, which works headed and headless. macOS (metal) and Windows (d3d11) are
// untouched, and `IWSDK_GPU=gpu` keeps the original `gl` as an escape hatch.
// Idempotent and fail-soft: an already-patched or reshaped plugin only prints a note.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'node_modules/@iwsdk/vite-plugin-dev/dist/index.js');
const ORIGINAL = "return { kind: 'hardware', useGl: 'angle', useAngle: 'gl', reason: 'auto' };";
const PATCHED = "return { kind: 'hardware', useGl: 'angle', useAngle: 'gl-egl', reason: 'auto' }; /* iwsdk-agent-kit: scripts/patch-iwsdk-gpu.mjs */";

if (!existsSync(file)) { console.log('patch-iwsdk-gpu: @iwsdk/vite-plugin-dev not installed; skipped'); process.exit(0); }
if (process.platform !== 'linux') { console.log('patch-iwsdk-gpu: Linux only; skipped'); process.exit(0); }
const version = JSON.parse(readFileSync(join(root, 'node_modules/@iwsdk/vite-plugin-dev/package.json'), 'utf8')).version;
if (version !== '1.1.0-rc.2') { console.warn('patch-iwsdk-gpu: unsupported plugin version ' + version + '; skipped'); process.exit(0); }
const text = readFileSync(file, 'utf8');
if (text.includes(PATCHED)) { console.log('patch-iwsdk-gpu: already applied (Linux uses gl-egl)'); process.exit(0); }
const count = text.split(ORIGINAL).length - 1;
if (count === 0 && text.includes("useAngle: 'gl-egl', reason: 'auto'")) { console.log('patch-iwsdk-gpu: already applied by hand (Linux uses gl-egl)'); process.exit(0); }
if (count !== 1) {
  console.warn(`patch-iwsdk-gpu: expected one Linux auto GPU line, found ${count}; the plugin changed, so check docs/gpu-renderer.md and run scripts/check-gpu-renderer.mjs`);
  process.exit(0);
}
writeFileSync(file, text.replace(ORIGINAL, PATCHED));
console.log('patch-iwsdk-gpu: Linux managed browser now uses ANGLE gl-egl (hardware GPU headless)');
