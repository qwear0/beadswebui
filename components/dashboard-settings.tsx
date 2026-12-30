"use client";
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { dashboardEventStyles } from "@/components/dashboard-event-style";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DEFAULT_DASHBOARD_PEER_MODEL, DEFAULT_DASHBOARD_SETTINGS, defaultDashboardPeerModel, normalizeDashboardSettings, type DashboardSettings } from "@/lib/dashboard-types";

const inputClass = "w-full rounded-lg border border-border bg-[var(--surface-2)] p-2 text-sm outline-none focus:ring-2 focus:ring-[var(--brand)]";
export function DashboardSettingsDialog({ settings, onClose }: { settings: DashboardSettings; onClose: () => void }) {
  const [draft, setDraft] = React.useState(() => normalizeDashboardSettings(settings));
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: api.saveDashboardSettings,
    onSuccess: next => {
      qc.setQueryData(["dashboard", "settings"], next);
      onClose();
    },
  });
  const modelFormatValid = /^[a-zA-Z0-9_.:/-]+$/.test(draft.model) && draft.model.length <= 200;
  const peerFormatValid = draft.peerModel === null || (!!draft.peerModel && /^[a-zA-Z0-9_.:/-]+$/.test(draft.peerModel) && draft.peerModel.length <= 200);
  const modelsDistinct = draft.peerModel === null || draft.model !== draft.peerModel;
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
      <DialogTitle>Settings</DialogTitle>
      <section className="space-y-2 rounded-lg border border-border p-3">
        <h2 className="text-sm font-semibold">Цвета рамок в ленте</h2>
        <ul className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
          {Object.entries(dashboardEventStyles).map(([kind, { label, border }]) => (
            <li key={kind} className="flex items-center gap-2">
              <span aria-hidden="true" className={`size-4 shrink-0 rounded border ${border}`} />
              {label}
            </li>
          ))}
        </ul>
      </section>
      <form className="space-y-4" onSubmit={event => { event.preventDefault(); save.mutate(draft); }}>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.summarizationEnabled} onChange={event => setDraft({ ...draft, summarizationEnabled: event.target.checked })} />
          Генерировать описания событий через GPT
        </label>
        <label className="block space-y-1 text-sm"><span>Основная модель</span><input className={inputClass} value={draft.model} required maxLength={200} pattern="[a-zA-Z0-9_.:/-]+" onChange={event => setDraft({ ...draft, model: event.target.value })} /></label>
        {draft.peerModel === null ? <div className="space-y-2 text-sm"><p className="text-muted-foreground">Резервная модель не задана. Описания будут запрашиваться только по основной модели.</p><button type="button" className="rounded-lg border border-border px-3 py-2" onClick={() => setDraft({ ...draft, peerModel: defaultDashboardPeerModel(draft.model) ?? DEFAULT_DASHBOARD_PEER_MODEL })}>Добавить резервную модель</button></div> : <div className="space-y-2">
          <label className="block space-y-1 text-sm"><span>Резервная модель</span><input className={inputClass} value={draft.peerModel} required maxLength={200} pattern="[a-zA-Z0-9_.:/-]+" onChange={event => setDraft({ ...draft, peerModel: event.target.value })} /></label>
          <button type="button" className="rounded-lg border border-border px-3 py-2 text-sm" onClick={() => setDraft({ ...draft, peerModel: null })}>Удалить резервную модель</button>
        </div>}
        {!modelsDistinct && <p role="alert" className="text-sm text-destructive">Основная и резервная модели должны различаться.</p>}
        <label className="block space-y-1 text-sm"><span>Уровень рассуждений</span><select className={inputClass} value={draft.reasoningEffort} onChange={event => setDraft({ ...draft, reasoningEffort: event.target.value as DashboardSettings["reasoningEffort"] })}>{["low", "medium", "high", "xhigh"].map(level => <option key={level}>{level}</option>)}</select></label>
        <label className="block space-y-1 text-sm"><span>Промпт</span><textarea className={`${inputClass} min-h-80 resize-y`} value={draft.prompt} required minLength={20} maxLength={16000} onChange={event => setDraft({ ...draft, prompt: event.target.value })} /></label>
        {save.error && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
        <div className="flex justify-between gap-3"><button type="button" className="rounded-lg border border-border px-3 py-2 text-sm" onClick={() => setDraft({ ...DEFAULT_DASHBOARD_SETTINGS })}>По умолчанию</button><button type="submit" disabled={save.isPending || !modelFormatValid || !peerFormatValid || !modelsDistinct} className="rounded-lg bg-[var(--brand)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{save.isPending ? "Сохранение…" : "Сохранить"}</button></div>
      </form>
    </DialogContent>
  </Dialog>;
}
