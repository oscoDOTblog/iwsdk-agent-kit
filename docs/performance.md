# Daily performance history

Based on GateBoss's Dec 1, 2026 [Quest performance notes](https://github.com/oscoDOTblog/atos-start-2026/blob/98737df464723a5375e084886864e768df1d02cb/docs/quest-performance.md): idle Quest FPS rose from 40–42 to 72.4 after scene traversal, draw batching, pointer, shader and audio changes. That history is contextual, not imported benchmark data.

## Measurement contract

Choose a stable, descriptive profile identifier encoding machine/headset, SDK and browser versions, refresh rate, render resolution/scale, scene/asset revision if external, seed, quality settings and test procedure. Keep this definition documented in the consuming project. Change the profile or scenario ID when the procedure or environment changes. Separate idle and busy scenarios (e.g. for GateBoss: running shift at booth, and three wand casts plus stamp); each needs its own repeatable preparation. An arbitrary open menu is not an idle gameplay benchmark.

- Coordinator: measure the integration branch daily (UTC) and before/after performance-sensitive commits when feasible; workers may record their own clean worktree measurements.
- Warm up for 30 seconds, keep profiler off, and avoid concurrent GPU-intensive emulator runs. Mark --uncontended only when verified; the runtime guard is not a GPU scheduler. Unmarked, dirty and software-rendered observations are retained but not compared.
- Commit or use a clean baseline before measuring. Do not change the checkout or runtime during sampling. The tracker records the checked-out SHA, not a guarantee that the browser is running it: confirm reload/readiness yourself.
- A drop suggests candidate changes; repeat the same scenario and isolate changes before claiming causation. A capped refresh rate can mask improvements. Do not conflate page cadence, XR compositor FPS or frame-time measurements.

## Managed browser (emulator)

Prepare your own guarded runtime as in [runtime guard](runtime-guard.md), confirm browser readiness, actual URL and scenario. Use the same scope for all lifecycle commands. Then:

~~~bash
npm run perf:daily -- --profile legion-rtx4060-dev-72hz-v1 --scenario idle --build dev --uncontended --note "post batching"
npm run perf:report
~~~

The capture waits 30 seconds and samples page requestAnimationFrame three times for about 10 seconds each. Records mean FPS, lowest run FPS, worst frame interval, worst of the three p95 frame intervals, renderer, browser, viewport and DPR. Page cadence is not necessarily the application's XR frame rate. Slow/unready browsers may fail; no measurement is invented. This does not start, navigate, prepare or shut down the browser for you.

## Physical Quest

Follow the project's native XR testing skill. Use a dedicated, user-authorized headset session; do not take over a connected headset. Warm up 30 seconds, turn profiling off and collect at least 30 valid FPS readings for a stable scenario using adb logcat. Example after warmup:

~~~bash
adb -s SERIAL logcat -T 1 -v time -s VrApi > /tmp/quest-idle.log
# Stop collection after the intended scenario window (e.g. 45 s).
npm run perf:quest -- --profile quest3-browser-72hz-v1 --scenario idle --build dev --log /tmp/quest-idle.log --uncontended
~~~

Review the log to exclude startup, stale records, other apps or scenario transitions before importing. The parser accepts VrApi FPS= or FPS: fields; other formats require a project adapter. It records mean and minimum of reported FPS samples, not individual frame intervals. Production and dev are separate. GateBoss production still needs a real Enter VR click, so do not fabricate unattended results. Raw log files are not copied into history. Repeat busy scenario runs separately.

## Daily updates and scheduling

History is append-only per-sample JSON under Git's common directory /agent-workflow/performance, shared across local worktrees, not committed or pushed. Back it up if long-term retention matters. The report shows latest observations per day/branch/profile/scenario (up to 30 rows), UTC dates, latest versus comparable prior day, latest versus previous comparable sample, candidate changed files and notes. Earlier same-day captures remain in JSON. Missing days are not interpolated.

The kit installs no background jobs or paid model calls. To automate, the operator may schedule a trusted local script using cron/systemd or a dedicated GPU runner. The script must run in an isolated benchmark checkout, select the intended commit and refresh its dependencies/assets, configure a distinct port, launch its own managed browser, verify readiness, prepare the exact scenario with a project-owned smoke helper, call perf:daily, then stop only the browser it owns (including on failure). Do not run on a live collaboration workspace or silently reset dirty work. If setup fails, report that failure and the missing measurement. Generic CI runners without a GPU are not representative of Quest or local hardware FPS.

For example, after creating and testing a project-specific executable daily-benchmark.sh, an operator can opt in to cron:

~~~cron
0 9 * * * /absolute/path/daily-benchmark.sh >> /absolute/path/daily-benchmark.log 2>&1
~~~

The time is the host's local timezone; reports group by UTC. The wrapper should run npm run perf:report even when the benchmark fails and preserve its failure exit status. A reporting-only job can call perf:report from the project without starting a browser. No scheduler is activated by the installer, and the kit cannot generate a physical Quest measurement without a prepared headset.

## Frame cost review

Review hidden scene traversal, static batching/draw calls, pointer queries, shader first-use hitches, pooled allocations, shared audio contexts, skinning bounds, and any new per-frame work. These were important in GateBoss, not universal fixes: do not change other projects' architecture blindly.
