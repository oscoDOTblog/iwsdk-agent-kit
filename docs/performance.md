# Daily performance history

The kit keeps an append-only history of frame-rate measurements, so a regression shows up the day it lands instead of weeks later. Agents get the short version from the `iwsdk-perf` skill. This page is the full reference.

## Measurement contract

Choose a stable profile ID that encodes the machine or headset, SDK and browser versions, refresh rate, render resolution or scale, the scene or asset revision if it lives outside the repo, the content seed, quality settings and the test procedure. Document it in your project. Change the profile or scenario ID whenever the procedure or environment changes. Keep idle and busy scenarios separate, each with its own repeatable preparation (for example "idle at the main booth" and "three spell casts and a stamp"). An arbitrary open menu is not an idle gameplay benchmark.

- Measure the integration branch daily (UTC) and before and after performance-sensitive commits. This is coordinator work, because it needs an uncontended GPU. Feature workers note performance-sensitive changes in their reports.
- Warm up for 30 seconds, keep the profiler off, and avoid running other GPU-heavy emulators at the same time. Mark `--uncontended` only after checking. The runtime guard is not a GPU scheduler. Unmarked, dirty and software-rendered observations are kept but never compared.
- Measure a clean, committed checkout and do not change it or the runtime while sampling. The tracker records the checked-out SHA, which does not prove the browser runs it: confirm the reload yourself.
- A drop points to candidate changes. Repeat the same scenario and isolate changes before claiming a cause. A capped refresh rate can hide an improvement. Page cadence, XR compositor FPS and frame times are different measurements.

## Emulator

Prepare your own guarded runtime as described in the [runtime guard](runtime-guard.md), and confirm the browser is ready, the actual URL and the scenario. Use the same scope for every command. Then:

```bash
npm run perf -- daily --profile laptop-rtx4060-dev-72hz-v1 --scenario idle --build dev --uncontended --note "after batching"
npm run perf -- report
```

`daily` holds this worktree's runtime lease for the whole capture. It waits 30 seconds, then samples the page's requestAnimationFrame three times for about 10 seconds each. It records mean FPS, the lowest run's FPS, the worst frame interval, the worst of the three 95th-percentile frame intervals, the renderer, browser, viewport and device pixel ratio. Page cadence is not necessarily the application's XR frame rate. A slow or unready browser fails the capture, and no number is invented. It does not start, navigate, prepare or stop the browser for you.

## Physical Quest

Follow your project's native XR testing procedure, and use a dedicated headset session the user has authorized. Never take over a connected headset. Warm up for 30 seconds with profiling off, then collect at least 30 valid FPS readings for a stable scenario:

```bash
adb -s SERIAL logcat -T 1 -v time -s VrApi > /tmp/quest-idle.log
# Stop after the scenario window (for example 45 s).
npm run perf -- quest --profile quest3-browser-72hz-v1 --scenario idle --build dev --log /tmp/quest-idle.log --uncontended
```

Remove startup lines, stale records, other apps and scenario transitions from the log before importing it. The parser accepts VrApi `FPS=` or `FPS:` fields; other formats need a project adapter. It records the mean and minimum of the reported FPS values, not individual frame intervals. Production and dev builds are tracked separately. If a production build needs a real "Enter VR" click, do not fake unattended results. Raw logs are not copied into the history. Measure busy scenarios in separate runs.

## History and scheduling

History is stored as one JSON file per sample under `.git/agent-workflow/performance/` in Git's common directory. It is shared by local worktrees and never committed or pushed, so back it up if long-term retention matters. The report shows the latest observation per day, branch, profile and scenario (up to 30 rows, UTC dates), the change against the closest comparable earlier day and sample, the files that changed in between, and notes. Missing days are not filled in.

The kit installs no background jobs and makes no model calls. To automate measurements, schedule a trusted local script with cron, systemd or a dedicated GPU runner. The script must:

1. Use an isolated benchmark checkout, select the intended commit and refresh its dependencies and assets.
2. Configure a distinct port, launch its own managed browser and confirm it is ready.
3. Prepare the exact scenario with a project-owned smoke helper, then call `npm run perf -- daily`.
4. Stop only the browser it started, including on failure.

Never run it in a live collaboration workspace or reset dirty work. If setup fails, report the failure and the missing measurement. CI runners without a GPU say nothing about Quest or local frame rates. For example, after testing a project-specific `daily-benchmark.sh`:

```cron
0 9 * * * /absolute/path/daily-benchmark.sh >> /absolute/path/daily-benchmark.log 2>&1
```

The cron time is the host's local time zone, while reports group by UTC. The wrapper should run `npm run perf -- report` even when the benchmark fails, and keep the failure's exit status.

## Reviewing frame cost

Common sources of frame cost: hidden scene traversal, static batching and draw calls, pointer queries, shader compilation on first use, allocations that should be pooled, separate audio contexts, skinning bounds, and any new per-frame work. These are starting points, not universal fixes. Check your project's own performance rules before changing its architecture.
