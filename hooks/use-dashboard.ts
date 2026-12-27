"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api-client";
import type {
  DashboardEventRef,
  DashboardSummaryAdmitEntry,
  DashboardSummaryItem,
  DashboardSummaryPriority,
  DashboardSummaryScope,
} from "@/lib/dashboard-types";
import { dashboardSummaryIdentity } from "@/lib/dashboard-types";

export function useDashboardActivity() {
  const client = useQueryClient();
  const mail = useInfiniteQuery({
    queryKey: ["dashboard", "activity", "messages"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => api.dashboardActivity("messages", pageParam, AbortSignal.any([signal, AbortSignal.timeout(60_000)])),
    getNextPageParam: page => page.nextCursor ?? undefined,
    refetchInterval: 20_000,
  });
  const beads = useQuery({
    queryKey: ["dashboard", "activity", "beads"],
    queryFn: ({ signal }) => api.dashboardActivity("beads", null, AbortSignal.any([signal, AbortSignal.timeout(60_000)])),
    refetchInterval: 20_000,
  });
  // Both sources can arrive first. Do not mix a previous registration with the
  // most recently received scope, or display a source rejected by the server.
  const mailScope = mail.data?.pages.at(-1)?.scope;
  const scope = beads.dataUpdatedAt > mail.dataUpdatedAt ? beads.data?.scope : mailScope ?? beads.data?.scope;
  const staleMail = !!mail.data?.pages.some(page => page.scope !== scope);
  const staleBeads = !!beads.data && beads.data.scope !== scope;
  useEffect(() => {
    if (staleMail || staleBeads) {
      void client.invalidateQueries({ queryKey: ["dashboard", "activity", staleMail ? "messages" : "beads"] }, { cancelRefetch: false });
    }
  }, [client, scope, staleMail, staleBeads]);
  return { mail, beads, scope, mailPages: mail.error instanceof ApiError ? undefined : mail.data?.pages,
    beadPage: beads.error instanceof ApiError ? undefined : beads.data };
}

export function useDashboardInsights(days: number) {
  return useQuery({
    queryKey: ["dashboard", "insights", days],
    queryFn: ({ signal }) => api.dashboardInsights(days, signal),
    refetchInterval: 30000,
  });
}

export function useQorunReminder() {
  return useQuery({
    queryKey: ["dashboard", "qorun-reminder"],
    queryFn: ({ signal }) => api.qorunReminder(signal),
    refetchInterval: 30_000,
  });
}

export function useDashboardSettings() {
  return useQuery({ queryKey: ["dashboard", "settings"], queryFn: api.dashboardSettings, staleTime: 30_000 });
}

type RelevantEntry = { ref: DashboardEventRef; priority: Exclude<DashboardSummaryPriority, "retry"> };
export interface DashboardSummaryView {
  item?: DashboardSummaryItem;
  checking: boolean;
  error?: string;
  rechecking?: boolean;
  uncertain?: boolean;
}
const ACTIVE_STATES = new Set(["waiting", "running", "retrying"]);
const ACCEPTED_STATES = new Set([...ACTIVE_STATES, "blocked"]);
const shouldPoll = (item: DashboardSummaryItem) => ACTIVE_STATES.has(item.state) || item.reason === "source_retry";
const due = (item: DashboardSummaryItem) => item.reason !== "source_retry" || (item.retryAt ?? 0) <= Date.now();
const MAX_BATCH = 40;
const IDLE_REQUEST_ERROR = "Не удалось подтвердить состояние описания. Проверьте соединение и запросите состояние ещё раз.";
const chunks = <T,>(values: T[], size: number): T[][] => {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
};

/**
 * The browser only admits cards close to the viewport. Status reads are safe to
 * repeat; admission is idempotent and never used as a polling mechanism.
 */
export function useDashboardSummaries(nearby: RelevantEntry[], displayed: DashboardEventRef[], refreshedAt: number) {
  const listed = useMemo(() => new Set(displayed.map(dashboardSummaryIdentity)), [displayed]);
  const entries = nearby.filter(entry => listed.has(dashboardSummaryIdentity(entry.ref)));
  const currentListed = useRef(listed);
  const [stored, setStored] = useState<Record<string, DashboardSummaryItem>>({});
  const [checking, setChecking] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [rechecking, setRechecking] = useState<Record<string, boolean>>({});
  const [uncertain, setUncertain] = useState<Record<string, boolean>>({});
  const currentEntries = useRef(entries);
  const currentStored = useRef(stored);
  const checked = useRef(new Set<string>());
  const checkedRevision = useRef(refreshedAt);
  const statusLocks = useRef(new Set<string>());
  const admissionLocks = useRef(new Set<string>());
  const uncertainAttempts = useRef(new Map<string, symbol>());
  const autoAdmissionAttempts = useRef(new Set<string>());
  const prefetchAccepted = useRef(new Set<string>());
  const promoted = useRef(new Set<string>());
  const missingWhileHidden = useRef(new Map<string, DashboardEventRef>());
  const mounted = useRef(false);
  const statusReader = useRef<((refs: DashboardEventRef[], admitMissing: boolean) => Promise<void>) | null>(null);
  const admissionSender = useRef<((entries: DashboardSummaryAdmitEntry[], replay?: boolean) => Promise<void>) | null>(null);
  const promoter = useRef<((refs: DashboardEventRef[]) => void) | null>(null);

  const setItems = useCallback((refs: DashboardEventRef[], response: { items: Record<string, DashboardSummaryItem> }) => {
    if (!mounted.current) return;
    const received = refs.filter(ref => currentListed.current.has(dashboardSummaryIdentity(ref))).map(ref => {
      const item = response.items[ref.key];
      if (!item || (!ACCEPTED_STATES.has(item.state) && !["done", "failed", "obsolete", "not_accepted"].includes(item.state))) {
        throw new Error("Missing Dashboard summary status");
      }
      return [dashboardSummaryIdentity(ref), { ...item, id: item.id ?? ref.id }] as const;
    });
    setStored(current => {
      const next = { ...current };
      for (const [identity, value] of received) {
        const previous = current[identity];
        const preserveCapacityRefusal = value.state === "not_accepted" && value.reason === "not_found"
          && previous?.state === "not_accepted" && previous.reason === "capacity";
        next[identity] = preserveCapacityRefusal ? previous : value;
      }
      return next;
    });
    setChecking(current => {
      const next = { ...current };
      for (const ref of refs) delete next[dashboardSummaryIdentity(ref)];
      return next;
    });
    setErrors(current => {
      const next = { ...current };
      for (const ref of refs) delete next[dashboardSummaryIdentity(ref)];
      return next;
    });
  }, [setStored, setChecking, setErrors]);

  const setRequestFailure = useCallback((refs: DashboardEventRef[], error: unknown) => {
    if (!mounted.current) return;
    setChecking(current => {
      const next = { ...current };
      for (const ref of refs) delete next[dashboardSummaryIdentity(ref)];
      return next;
    });
    setErrors(current => ({ ...current, ...Object.fromEntries(refs.map(ref => [dashboardSummaryIdentity(ref), IDLE_REQUEST_ERROR])) }));
    // Transport failures do not revoke text; an explicit access denial does.
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      setStored(current => {
        const next = { ...current };
        for (const ref of refs) if (next[dashboardSummaryIdentity(ref)]?.text) delete next[dashboardSummaryIdentity(ref)];
        return next;
      });
    }
  }, [setChecking, setErrors, setStored]);

  const readStatuses = useCallback(async (refs: DashboardEventRef[], admitMissing: boolean) => {
    for (const batch of chunks([...new Map(refs.map(ref => [dashboardSummaryIdentity(ref), ref])).values()], MAX_BATCH)) {
      if (!mounted.current) return;
      const fresh = batch.filter(ref => {
        const identity = dashboardSummaryIdentity(ref);
        return currentListed.current.has(identity) && !statusLocks.current.has(identity) && !admissionLocks.current.has(identity);
      });
      if (!fresh.length) continue;
      fresh.forEach(ref => {
        statusLocks.current.add(dashboardSummaryIdentity(ref));
        setChecking(current => ({ ...current, [dashboardSummaryIdentity(ref)]: true }));
      });
      try {
        const requested = fresh.map(ref => {
          const generation = currentStored.current[dashboardSummaryIdentity(ref)]?.id;
          return generation && /^[a-f0-9]{64}$/.test(generation) ? { ...ref, generation } : ref;
        });
        const attemptsAtRead = new Map(fresh.map(ref => {
          const identity = dashboardSummaryIdentity(ref);
          return [identity, uncertainAttempts.current.get(identity)] as const;
        }));
        const response = await api.dashboardSummaryStatus(requested);
        if (!mounted.current) continue;
        // A read already in flight when a POST became uncertain cannot reconcile it.
        const applicable = fresh.filter(ref => {
          const identity = dashboardSummaryIdentity(ref);
          return currentListed.current.has(identity) && uncertainAttempts.current.get(identity) === attemptsAtRead.get(identity);
        });
        if (!applicable.length) continue;
        setItems(applicable, response);
        const reconciled = applicable.filter(ref => {
          const identity = dashboardSummaryIdentity(ref);
          const item = response.items[ref.key];
          if (!attemptsAtRead.get(identity) || (item.state === "not_accepted" && item.reason === "capacity")) return false;
          uncertainAttempts.current.delete(identity);
          return true;
        });
        if (reconciled.length) setUncertain(current => {
          const next = { ...current };
          for (const ref of reconciled) delete next[dashboardSummaryIdentity(ref)];
          return next;
        });
        const missing = applicable.filter(ref => {
          const identity = dashboardSummaryIdentity(ref);
          if (attemptsAtRead.get(identity)) return false;
          const item = response.items[ref.key];
          const previous = currentStored.current[identity];
          const capacityRefusal = previous?.state === "not_accepted" && previous.reason === "capacity";
          return item?.state === "not_accepted" && item.reason === "not_found" && !capacityRefusal;
        });
        const current = new Map(currentEntries.current.map(entry => [dashboardSummaryIdentity(entry.ref), entry]));
        const admissions: DashboardSummaryAdmitEntry[] = [];
        for (const ref of missing) {
          const identity = dashboardSummaryIdentity(ref);
          const entry = current.get(identity);
          if (!admitMissing || !entry) continue;
          if (document.visibilityState === "hidden") {
            missingWhileHidden.current.set(identity, ref);
            continue;
          }
          missingWhileHidden.current.delete(identity);
          if (autoAdmissionAttempts.current.has(identity)) continue;
          autoAdmissionAttempts.current.add(identity);
          admissions.push(entry);
        }
        if (admissions.length) admissionSender.current?.(admissions);
        for (const ref of applicable) {
          const item = response.items[ref.key];
          if (item && !(item.state === "not_accepted" && item.reason === "not_found")) {
            missingWhileHidden.current.delete(dashboardSummaryIdentity(ref));
          }
        }
      } catch (error) {
        setRequestFailure(fresh, error);
      } finally {
        fresh.forEach(ref => statusLocks.current.delete(dashboardSummaryIdentity(ref)));
      }
    }
  }, [setItems, setRequestFailure]);

  const sendAdmissions = useCallback(async (entries: DashboardSummaryAdmitEntry[], replay = false, trackUncertainty = replay) => {
    const unique = new Map(entries.map(entry => [dashboardSummaryIdentity(entry.ref), entry]));
    for (const chunk of chunks([...unique.values()], MAX_BATCH)) {
      if (!mounted.current) return;
      const batch = chunk.filter(({ ref }) => {
        const identity = dashboardSummaryIdentity(ref);
        return currentListed.current.has(identity) && !admissionLocks.current.has(identity) && !uncertainAttempts.current.has(identity);
      });
      if (!batch.length) continue;
      const refs = batch.map(entry => entry.ref);
      refs.forEach(ref => {
        const identity = dashboardSummaryIdentity(ref);
        admissionLocks.current.add(identity);
        setChecking(current => ({ ...current, [identity]: true }));
      });
      try {
        const response = await api.dashboardSummaryAdmit(batch, replay);
        if (!mounted.current) continue;
        setItems(refs, response);
        for (const entry of batch) {
          const item = response.items[entry.ref.key];
          const identity = dashboardSummaryIdentity(entry.ref);
          if (!replay && item?.state === "not_accepted" && item.reason === "source_retry") {
            // A typed refusal proves no commit. Recheck source before retrying.
            autoAdmissionAttempts.current.delete(identity);
          }
          if (!replay && entry.priority === "prefetch" && item && ACCEPTED_STATES.has(item.state)) {
            prefetchAccepted.current.add(identity);
          }
        }
      } catch (error) {
        setRequestFailure(refs, error);
        if (trackUncertainty && mounted.current) {
          const identities = refs.map(dashboardSummaryIdentity);
          for (const identity of identities) {
            uncertainAttempts.current.set(identity, Symbol());
            autoAdmissionAttempts.current.add(identity);
            missingWhileHidden.current.delete(identity);
            prefetchAccepted.current.delete(identity);
          }
          setUncertain(current => ({ ...current, ...Object.fromEntries(identities.map(identity => [identity, true])) }));
        }
        queueMicrotask(() => statusReader.current?.(refs, false));
      } finally {
        refs.forEach(ref => admissionLocks.current.delete(dashboardSummaryIdentity(ref)));
      }
      const promoteNow = batch
        .filter(entry => !replay && entry.priority === "prefetch" && prefetchAccepted.current.has(dashboardSummaryIdentity(entry.ref)))
        .map(entry => entry.ref);
      if (promoteNow.length) promoter.current?.(promoteNow);
    }
  }, [setItems, setRequestFailure]);

  const promoteAccepted = useCallback((refs: DashboardEventRef[]) => {
    const visible = new Map(currentEntries.current
      .filter(entry => entry.priority === "visible")
      .map(entry => [dashboardSummaryIdentity(entry.ref), entry]));
    const jobs: DashboardSummaryAdmitEntry[] = [];
    for (const ref of refs) {
      const identity = dashboardSummaryIdentity(ref);
      const entry = visible.get(identity);
      if (!entry || !prefetchAccepted.current.has(identity) || promoted.current.has(identity) || admissionLocks.current.has(identity)) continue;
      promoted.current.add(identity);
      jobs.push(entry);
    }
    if (jobs.length) admissionSender.current?.(jobs);
  }, []);
  const entriesSignature = entries
    .map(entry => `${dashboardSummaryIdentity(entry.ref)}:${entry.priority}`)
    .sort().join("|");
  useEffect(() => {
    currentEntries.current = entries;
    currentListed.current = listed;
    currentStored.current = stored;
    statusReader.current = readStatuses;
    admissionSender.current = sendAdmissions;
    promoter.current = promoteAccepted;
  }, [entries, listed, stored, readStatuses, sendAdmissions, promoteAccepted]);

  // Forget withdrawn text, not admission/refusal receipts used by retry controls.
  if (Object.entries(stored).some(([key, item]) => item.text && !listed.has(key))) {
    setStored(Object.fromEntries(Object.entries(stored).filter(([key, item]) => !item.text || listed.has(key))));
  }

  useEffect(() => {
    mounted.current = true;
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      const active = currentEntries.current.filter(entry => {
        const saved = currentStored.current[dashboardSummaryIdentity(entry.ref)];
        return saved && shouldPoll(saved) && due(saved);
      });
      const pendingSource = active.filter(entry => currentStored.current[dashboardSummaryIdentity(entry.ref)].state === "not_accepted");
      const accepted = active.filter(entry => currentStored.current[dashboardSummaryIdentity(entry.ref)].state !== "not_accepted");
      if (accepted.length) void statusReader.current?.(accepted.map(entry => entry.ref), false);
      if (pendingSource.length) void statusReader.current?.(pendingSource.map(entry => entry.ref), true);
      const missing = [...missingWhileHidden.current.values()];
      if (missing.length) void statusReader.current?.(missing, true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onVisibility);
    return () => {
      mounted.current = false;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onVisibility);
    };
  }, []);

  useEffect(() => {
    const visiblePrefetches = currentEntries.current
      .filter(entry => entry.priority === "visible" && prefetchAccepted.current.has(dashboardSummaryIdentity(entry.ref)))
      .map(entry => entry.ref);
    if (visiblePrefetches.length) promoter.current?.(visiblePrefetches);
  }, [entriesSignature]);

  useEffect(() => {
    if (checkedRevision.current !== refreshedAt) {
      checkedRevision.current = refreshedAt;
      checked.current.clear();
      missingWhileHidden.current.clear();
    }
    const active = new Set(currentEntries.current.map(entry => dashboardSummaryIdentity(entry.ref)));
    for (const identity of checked.current) if (!active.has(identity)) checked.current.delete(identity);
    const fresh = currentEntries.current.filter(entry => {
      const identity = dashboardSummaryIdentity(entry.ref);
      if (checked.current.has(identity)) return false;
      checked.current.add(identity);
      return true;
    });
    if (fresh.length) void readStatuses(fresh.map(entry => entry.ref), true);
  }, [entriesSignature, refreshedAt, readStatuses]);

  const activeSignature = entries.filter(entry => {
    const saved = stored[dashboardSummaryIdentity(entry.ref)];
    return saved && shouldPoll(saved);
  }).map(entry => dashboardSummaryIdentity(entry.ref)).sort().join("|");
  useEffect(() => {
    if (!activeSignature) return;
    const poll = () => {
      if (document.visibilityState !== "visible") return;
      const pendingSource: DashboardEventRef[] = [];
      const accepted: DashboardEventRef[] = [];
      for (const { ref } of currentEntries.current) {
        const saved = currentStored.current[dashboardSummaryIdentity(ref)];
        if (!saved || !shouldPoll(saved) || !due(saved)) continue;
        (saved.state === "not_accepted" ? pendingSource : accepted).push(ref);
      }
      if (accepted.length) void statusReader.current?.(accepted, false);
      if (pendingSource.length) void statusReader.current?.(pendingSource, true);
    };
    const timer = window.setInterval(poll, 5_000);
    return () => window.clearInterval(timer);
  }, [activeSignature]);

  const checkStatus = useCallback((ref: DashboardEventRef) => {
    void readStatuses([ref], false);
  }, [readStatuses]);

  const retry = useCallback((ref: DashboardEventRef, item: DashboardSummaryItem) => {
    if (uncertainAttempts.current.has(dashboardSummaryIdentity(ref)) || !item.replayable || (item.retryAt ?? 0) > Date.now()) return;
    const entry = currentEntries.current.find(candidate => dashboardSummaryIdentity(candidate.ref) === dashboardSummaryIdentity(ref));
    if (!entry) return;
    void sendAdmissions([{ ...entry, priority: "retry" }], true);
  }, [sendAdmissions]);

  const retryAdmission = useCallback((ref: DashboardEventRef, item: DashboardSummaryItem) => {
    const identity = dashboardSummaryIdentity(ref);
    const saved = currentStored.current[identity];
    if (uncertainAttempts.current.has(identity) || item.state !== "not_accepted" || item.reason !== "capacity"
      || saved?.state !== "not_accepted" || saved.reason !== "capacity"
      || admissionLocks.current.has(identity)) return;
    const entry = currentEntries.current.find(candidate => dashboardSummaryIdentity(candidate.ref) === identity);
    if (!entry) return;
    void sendAdmissions([entry], false, true);
  }, [sendAdmissions]);

  const recheck = useCallback(async (ref: DashboardEventRef, item: DashboardSummaryItem) => {
    const identity = dashboardSummaryIdentity(ref);
    const scope: DashboardSummaryScope | undefined = item.scope ?? (item.reason === "route_blocked" ? "route" : item.reason === "shared_blocked" ? "shared" : undefined);
    if (!scope || (scope === "route" && !item.route)) return;
    setRechecking(current => ({ ...current, [identity]: true }));
    try {
      const response = await api.dashboardSummaryRecheck(scope, scope === "route" ? item.route : undefined);
      if (response.ok !== true) throw new Error("Dashboard recheck was not confirmed");
      await readStatuses([ref], false);
    } catch {
      if (mounted.current) setErrors(current => ({ ...current, [identity]: "Не удалось запросить повторную проверку доступности." }));
    } finally {
      if (mounted.current) setRechecking(current => ({ ...current, [identity]: false }));
    }
  }, [readStatuses, setErrors, setRechecking]);

  const descriptions: Record<string, DashboardSummaryView> = {};
  for (const identity of listed) {
    descriptions[identity] = {
      item: stored[identity],
      checking: !!checking[identity],
      ...(errors[identity] ? { error: errors[identity] } : {}),
      ...(rechecking[identity] ? { rechecking: true } : {}),
      ...(uncertain[identity] ? { uncertain: true } : {}),
    };
  }
  return { descriptions, checkStatus, retry, retryAdmission, recheck };
}
