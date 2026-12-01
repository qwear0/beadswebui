import "server-only";
import type { Bead } from "./schema";
import { originOf, type Origin } from "./attribution";
import type { RawInteraction } from "./interactions";
import { BOARD_COLUMNS, colOf } from "./board-columns";
import { makeIndex } from "./beads-view";

/**
 * Flow metrics for the Insights dashboard, derived from the bead list plus the
 * interaction log (status transitions). Everything is computed server-side so
 * the client only renders. Reuses lib/interactions readInteractions output.
 */

const DAY = 86_400_000;

export interface DayPoint {
  date: string;
  human: number;
  agent: number;
  total: number;
}
export interface CreatedClosedPoint {
  date: string;
  created: number;
  closed: number;
}
export interface CycleStat {
  /** hours */
  p50: number;
  p90: number;
  count: number;
}
export interface AgingItem {
  id: string;
  title: string;
  days: number;
  origin: Origin;
}
export interface ColumnCount {
  id: string;
  name: string;
  color: string;
  count: number;
}
export interface InsightsData {
  days: number;
  throughput: DayPoint[];
  createdClosed: CreatedClosedPoint[];
  cycle: { overall: CycleStat; human: CycleStat; agent: CycleStat };
  aging: AgingItem[];
  columns: ColumnCount[];
  hasEvents: boolean;
}

export interface ProjectActivity {
  id: string;
  name: string;
  counts: { opened: number; closed: number } | null;
}

export interface DashboardInsightsData {
  days: number;
  throughput: Pick<DayPoint, "date" | "total">[];
  createdClosed: CreatedClosedPoint[];
  cycle: { overall: CycleStat };
  aging: (Omit<AgingItem, "origin"> & { projectId: string; projectName: string })[];
  columns: ColumnCount[];
  projects: ProjectActivity[];
}

const ms = (iso?: string | null): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round(sorted[idx] * 10) / 10;
}
function cycleStat(durations: number[]): CycleStat {
  const s = [...durations].sort((a, b) => a - b);
  return { p50: percentile(s, 50), p90: percentile(s, 90), count: s.length };
}

function dayBuckets(days: number, now: number) {
  const buckets: string[] = [];
  for (let t = now - days * DAY; t <= now; t += DAY) buckets.push(dayKey(t));
  return buckets;
}

export function prepareInsights(beads: Bead[], events: RawInteraction[], humanAllowlist: string[]) {
  const index = makeIndex(beads);

  // From the interaction log: first in_progress per issue + close events.
  const firstInProgress = new Map<string, number>();
  const closeEvents: { issueId: string; at: number; actor?: string }[] = [];
  for (const ev of events) {
    if (ev.kind !== "field_change" || ev.extra?.field !== "status" || !ev.issue_id) continue;
    const at = ms(ev.created_at);
    if (at === null) continue;
    if (ev.extra.new_value === "in_progress") {
      const prev = firstInProgress.get(ev.issue_id);
      if (prev === undefined || at < prev) firstInProgress.set(ev.issue_id, at);
    } else if (ev.extra.new_value === "closed") {
      closeEvents.push({ issueId: ev.issue_id, at, actor: ev.actor });
    }
  }
  const hasEvents = closeEvents.length > 0 || firstInProgress.size > 0;

  // Retain metric inputs, not exported prose, comments or raw log records.
  const closes: { at: number; origin: Origin; hours: number | null }[] = [];
  const addClose = (bead: Bead, at: number, origin: Origin) => {
    const start = firstInProgress.get(bead.id) ?? ms(bead.started_at) ?? ms(bead.created_at);
    closes.push({ at, origin, hours: start !== null && at > start ? (at - start) / 3_600_000 : null });
  };
  if (closeEvents.length > 0) {
    for (const ce of closeEvents) {
      const bead = index.get(ce.issueId);
      if (!bead) continue;
      addClose(bead, ce.at, originOf(ce.actor, humanAllowlist));
    }
  } else {
    for (const b of beads) {
      const at = ms(b.closed_at);
      if (at === null) continue;
      addClose(b, at, originOf(b.assignee || b.created_by, humanAllowlist));
    }
  }

  const created = beads.map(b => ms(b.created_at)).filter(at => at !== null);
  const aging: (Omit<AgingItem, "days"> & { start: number })[] = [];
  for (const b of beads) {
    if (b.status !== "in_progress" && b.status !== "hooked") continue;
    const startT =
      firstInProgress.get(b.id) ?? ms(b.started_at) ?? ms(b.updated_at) ?? ms(b.created_at);
    if (startT === null) continue;
    aging.push({
      id: b.id,
      title: b.title,
      start: startT,
      origin: originOf(b.assignee || b.created_by, humanAllowlist),
    });
  }

  // Column counts (current snapshot) for WIP limits.
  const counts = new Map(BOARD_COLUMNS.map((c) => [c.id, 0]));
  for (const b of beads) {
    const col = colOf(b, index);
    if (col) counts.set(col, (counts.get(col) ?? 0) + 1);
  }
  const columns = BOARD_COLUMNS.map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color,
    count: counts.get(c.id) ?? 0,
  }));

  return { created, closes, aging, columns, hasEvents };
}

export function collectProjectInsights(source: ReturnType<typeof prepareInsights>, days: number, now: number) {
  const start = now - days * DAY;
  const buckets = dayBuckets(days, now);
  const tp = new Map(buckets.map(date => [date, { date, human: 0, agent: 0, total: 0 }]));
  const cc = new Map(buckets.map(date => [date, { date, created: 0, closed: 0 }]));
  const dur = { all: [] as number[], human: [] as number[], agent: [] as number[] };
  for (const { at, origin, hours } of source.closes) {
    if (at < start || at > now) continue;
    const key = dayKey(at);
    const point = tp.get(key);
    if (point) { point.total++; point[origin]++; }
    const count = cc.get(key);
    if (count) count.closed++;
    if (hours !== null) { dur.all.push(hours); dur[origin].push(hours); }
  }
  for (const at of source.created) {
    if (at < start || at > now) continue;
    const count = cc.get(dayKey(at));
    if (count) count.created++;
  }
  const aging = source.aging.map(({ start, ...item }) => ({ ...item, days: Math.round((now - start) / DAY * 10) / 10 }));
  aging.sort((a, b) => b.days - a.days);
  return {
    throughput: buckets.map((d) => tp.get(d)!),
    createdClosed: buckets.map((d) => cc.get(d)!),
    durations: dur,
    aging: aging.slice(0, 12),
    columns: source.columns,
    hasEvents: source.hasEvents,
  };
}

export function computeInsights(
  beads: Bead[], events: RawInteraction[], humanAllowlist: string[], days: number, now: number,
): InsightsData {
  const { durations, ...metrics } = collectProjectInsights(prepareInsights(beads, events, humanAllowlist), days, now);
  return {
    ...metrics,
    days,
    cycle: {
      overall: cycleStat(durations.all), human: cycleStat(durations.human), agent: cycleStat(durations.agent),
    },
  };
}

export function aggregateInsights(
  projects: { id: string; name: string; metrics: ReturnType<typeof collectProjectInsights> | null }[],
  days: number,
  now: number,
): DashboardInsightsData {
  const createdClosed = dayBuckets(days, now).map(date => ({ date, created: 0, closed: 0 }));
  const columns = BOARD_COLUMNS.map(({ id, name, color }) => ({ id, name, color, count: 0 }));
  const aging: DashboardInsightsData["aging"] = [];
  const durations: number[] = [];
  const activity: ProjectActivity[] = [];
  // Resolve bead IDs, dependency state, and timestamp fallback per project before rolling up.
  for (const { id, name, metrics } of projects) {
    if (!metrics) {
      activity.push({ id, name, counts: null });
      continue;
    }
    let opened = 0;
    let closed = 0;
    metrics.createdClosed.forEach((point, index) => {
      opened += point.created;
      closed += point.closed;
      createdClosed[index].created += point.created;
      createdClosed[index].closed += point.closed;
    });
    activity.push({ id, name, counts: { opened, closed } });
    metrics.columns.forEach((column, index) => { columns[index].count += column.count; });
    for (const item of metrics.aging) {
      aging.push({ id: item.id, title: item.title, days: item.days, projectId: id, projectName: name });
    }
    for (const hours of metrics.durations.all) durations.push(hours);
  }
  const volume = ({ counts }: ProjectActivity) => counts ? counts.opened + counts.closed : -1;
  activity.sort((a, b) => volume(b) - volume(a) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  aging.sort((a, b) => b.days - a.days);
  return {
    days, createdClosed, columns,
    throughput: createdClosed.map(({ date, closed }) => ({ date, total: closed })),
    aging: aging.slice(0, 12),
    cycle: { overall: cycleStat(durations) },
    projects: activity,
  };
}
