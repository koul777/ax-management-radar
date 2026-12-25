"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { DashboardMenu } from "./dashboard-shell";

/** The shell supplies the screen switch. Without it a link is an ordinary address. */
export const OpenMenu = createContext<((menu: DashboardMenu, year?: string) => void) | null>(null);

/**
 * A link to another screen of this dashboard. An ordinary click switches the screen inside the page, so text the
 * user has typed is kept; a new tab or a copied address still works. next/link is not used: with
 * vinext 1.0.0-beta.2 its click handler throws and the link does nothing.
 */
export function ViewLink({ view, year, className, children }: { view: DashboardMenu; year?: string; className?: string; children: ReactNode }) {
  const open = useContext(OpenMenu);
  return <a className={className} href={`/?view=${view}${year ? `&year=${year}` : ""}`} onClick={(event) => {
    if (!open || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open(view, year);
  }}>{children}</a>;
}
