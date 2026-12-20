// Feed newline-delimited lesson_generation events on stdin. No network or provider requests.
import { createInterface } from "node:readline";
import type { GenerationTrace } from "../server/lesson/diagnostics.ts";

const groups = new Map<string, Map<string, GenerationTrace>>();
for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const trace = JSON.parse(line) as GenerationTrace;
  if (trace.event !== "lesson_generation") continue;
  const key = [trace.promptVersion, trace.source, trace.sentences].join("/");
  const jobs = groups.get(key) ?? new Map<string, GenerationTrace>();
  jobs.set(trace.jobId, trace);
  groups.set(key, jobs);
}

for (const [group, jobs] of groups) {
  const traces = [...jobs.values()];
  const delivered = traces.filter(t => t.delivered).length;
  const attempts = traces.flatMap(t => t.attempts);
  const repairs = attempts.filter(a => a.kind === "patch" || a.kind === "rewrite");
  const total = traces.some(t => t.costUsd == null) ? null : traces.reduce((sum, t) => sum + t.costUsd!, 0);
  const elapsed = traces.map(t => t.elapsedMs).sort((a, b) => a - b);
  console.log(JSON.stringify({
    group, jobs: traces.length, delivered, fractionDelivered: delivered / traces.length,
    p95Ms: elapsed[Math.ceil(elapsed.length * 0.95) - 1],
    calls: traces.reduce((sum, t) => sum + t.calls, 0),
    automaticCorrections: attempts.reduce((sum, a) => sum + a.corrections, 0),
    omittedAids: traces.reduce((sum, t) => sum + t.omittedAids, 0),
    repairCallsMeasured: repairs.length,
    meanRepairUsd: repairs.length ? repairs.reduce((sum, a) => sum + a.costUsd, 0) / repairs.length : null,
    usdPerDeliveredIncludingFailures: total !== null && delivered ? total / delivered : null,
  }));
}
