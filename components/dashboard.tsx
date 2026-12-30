"use client";
import * as React from "react";
import { Loader2, Settings } from "lucide-react";
import type { AgentsResponse } from "@/lib/api-client";
import { avatarColor, initials, relTime } from "@/lib/beads-view";
import { useAgents } from "@/hooks/use-agents";
import { useDashboardActivity, useDashboardSettings, useDashboardSummaries, useQorunReminder } from "@/hooks/use-dashboard";
import { AgentTopology, topologyGroups } from "@/components/agent-topology";
import { DashboardHeader, dashboardFeedWidth } from "@/components/dashboard-header";
import { DashboardSettingsDialog } from "@/components/dashboard-settings";
import { DashboardEventDetail } from "@/components/dashboard-event-detail";
import { dashboardEventStyles } from "@/components/dashboard-event-style";
import { compareDashboardEvents, dashboardSummaryIdentity, isDashboardEventId, type DashboardEvent, type DashboardEventRef, type DashboardSummaryItem } from "@/lib/dashboard-types";

const GROUP_RANK_INTERVAL_MS = 10 * 60 * 1000;

export function Dashboard() {
  const agents = useAgents();
  const reminder = useQorunReminder();
  const settings = useDashboardSettings();
  const activity = useDashboardActivity();
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [selected, setSelected] = React.useState<DashboardEvent | null>(null);
  const [now, setNow] = React.useState(0);
  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const [lastPresence, setLastPresence] = React.useState<{ data: AgentsResponse; receivedAt: number } | null>(null);
  if (agents.data?.availability === "available" && (lastPresence?.data !== agents.data || lastPresence.receivedAt !== agents.dataUpdatedAt)) {
    setLastPresence({ data: agents.data, receivedAt: agents.dataUpdatedAt });
  }
  const snapshot = agents.data?.availability === "available" ? agents.data : lastPresence?.data;
  const receivedAt = agents.data?.availability === "available" ? agents.dataUpdatedAt : lastPresence?.receivedAt ?? 0;
  // Age the server's observation using local elapsed time, not the browser's
  // wall clock offset. A delayed fetch must not silently erase the topology.
  const elapsed = Math.max(0, (now || receivedAt) - receivedAt);
  const observedNow = Date.parse(snapshot?.observedAt ?? "") + elapsed;
  const active = (snapshot?.agents ?? []).filter(agent => agent.liveness === "online");
  const delayed = !!snapshot && (elapsed > 45_000 || active.some(agent => observedNow - Date.parse(agent.observedAt) > 45_000));
  const unavailable = !!agents.error || agents.data?.availability === "unavailable";
  const partialPresence = snapshot?.errors.some(error => error.code !== "unlinked_agents" && ["presence", "state", "registry"].includes(error.source));
  const groups = topologyGroups(active, active);
  const [groupOrder, setGroupOrder] = React.useState({ rankedAt: 0, ranks: new Map<string, number>() });
  const rankingTime = Math.max(now, receivedAt);
  const rerank = groups.length > 0 && (groupOrder.rankedAt === 0 ||
    (!unavailable && !delayed && rankingTime - groupOrder.rankedAt >= GROUP_RANK_INTERVAL_MS));
  const rank = (key: string) => groupOrder.ranks.get(key) ?? groupOrder.ranks.size;
  groups.sort((a, b) => {
    const countDiff = rerank ? b.workers.length + Number(!!b.owner) - (a.workers.length + Number(!!a.owner)) : 0;
    return countDiff || rank(a.key) - rank(b.key);
  });
  // Keep the live groups, not a frozen presence snapshot. New groups go last until the next ranking.
  if (rerank || groups.some(group => !groupOrder.ranks.has(group.key))) {
    const ranks = new Map(rerank ? undefined : groupOrder.ranks);
    for (const { key } of groups) {
      if (!ranks.has(key)) ranks.set(key, ranks.size);
    }
    setGroupOrder({ rankedAt: rerank ? rankingTime : groupOrder.rankedAt, ranks });
  }
  return <main className="flex h-full min-h-0 flex-col" aria-label="Dashboard">
    <DashboardHeader active="/dashboard" activity={<>
      <span className="text-xs text-muted-foreground" role="status">{activity.beads.isFetching && (activity.beads.data ? "Обновляются события Beads…" : "Загружаются события Beads…")}</span>
      <button aria-label="Settings" onClick={() => setSettingsOpen(true)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-[var(--surface)] text-[var(--text-2)] hover:bg-[var(--surface-2)]"><Settings size={18} /></button>
    </>}>
      <div className="flex items-center gap-2">
        {!reminder.error && reminder.data?.due != null && <span aria-label={`qorun-improve: ${reminder.data.due}`} className="rounded-full bg-[var(--surface-2)] px-2 text-xs font-medium tabular-nums">{reminder.data.due}</span>}
        {snapshot && <span className="text-right text-xs text-muted-foreground">{groups.length} {groups.length === 1 ? "group" : "groups"} · {active.length} {unavailable || delayed ? "last observed online" : "online"}</span>}
      </div>
    </DashboardHeader>
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      <section aria-label="Активные агенты" className="bd-scroll min-h-0 flex-1 overflow-y-auto p-4">
        {agents.isLoading && <Loader2 className="animate-spin text-muted-foreground" aria-label="Загрузка агентов" size={18} />}
        {unavailable && <p role="alert" className="mb-3 text-sm text-destructive">Данные агентов недоступны.{snapshot ? " Показан последний полученный снимок; текущая активность не подтверждена." : ""}{agents.error ? ` ${agents.error.message}` : ""}</p>}
        {!unavailable && delayed && <p role="alert" className="mb-3 text-sm text-destructive">Обновление сведений об агентах задерживается. Показан последний полученный снимок; текущая активность не подтверждена.</p>}
        {!unavailable && partialPresence && <p role="alert" className="mb-3 text-sm text-destructive">Часть сведений об агентах недоступна.</p>}
        {snapshot && <AgentTopology agents={active} visible={active} now={observedNow} unavailable={unavailable || delayed} interactive={false} groups={groups} />}
      </section>
      <aside aria-label="Активность всех проектов" className={`flex min-h-0 h-1/2 flex-col border-t border-border bg-[var(--surface)] lg:h-full lg:border-l lg:border-t-0 ${dashboardFeedWidth}`}>
        {settings.error && <p role="alert" className="p-4 text-sm text-destructive">{settings.error.message}</p>}
        {settings.data && <DashboardFeed key={JSON.stringify([settings.data, activity.scope])} summarizationEnabled={settings.data.summarizationEnabled} activity={activity} now={now || settings.dataUpdatedAt} onSelect={setSelected} />}
      </aside>
    </div>
    {settingsOpen && settings.data && <DashboardSettingsDialog settings={settings.data} onClose={() => setSettingsOpen(false)} />}
    {selected && <DashboardEventDetail event={selected} agents={agents.data?.agents ?? []} onClose={() => setSelected(null)} />}
  </main>;
}

function dashboardSummaryErrorText(item: DashboardSummaryItem | undefined): string | undefined {
  if (!item || item.reason === "not_found" || item.reason === "source_retry" || item.reason === "summarization_disabled") return;
  switch (item.state) {
    case "waiting":
    case "running":
    case "retrying": return;
    case "done": return item.text ? undefined : "Обработчик не вернул текст описания.";
  }
  switch (item.reason) {
    case "capacity": return "Очередь временно заполнена; запрос не принят.";
    case "storage_unavailable": return "Не удалось сохранить состояние обработки.";
    case "executor_unavailable": return "Исполнитель описаний сейчас недоступен.";
    case "source_unavailable": return "Исходное событие пока недоступно.";
    case "source_obsolete": return "Источник события изменился или устарел.";
    case "route_blocked": return "Нет доступа к модели. Проверьте настройки.";
    case "shared_blocked": return "Доступ к общему исполнителю заблокирован. Проверьте настройки.";
    case "malformed": return "Запрос отклонён из-за неверного формата.";
    case "invalid": return "Параметры запроса недопустимы.";
  }
  switch (item.state) {
    case "blocked": return "Обработка заблокирована. Проверьте настройки.";
    case "obsolete": return "Задание устарело; описание недоступно.";
    case "failed": return "Обработка завершилась с ошибкой.";
    case "not_accepted": return "Запрос на создание описания не принят.";
  }
}

function DashboardFeed({ activity, now, onSelect, summarizationEnabled }: { activity: ReturnType<typeof useDashboardActivity>; now: number; onSelect: (event: DashboardEvent) => void; summarizationEnabled: boolean }) {
  const { mail, beads, scope, mailPages, beadPage } = activity;
  const root = React.useRef<HTMLDivElement>(null);
  const sentinel = React.useRef<HTMLDivElement>(null);
  const [limit, setLimit] = React.useState(40);
  const [nearViewport, setNearViewport] = React.useState<{ ref: DashboardEventRef; priority: "visible" | "prefetch" }[]>([]);
  const items = React.useMemo(() => {
    const byId = new Map<string, DashboardEvent>();
    for (const page of [...(mailPages ?? []), beadPage]) {
      if (!page || page.scope !== scope) continue;
      for (const item of page.items) if (!byId.has(item.id) && isDashboardEventId(item.id)) byId.set(item.id, item);
    }
    return [...byId.values()].sort(compareDashboardEvents);
  }, [mailPages, beadPage, scope]);
  const displayed = React.useMemo(() => items.slice(0, limit), [items, limit]);
  const signature = JSON.stringify(displayed.map(dashboardSummaryIdentity));
  const mailCards = React.useMemo(() => displayed.filter(item => item.source === "message"), [displayed]);
  const beadCards = React.useMemo(() => displayed.filter(item => item.source === "bead"), [displayed]);
  const mailSummaries = useDashboardSummaries(nearViewport, mailCards, mail.dataUpdatedAt);
  const beadSummaries = useDashboardSummaries(nearViewport, beadCards, beads.dataUpdatedAt);

  React.useEffect(() => {
    if (!summarizationEnabled) return;
    const nearby = new Map<string, { ref: DashboardEventRef; priority: "visible" | "prefetch" }>();
    const visible = new Map<string, DashboardEventRef>();
    const publish = () => {
      const entries = new Map(nearby);
      for (const [identity, ref] of visible) entries.set(identity, { ref, priority: "visible" });
      setNearViewport([...entries.values()]);
    };
    const readRef = (target: Element) => {
      const data = (target as HTMLElement).dataset;
      return { key: data.eventKey!, id: data.eventId! };
    };
    const prefetchObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const ref = readRef(entry.target);
        const identity = dashboardSummaryIdentity(ref);
        if (entry.isIntersecting) nearby.set(identity, { ref, priority: "prefetch" });
        else nearby.delete(identity);
      }
      publish();
    }, { root: root.current, rootMargin: "80px", threshold: 0 });
    const visibilityObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const ref = readRef(entry.target);
        const identity = dashboardSummaryIdentity(ref);
        if (entry.isIntersecting) visible.set(identity, ref);
        else visible.delete(identity);
      }
      publish();
    }, { root: root.current, rootMargin: "0px", threshold: 0 });
    root.current?.querySelectorAll("[data-event-key]").forEach(element => {
      prefetchObserver.observe(element);
      visibilityObserver.observe(element);
    });
    return () => {
      prefetchObserver.disconnect();
      visibilityObserver.disconnect();
    };
  }, [signature, summarizationEnabled]);

  // Read enough mail history to cover the displayed time range before presenting
  // older issue activity as though there were no intervening messages.
  const oldestMail = items.filter(item => item.source === "message").at(-1)?.at;
  const cutoff = displayed.at(-1)?.at;
  const { isFetching, error, fetchNextPage } = mail;
  const hasNextPage = mail.hasNextPage && mailPages?.at(-1)?.scope === scope;
  const needsMail = !!hasNextPage && (!oldestMail || !cutoff || Date.parse(oldestMail) >= Date.parse(cutoff));
  React.useEffect(() => {
    if (needsMail && !isFetching && !error) void fetchNextPage();
  }, [needsMail, isFetching, error, fetchNextPage]);

  React.useEffect(() => {
    const target = sentinel.current;
    if (!target) return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      if (limit < items.length) setLimit(current => current + 30);
      else if (hasNextPage && !isFetching && !error) void fetchNextPage();
    }, { root: root.current, rootMargin: "160px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [limit, items.length, isFetching, error, hasNextPage, fetchNextPage]);

  const errors = [...new Set([
    ...(mail.data?.pages.flatMap(page => page.errors) ?? []), ...(beads.data?.errors ?? []),
    ...(mail.error ? [`Не удалось обновить сообщения. ${mail.error.message}`] : []),
    ...(beads.error ? [`Не удалось обновить события Beads.${beadPage && beadPage.scope === scope ? " Показан последний полученный снимок." : ""} ${beads.error.message}`] : []),
  ])];
  return <div ref={root} className="bd-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3">
    {errors.map(error => <p role="alert" key={error} className="p-3 text-sm text-destructive">{error}</p>)}
    <ol className="space-y-2">{displayed.map(item => {
      const ref = { key: item.key, id: item.id };
      const { descriptions, checkStatus, retry, retryAdmission, recheck } = item.source === "message" ? mailSummaries : beadSummaries;
      const description = descriptions[dashboardSummaryIdentity(ref)];
      const status = description?.item;
      const summary = status?.state === "done" ? status.text : undefined;
      const summaryError = dashboardSummaryErrorText(status);
      const canReplay = !description?.uncertain && !!status?.replayable && !(status.state === "not_accepted" && status.reason === "capacity") && ["failed", "obsolete", "not_accepted"].includes(status.state) && (status.retryAt ?? 0) <= now;
      const recheckScope = status?.scope ?? (status?.reason === "route_blocked" ? "route" : status?.reason === "shared_blocked" ? "shared" : undefined);
      const canRecheck = status?.state === "blocked" && (recheckScope === "shared" || (recheckScope === "route" && !!status.route));
      const { label, border } = dashboardEventStyles[item.kind];
      const heading = item.source === "message" ? `${item.senderName} → ${item.recipientName}` : item.projectName;
      return <li key={item.id} data-event-key={item.key} data-event-id={item.id}>
      <button aria-label={summary ? undefined : `${heading} · ${label}: ${item.title}`} onClick={() => onSelect(item)} className={`flex w-full items-start gap-3 rounded-xl border ${border} bg-background p-3 text-left transition-colors hover:bg-[var(--surface-2)] focus-visible:outline-2 focus-visible:outline-[var(--brand)]`}>
        <span aria-hidden="true" className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white" style={{ background: avatarColor(item.actor) }}>{initials(item.actor)}</span>
        <span className="min-w-0 flex-1">
          <span className="mb-1 flex items-start justify-between gap-2"><span className="break-words text-[11px] font-semibold text-[var(--text-2)] [overflow-wrap:anywhere]">{heading}<span className="font-normal"> · {label}</span></span><time dateTime={item.at} className="shrink-0 text-[10px] text-[var(--text-3)]">{relTime(item.at)}</time></span>
          <span className="block break-words text-[13px] leading-relaxed [overflow-wrap:anywhere]">{summary || item.title}</span>
          {summaryError && <span role="alert" className="mt-1 block text-xs text-destructive">{summaryError}</span>}
          {description?.error && <span role="alert" className="mt-1 block text-xs text-destructive">{description.error}</span>}
        </span>
      </button>
      {description?.uncertain && <span role="alert" className="mt-1 block text-xs text-destructive">Результат повтора не подтверждён. Автоматическая повторная отправка отключена; проверьте состояние.</span>}
      {(description?.error || description?.uncertain) && <button type="button" disabled={description.checking} onClick={() => checkStatus(ref)} className="mt-1 rounded px-2 py-1 text-xs text-muted-foreground underline hover:text-foreground disabled:opacity-50">Проверить состояние</button>}
      {!description?.uncertain && status?.state === "not_accepted" && status.reason === "capacity" && <button type="button" disabled={description?.checking} onClick={() => retryAdmission(ref, status)} className="mt-1 rounded px-2 py-1 text-xs text-muted-foreground underline hover:text-foreground disabled:opacity-50">Повторить запрос в очередь</button>}
      {canReplay && <button type="button" disabled={description?.checking} onClick={() => retry(ref, status!)} className="mt-1 rounded px-2 py-1 text-xs text-muted-foreground underline hover:text-foreground disabled:opacity-50">Повторить обработку</button>}
      {canRecheck && <button type="button" disabled={description?.rechecking} onClick={() => recheck(ref, status!)} className="mt-1 rounded px-2 py-1 text-xs text-muted-foreground underline hover:text-foreground disabled:opacity-50">Перепроверить доступность</button>}
    </li>;
    })}</ol>
    <div ref={sentinel} className="flex h-8 justify-center p-2">{mail.isFetching && <Loader2 size={16} className="animate-spin text-muted-foreground" aria-label="Загрузка событий" />}</div>
  </div>;
}
