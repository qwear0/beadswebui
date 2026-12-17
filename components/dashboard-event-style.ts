import type { DashboardEvent } from "@/lib/dashboard-types";

export const dashboardEventStyles = {
  created: { label: "Создание задачи", border: "border-blue-600 dark:border-blue-400" },
  closed: { label: "Закрытие задачи", border: "border-lime-600 dark:border-lime-400" },
  commented: { label: "Комментарий", border: "border-teal-600 dark:border-teal-400" },
  status: { label: "Смена статуса", border: "border-amber-600 dark:border-amber-400" },
  priority: { label: "Смена приоритета", border: "border-rose-600 dark:border-rose-400" },
  field: { label: "Изменение других полей", border: "border-slate-500 dark:border-slate-400" },
  message: { label: "Сообщение агента", border: "border-violet-600 dark:border-violet-400" },
} satisfies Record<DashboardEvent["kind"], { label: string; border: string }>;
