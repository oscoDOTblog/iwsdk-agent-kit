---
name: iwsdk-perf
description: Measure and compare IWSDK frame rate (emulator page cadence or Quest VrApi logs) in the kit's daily performance history. Use when asked to measure FPS, check for a performance regression, or record before and after numbers for a performance-sensitive change.
---

# IWSDK performance tracking

<!-- Installed by iwsdk-agent-kit. init replaces this file and keeps a backup; put project notes in AGENT_CONTEXT.md. -->

Captures need the GPU to themselves. If something else is using it, say that the change is performance-sensitive and leave the capture for later.

## Before measuring

- Pick a stable profile ID that encodes the machine or headset, SDK and browser versions, refresh rate, resolution, build, content seed and quality settings. Pick a scenario ID with its own repeatable preparation. Change the ID whenever the procedure or environment changes. An open menu is not an idle gameplay benchmark.
- Use a clean, committed checkout, keep the profiler off, and confirm the browser really runs that checkout.

## Measuring

- **Emulator:** on a prepared runtime you own (see the iwsdk-runtime skill), run `npm run perf -- daily --profile P --scenario S --build dev`. It warms up for 30 s, then samples the page's requestAnimationFrame cadence three times for 10 s. Add `--uncontended` only after checking that no other GPU load is running, and `--note TEXT` to say what changed.
- **Quest:** use a dedicated headset session the user has authorized. Warm up for 30 s with the profiler off, collect at least 30 VrApi FPS readings (`adb -s SERIAL logcat -T 1 -v time -s VrApi > /tmp/run.log`), and remove startup or transition lines. Then run `npm run perf -- quest --profile P --scenario S --build dev --log /tmp/run.log`.
- **Report:** `npm run perf -- report` prints the daily history, deltas against comparable samples and the files that changed between them.

## Reading results

- Never compare emulator page cadence with Quest FPS. A capped refresh rate can hide an improvement.
- A drop points to candidate changes. Repeat under matching conditions before naming a cause.
- Record a blocked or missing run as blocked or missing, never as an estimate.
- Do not start paid agents, take over a headset or install a scheduler on your own.

Full reference: `node_modules/iwsdk-agent-kit/docs/performance.md`.
