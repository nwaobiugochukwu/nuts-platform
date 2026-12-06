"use client";

import { adminAuthService } from "@/api";
import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

import {
  BarChart3,
  Layers,
  Megaphone,
  Package,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sliders,
  Tag,
  UserCheck,
  Users,
  Warehouse,
} from "lucide-react";
import type { ReactNode } from "react";
import { AdminHeader } from "./AdminHeader";
import { PanelShell, type PanelNavigationGroup } from "./PanelShell";

const NAV_GROUPS: PanelNavigationGroup[] = [
  {
    group: "Overview",
    items: [
      { href: "/admin/analytic", label: "Analytics & KPI", icon: BarChart3 },
      { href: "/admin/setting", label: "System & Cache", icon: Settings },
    ],
  },
  {
    group: "Governance",
    items: [
      { href: "/admin/staff", label: "Staff Governance", icon: ShieldCheck },
      { href: "/admin/platform", label: "Platform Controls", icon: Sliders },
      { href: "/admin/announcements", label: "Announcements", icon: Megaphone },
    ],
  },
  {
    group: "Commerce",
    items: [
      { href: "/admin/product", label: "Products", icon: Package },
      { href: "/admin/category", label: "Categories", icon: Layers },
      { href: "/admin/order", label: "Orders", icon: ShoppingCart },
      { href: "/admin/hub", label: "Hub", icon: Warehouse },
      { href: "/admin/discount", label: "Discounts", icon: Tag },
    ],
  },
  {
    group: "Membership",
    items: [
      { href: "/admin/vendor", label: "Vendors & Stores", icon: UserCheck },
      { href: "/admin/user", label: "User Directory", icon: Users },
    ],
  },
];

/** What a hub-only account sees: the hub console and nothing else. */
const HUB_ONLY_GROUPS: PanelNavigationGroup[] = [
  { group: "Hub", items: [{ href: "/admin/hub", label: "Hub", icon: Warehouse }] },
];

export function AdminLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  // The server refuses a hub-only account everywhere but the hub; this only keeps the screens in step.
  const { data: me } = useQuery({
    queryKey: ["admin", "me"],
    staleTime: 5 * 60_000,
    queryFn: async () => (await adminAuthService.me()).data,
  });
  const hubOnly = me?.scope === "HUB";

  useEffect(() => {
    if (hubOnly && !pathname.startsWith("/admin/hub")) router.replace("/admin/hub");
  }, [hubOnly, pathname, router]);

  return (
    <PanelShell
      kind="Admin"
      subtitle={hubOnly ? "Hub console" : "Enterprise Command"}
      homeHref={hubOnly ? "/admin/hub" : "/admin/analytic"}
      navigationLabel="Admin sections"
      groups={hubOnly ? HUB_ONLY_GROUPS : NAV_GROUPS}
      header={(openNavigation, isNavigationOpen) => (
        <AdminHeader onMobileMenuClick={openNavigation} mobileMenuOpen={isNavigationOpen} />
      )}
    >
      {children}
    </PanelShell>
  );
}
