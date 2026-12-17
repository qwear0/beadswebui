import type { DashboardEvent } from "@/lib/dashboard-types";

export const dashboardEventStyles = {
  created: { label: "Создание задачи", border: "border-blue-600/35 dark:border-blue-400/35" },
  closed: { label: "Закрытие задачи", border: "border-lime-600/35 dark:border-lime-400/35" },
  commented: { label: "Комментарий", border: "border-teal-600/35 dark:border-teal-400/35" },
  status: { label: "Смена статуса", border: "border-amber-600/35 dark:border-amber-400/35" },
  priority: { label: "Смена приоритета", border: "border-rose-600/35 dark:border-rose-400/35" },
  field: { label: "Изменение других полей", border: "border-slate-500/35 dark:border-slate-400/35" },
  message: { label: "Сообщение агента", border: "border-violet-600/35 dark:border-violet-400/35" },
} satisfies Record<DashboardEvent["kind"], { label: string; border: string }>;
