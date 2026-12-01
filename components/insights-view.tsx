"use client";
import * as React from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from "recharts";
import { useApp } from "@/components/app-context";
import { DashboardHeader } from "@/components/dashboard-header";
import { InsightsWind } from "@/components/insights-wind";
import { useInsights } from "@/hooks/use-beads";
import { useDashboardInsights } from "@/hooks/use-dashboard";
import type { DashboardInsightsData, InsightsData } from "@/lib/api-client";

const HUMAN = "#3b82f6";
const AGENT = "#8b5cf6";
const RANGES = [7, 30, 90];
const WIP_KEY = "bmus.wipLimits";
const DASHBOARD_WIP_KEY = "bmus.dashboard.wipLimits";
// Only columns where a work-in-progress limit is meaningful.
const WIP_COLUMNS = ["ready", "in_progress", "blocked"];

function loadWip(key: string): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(key) || "{}");
  } catch {
    return {};
  }
}

const shortDate = (d: string) => d.slice(5); // YYYY-MM-DD → MM-DD
const hrs = (h: number) => (h >= 48 ? `${(h / 24).toFixed(1)}d` : `${h.toFixed(1)}h`);

export function InsightsView() {
  const { projectId } = useApp();
  const [days, setDays] = React.useState(30);
  const [split, setSplit] = React.useState(true);
  const { data, isLoading } = useInsights(projectId, days);
  return <InsightsPage days={days} setDays={setDays} data={data} isLoading={isLoading} attribution={{ split, setSplit }} />;
}

export function DashboardInsightsView() {
  const [days, setDays] = React.useState(30);
  const { data, isLoading, error } = useDashboardInsights(days);
  return <InsightsPage days={days} setDays={setDays} data={data} isLoading={isLoading} error={error} />;
}

function InsightsPage({ days, setDays, data, isLoading, error, attribution }: {
  days: number;
  setDays: (days: number) => void;
  data?: InsightsData | DashboardInsightsData;
  isLoading: boolean;
  error?: Error | null;
  attribution?: { split: boolean; setSplit: (split: boolean) => void };
}) {
  const waiting = isLoading && !data;
  const range = (
    <div role="group" aria-label="Time range" className="flex shrink-0 overflow-hidden rounded-[8px] border border-border">
      {RANGES.map((r) => (
        <button
          key={r}
          type="button"
          aria-pressed={days === r}
          onClick={() => setDays(r)}
          className={`px-[10px] py-[5px] text-[12px] ${
            days === r ? "bg-[var(--brand)] text-white" : "bg-[var(--surface-2)] text-[var(--text-2)]"
          }`}
        >
          {r}d
        </button>
      ))}
    </div>
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      {attribution ? <div className="flex flex-wrap items-center gap-3 border-b border-border px-6 py-4">
        <h1 className="text-[15px] font-[650]">Insights</h1>
        <span className="text-[12px] text-[var(--text-3)]">· flow metrics, human vs agent</span>
        <span className="flex-1" />
        <label className="flex items-center gap-[6px] text-[12px] text-[var(--text-2)]">
          <input type="checkbox" checked={attribution.split} onChange={(e) => attribution.setSplit(e.target.checked)} style={{ accentColor: "var(--brand)" }} />
          Split by human/agent
        </label>
        {range}
      </div> : <DashboardHeader active="/dashboard/insights">{range}</DashboardHeader>}

      <div className="relative isolate min-h-0 flex-1">
        {!attribution && !error && <InsightsWind key={days} loading={waiting} />}
        <div className="relative z-10 h-full overflow-y-auto p-5 motion-safe:peer-data-departing:[&_[data-insights-card]>*]:animate-[bdFade_300ms_ease-out]">
          {waiting ? (
            attribution && <div className="p-8 text-center text-[13px] text-[var(--text-3)]">Loading insights…</div>
          ) : error ? (
            <div role="alert" className="p-8 text-center text-[13px] text-destructive">Could not load Insights. {error.message}</div>
          ) : !data ? (
            <div className="p-8 text-center text-[13px] text-[var(--text-3)]">No data.</div>
          ) : (
            <InsightsMetrics data={data} split={attribution?.split ?? false} />
          )}
        </div>
      </div>
    </div>
  );
}

function InsightsMetrics({ data, split }: { data: InsightsData | DashboardInsightsData; split: boolean }) {
  const global = "projects" in data;
  const wipLimits = <WipLimits columns={data.columns} storageKey={global ? DASHBOARD_WIP_KEY : WIP_KEY} />;
  const kpis = (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Kpi label={`Closed (last ${data.days}d)`} value={String(data.throughput.reduce((sum, point) => sum + point.total, 0))} />
      <Kpi label="Cycle p50" value={data.cycle.overall.count ? hrs(data.cycle.overall.p50) : "—"} />
      <Kpi label="Cycle p90" value={data.cycle.overall.count ? hrs(data.cycle.overall.p90) : "—"} />
      <Kpi label="In progress" value={String(data.columns.find((c) => c.id === "in_progress")?.count ?? 0)} />
    </div>
  );
  const unavailable = global ? data.projects.filter((project) => project.counts === null).length : 0;
  if (global && data.projects.length === 0) {
    return <p className="p-8 text-center text-[13px] text-[var(--text-3)]">No registered projects.</p>;
  }
  if (global && unavailable === data.projects.length) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-5">
        <p role="alert" className="text-sm text-destructive">Insights are unavailable for all registered projects.</p>
        <TopProjects projects={data.projects} />
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      {unavailable > 0 && (
        <p role="alert" className="text-sm text-destructive">
          {unavailable} {unavailable === 1 ? "project is" : "projects are"} unavailable. Totals include only projects that could be loaded.
        </p>
      )}
      {global ? wipLimits : kpis}

      {!global && !data.hasEvents && (
        <div className="rounded-[8px] border border-border bg-[var(--surface-2)] px-3 py-2 text-[12px] text-[var(--text-3)]">
          No interaction log found for this project — metrics are derived from bead
          created/closed timestamps (best effort).
        </div>
      )}

      <Panel title={`Throughput · closed per day${split ? " (human vs agent)" : ""}`}>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={data.throughput} margin={{ top: 6, right: 8, bottom: 0, left: -18 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11 }} stroke="var(--text-3)" />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="var(--text-3)" />
            <Tooltip
              contentStyle={{ fontSize: 12, background: "var(--surface)", border: "1px solid var(--border)" }}
              labelFormatter={shortDate}
            />
            {split ? (
              <>
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="human" stackId="a" fill={HUMAN} name="Human" radius={[0, 0, 0, 0]} />
                <Bar dataKey="agent" stackId="a" fill={AGENT} name="Agent" radius={[3, 3, 0, 0]} />
              </>
            ) : (
              <Bar dataKey="total" fill="var(--brand)" name="Closed" radius={[3, 3, 0, 0]} />
            )}
          </BarChart>
        </ResponsiveContainer>
      </Panel>

      <Panel title="Created vs closed">
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={data.createdClosed} margin={{ top: 6, right: 8, bottom: 0, left: -18 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11 }} stroke="var(--text-3)" />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="var(--text-3)" />
            <Tooltip
              contentStyle={{ fontSize: 12, background: "var(--surface)", border: "1px solid var(--border)" }}
              labelFormatter={shortDate}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Line type="monotone" dataKey="created" stroke="#64748b" strokeWidth={2} dot={false} name="Created" />
            <Line type="monotone" dataKey="closed" stroke="#16a34a" strokeWidth={2} dot={false} name="Closed" />
          </LineChart>
        </ResponsiveContainer>
      </Panel>

      <div className={`grid gap-5 md:grid-cols-2 ${global ? "items-start" : ""}`}>
        <div className={`flex min-w-0 flex-col gap-5 ${global ? "" : "[&>section]:flex-1"}`}>
          <Panel title="Cycle time (in progress → closed)">
            <div className="flex flex-col gap-2">
              <CycleRow label="Overall" stat={data.cycle.overall} />
              {!global && (
                <>
                  <CycleRow label="👤 Human" stat={data.cycle.human} />
                  <CycleRow label="🤖 Agent" stat={data.cycle.agent} />
                </>
              )}
            </div>
          </Panel>
          {global && <TopProjects projects={data.projects} />}
        </div>

        <Panel title="Aging work in progress">
          {data.aging.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-[var(--text-3)]">Nothing in progress.</div>
          ) : (
            <div className="flex flex-col gap-[6px]">
              {data.aging.map((a) => (
                <div key={"projectId" in a ? `${a.projectId}/${a.id}` : a.id} className="flex items-center gap-2 text-[12.5px]">
                  {"projectName" in a && (
                    <span className="max-w-[30%] truncate text-[11px] text-[var(--text-3)]" title={a.projectName}>{a.projectName}</span>
                  )}
                  <span className="shrink-0 font-mono text-[11px] text-[var(--text-3)]">{a.id}</span>
                  <span className="min-w-0 flex-1 truncate text-[var(--text-2)]" title={a.title}>{a.title}</span>
                  <span
                    className="rounded-full px-[7px] py-px text-[11px] font-semibold"
                    style={{
                      color: a.days >= 7 ? "#ef4444" : "var(--text-2)",
                      background: a.days >= 7 ? "#ef444418" : "var(--surface-2)",
                    }}
                  >
                    {a.days}d
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {global ? kpis : wipLimits}
    </div>
  );
}

function WipLimits({ columns, storageKey }: { columns: InsightsData["columns"]; storageKey: string }) {
  // Metrics render only after the client query has returned data.
  const [wip, setWip] = React.useState(() => loadWip(storageKey));
  const setLimit = (id: string, value: number) => {
    const next = { ...wip, [id]: value };
    setWip(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  };

  return (
    <Panel title="Work-in-progress limits">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {columns
          .filter((c) => WIP_COLUMNS.includes(c.id))
          .map((c) => {
            const limit = wip[c.id] ?? 0;
            const over = limit > 0 && c.count > limit;
            return (
              <div
                key={c.id}
                className="flex items-center justify-between rounded-[10px] border bg-[var(--surface-2)] p-3"
                style={{ borderColor: over ? "#ef4444" : "var(--border)" }}
              >
                <div>
                  <div className="flex items-center gap-[6px] text-[12.5px] font-[550]">
                    <span className="h-[8px] w-[8px] rounded-full" style={{ background: c.color }} />
                    {c.name}
                  </div>
                  <div
                    className="text-[18px] font-[650]"
                    style={{ color: over ? "#ef4444" : "var(--text)" }}
                  >
                    {c.count}
                    {over && <span className="ml-1 text-[11px] font-medium">over limit</span>}
                  </div>
                </div>
                <label className="flex flex-col items-end gap-[3px] text-[10.5px] text-[var(--text-3)]">
                  limit
                  <input
                    type="number"
                    min={0}
                    value={limit || ""}
                    placeholder="0"
                    onChange={(e) => setLimit(c.id, Math.max(0, Number(e.target.value) || 0))}
                    className="h-7 w-14 rounded-md border border-border bg-[var(--surface)] px-2 text-right text-[12px] text-[var(--text)] outline-none"
                  />
                </label>
              </div>
            );
          })}
      </div>
      <div className="text-[11px] text-[var(--text-3)]">
        Limits are per-device (stored in this browser). 0 = no limit.
      </div>
    </Panel>
  );
}

function TopProjects({ projects }: { projects: DashboardInsightsData["projects"] }) {
  const max = projects.reduce((peak, { counts }) => Math.max(peak, counts?.opened ?? 0, counts?.closed ?? 0), 1);
  return (
    <Panel title="Top projects">
      <div className="flex gap-4 text-[11px] text-[var(--text-3)]" aria-hidden="true">
        <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-[var(--brand)]" />Opened</span>
        <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-green-500" />Closed</span>
      </div>
      <ul tabIndex={0} aria-label="Projects ranked by openings and closures" className="bd-scroll flex max-h-60 flex-col gap-2.5 overflow-y-auto overscroll-contain pr-2">
        {projects.map(({ id, name, counts }) => (
          <li key={id} className="flex shrink-0 flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2 text-[12px] text-[var(--text-2)]">
              <span className="truncate" title={name}>{name}</span>
              {counts ? (
                <span className="shrink-0 font-mono tabular-nums">
                  <span className="sr-only">Opened: </span>{counts.opened}
                  <span aria-hidden="true"> / </span>
                  <span className="sr-only">, closed: </span>{counts.closed}
                </span>
              ) : <span className="shrink-0 text-[var(--text-3)]">Unavailable</span>}
            </div>
            {counts && (
              <div aria-hidden="true" className="relative h-3 rounded-sm bg-[var(--surface-2)]">
                <div className="absolute inset-y-0 left-0 rounded-sm bg-[var(--brand)]" style={{ width: `${counts.opened / max * 100}%` }} />
                <div className="absolute top-[3px] left-0 h-1.5 rounded-sm bg-green-500" style={{ width: `${counts.closed / max * 100}%` }} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div data-insights-card className="rounded-[12px] border border-border bg-[var(--surface)] p-4">
      <div className="text-[11px] uppercase tracking-[.03em] text-[var(--text-3)]">{label}</div>
      <div className="mt-1 text-[22px] font-[650] tracking-[-.02em]">{value}</div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section data-insights-card className="flex flex-col gap-3 rounded-[13px] border border-border bg-[var(--surface)] p-[16px_18px]">
      <div className="text-[13px] font-semibold">{title}</div>
      {children}
    </section>
  );
}

function CycleRow({ label, stat }: { label: string; stat: { p50: number; p90: number; count: number } }) {
  return (
    <div className="flex items-center justify-between rounded-[9px] bg-[var(--surface-2)] px-3 py-2 text-[12.5px]">
      <span className="font-[550] text-[var(--text-2)]">{label}</span>
      {stat.count === 0 ? (
        <span className="text-[var(--text-3)]">no closed beads</span>
      ) : (
        <span className="flex items-center gap-3 font-mono text-[12px]">
          <span title="median">p50 {hrs(stat.p50)}</span>
          <span title="90th percentile" className="text-[var(--text-3)]">p90 {hrs(stat.p90)}</span>
          <span className="text-[var(--text-3)]">· {stat.count}</span>
        </span>
      )}
    </div>
  );
}
