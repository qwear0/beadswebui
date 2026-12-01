import type { ReactNode } from "react";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <div className="h-full min-h-0 bg-background text-foreground">{children}</div>;
}
