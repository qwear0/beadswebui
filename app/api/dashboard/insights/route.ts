import { fail } from "@/lib/api";
import { readDashboardBeads } from "@/lib/bd";
import { listProjects } from "@/lib/config";
import { aggregateInsights, collectProjectInsights } from "@/lib/insights";
import { readInteractionsStrict } from "@/lib/interactions";

export const dynamic = "force-dynamic";

const registry = () => listProjects().map(({ id, name, path }) => ({ id, name, path }));

export async function GET(request: Request) {
  try {
    const days = Math.min(365, Math.max(7, Math.floor(Number(new URL(request.url).searchParams.get("days")) || 30)));
    const now = Date.now();
    const projects = registry();
    const results: Parameters<typeof aggregateInsights>[0] = [];
    // As with Dashboard activity, read at most two repositories at a time.
    for (let offset = 0; offset < projects.length; offset += 2) {
      const batch = await Promise.all(projects.slice(offset, offset + 2).map(async ({ id, name, path }) => {
        try {
          const beads = await readDashboardBeads(path);
          const events = readInteractionsStrict(path);
          return { id, name, metrics: collectProjectInsights(beads, events, [], days, now) };
        } catch {
          return { id, name, metrics: null };
        }
      }));
      for (const result of batch) results.push(result);
    }
    if (JSON.stringify(projects) !== JSON.stringify(registry())) {
      return Response.json({ error: "The project list changed. Insights will refresh.", code: "projects_changed" }, { status: 409 });
    }
    return Response.json(aggregateInsights(results, days, now), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}
