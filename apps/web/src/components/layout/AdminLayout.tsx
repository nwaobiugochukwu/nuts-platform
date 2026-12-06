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
      { href: "/admin/nuts-house", label: "NUTS House", icon: Warehouse },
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

/** What a NUTS-House-only account sees: NUTS House console and nothing else. */
const NUTS_HOUSE_ONLY_GROUPS: PanelNavigationGroup[] = [
  { group: "NUTS House", items: [{ href: "/admin/nuts-house", label: "NUTS House", icon: Warehouse }] },
];

export function AdminLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  // The server refuses a NUTS-House-only account everywhere but NUTS House; this only keeps the screens in step.
  const { data: me } = useQuery({
    queryKey: ["admin", "me"],
    staleTime: 5 * 60_000,
    queryFn: async () => (await adminAuthService.me()).data,
  });
  const nutsHouseOnly = me?.scope === "NUTS_HOUSE";

  useEffect(() => {
    if (nutsHouseOnly && !pathname.startsWith("/admin/nuts-house")) router.replace("/admin/nuts-house");
  }, [nutsHouseOnly, pathname, router]);

  return (
    <PanelShell
      kind="Admin"
      subtitle={nutsHouseOnly ? "NUTS House console" : "Enterprise Command"}
      homeHref={nutsHouseOnly ? "/admin/nuts-house" : "/admin/analytic"}
      navigationLabel="Admin sections"
      groups={nutsHouseOnly ? NUTS_HOUSE_ONLY_GROUPS : NAV_GROUPS}
      header={(openNavigation, isNavigationOpen) => (
        <AdminHeader onMobileMenuClick={openNavigation} mobileMenuOpen={isNavigationOpen} />
      )}
    >
      {children}
    </PanelShell>
  );
}
