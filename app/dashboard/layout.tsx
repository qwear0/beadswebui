"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import type { ReactNode } from "react";

const tabs = [
  { href: "/dashboard", segment: null, label: "Active agents" },
  { href: "/dashboard/insights", segment: "insights", label: "Insights" },
];

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const segment = useSelectedLayoutSegment();
  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <nav aria-label="Dashboard" className="flex shrink-0 gap-4 border-b border-border px-4">
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={segment === tab.segment ? "page" : undefined}
            className="border-b-2 border-transparent px-2 py-3 text-sm font-medium text-[var(--text-2)] hover:text-foreground aria-[current=page]:border-[var(--brand)] aria-[current=page]:text-foreground"
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}
