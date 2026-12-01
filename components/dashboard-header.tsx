import Link from "next/link";
import type { ReactNode } from "react";

const tabs = [
  { href: "/dashboard", label: "Active agents" },
  { href: "/dashboard/insights", label: "Insights" },
] as const;

export const dashboardFeedWidth = "lg:w-[420px] lg:shrink-0 xl:w-[460px]";

export function DashboardHeader({ active, children, activity }: {
  active: typeof tabs[number]["href"]; children: ReactNode; activity?: ReactNode;
}) {
  return <header className="flex shrink-0 flex-wrap items-stretch border-b border-border">
    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4">
      <nav aria-label="Dashboard" className="flex shrink-0 gap-4">
        {tabs.map(tab => <Link key={tab.href} href={tab.href} aria-current={active === tab.href ? "page" : undefined}
          className="border-b-2 border-transparent px-2 py-3 text-sm font-medium text-[var(--text-2)] hover:text-foreground aria-[current=page]:border-[var(--brand)] aria-[current=page]:text-foreground">
          {tab.label}
        </Link>)}
      </nav>
      {children}
    </div>
    {activity && <div className={`flex w-full items-center justify-between gap-2 px-4 py-1 lg:border-l lg:border-border ${dashboardFeedWidth}`}>{activity}</div>}
  </header>;
}
