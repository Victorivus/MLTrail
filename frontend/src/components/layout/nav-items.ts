import {
  ActivityIcon,
  HouseIcon,
  MountainIcon,
  RouteIcon,
  ShieldIcon,
  TrophyIcon,
  type LucideIcon,
} from "lucide-react";

import type { UserRole as Role } from "@/lib/api/schema";

export interface NavItem {
  to: "/" | "/races" | "/me/results" | "/me/model" | "/courses" | "/admin";
  labelKey: "home" | "races" | "myResults" | "model" | "courses" | "admin";
  icon: LucideIcon;
  exact?: boolean;
  role?: Role;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: "/", labelKey: "home", icon: HouseIcon, exact: true },
  { to: "/races", labelKey: "races", icon: MountainIcon },
  { to: "/me/results", labelKey: "myResults", icon: TrophyIcon },
  { to: "/me/model", labelKey: "model", icon: ActivityIcon },
  { to: "/courses", labelKey: "courses", icon: RouteIcon },
  { to: "/admin", labelKey: "admin", icon: ShieldIcon, role: "admin" },
];

export function navItemsFor(role: Role | undefined): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.role || item.role === role);
}
