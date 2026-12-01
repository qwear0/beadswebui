import { fail } from "@/lib/api";
import { readDashboardBeads } from "@/lib/bd";
import { listProjects } from "@/lib/config";
import { aggregateInsights, collectProjectInsights, prepareInsights } from "@/lib/insights";
import { readInteractionsStrict } from "@/lib/interactions";

export const dynamic = "force-dynamic";

const registry = () => listProjects().map(({ id, name, path }) => ({ id, name, path }));
type Project = ReturnType<typeof registry>[number];
const snapshots = new Map<string, Promise<ReturnType<typeof prepareInsights>>>();
const snapshotKey = ({ id, name, path }: Project) => JSON.stringify([id, name, path]);

function readSnapshot(project: Project) {
  const key = snapshotKey(project);
  const cached = snapshots.get(key);
  if (cached) return cached;
  const pending = readDashboardBeads(project.path).then(beads =>
    prepareInsights(beads, readInteractionsStrict(project.path), []));
  snapshots.set(key, pending);
  const evict = () => { if (snapshots.get(key) === pending) snapshots.delete(key); };
  // Share even a slow in-flight read; expire successful inputs after completion.
  void pending.then(() => { setTimeout(evict, 30_000).unref(); }, evict);
  return pending;
}

export async function GET(request: Request) {
  try {
    const days = Math.min(365, Math.max(7, Math.floor(Number(new URL(request.url).searchParams.get("days")) || 30)));
    const now = Date.now();
    const projects = registry();
    const keys = new Set(projects.map(snapshotKey));
    for (const key of snapshots.keys()) if (!keys.has(key)) snapshots.delete(key);
    const results: Parameters<typeof aggregateInsights>[0] = [];
    let next = 0;
    const collect = async () => {
      while (!request.signal.aborted && next < projects.length) {
        const index = next++;
        const project = projects[index];
        try {
          const source = await readSnapshot(project);
          if (request.signal.aborted) return;
          results[index] = { ...project, metrics: collectProjectInsights(source, days, now) };
        } catch {
          results[index] = { ...project, metrics: null };
        }
      }
    };
    await Promise.all([collect(), collect()]);
    if (request.signal.aborted) return new Response(null, { status: 499 });
    if (JSON.stringify(projects) !== JSON.stringify(registry())) {
      return Response.json({ error: "The project list changed. Insights will refresh.", code: "projects_changed" }, { status: 409 });
    }
    return Response.json(aggregateInsights(results, days, now), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}
