import { Link } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArrowRightIcon,
  MapIcon,
  MountainIcon,
  RouteIcon,
  TrophyIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { TopoPattern } from "@/components/brand/topo-pattern";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/states/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { useCurrentUser } from "@/features/auth/api";
import { useDocumentTitle } from "@/lib/use-document-title";

function greetingKey(hour: number) {
  if (hour < 12) return "greeting.morning" as const;
  if (hour < 18) return "greeting.afternoon" as const;
  return "greeting.evening" as const;
}

function Step({ index, icon: Icon, label }: { index: number; icon: LucideIcon; label: string }) {
  return (
    <li className="flex items-center gap-3">
      <span className="num relative flex size-9 shrink-0 items-center justify-center rounded-full bg-card text-sm font-semibold text-primary ring-1 ring-border">
        <Icon className="size-4" aria-hidden />
        <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-terracotta text-[0.625rem] text-terracotta-foreground">
          {index}
        </span>
      </span>
      <span className="text-sm font-medium">{label}</span>
    </li>
  );
}

function ModelCard() {
  const { t } = useTranslation("home");
  return (
    <Card className="relative isolate overflow-hidden md:col-span-2">
      <TopoPattern className="absolute -top-24 -right-32 -z-10 h-[28rem] w-[36rem] text-topo opacity-[0.08]" />
      <CardHeader className="flex-row items-center justify-between gap-3">
        <CardTitle>{t("model.title")}</CardTitle>
        <Badge variant="muted">{t("model.status")}</Badge>
      </CardHeader>
      <div className="grid gap-8 px-5 pt-4 pb-6 sm:px-6 md:grid-cols-[1fr_auto] md:items-end">
        <div className="max-w-lg">
          <h3 className="text-xl font-semibold tracking-tight text-balance sm:text-2xl">
            {t("model.emptyTitle")}
          </h3>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground sm:text-[0.9375rem]">
            {t("model.emptyBody")}
          </p>
          <Button asChild variant="accent" className="mt-6">
            <Link to="/me/results">
              {t("model.cta")}
              <ArrowRightIcon aria-hidden />
            </Link>
          </Button>
        </div>
        <div>
          <h4 className="mb-3 text-xs font-semibold tracking-[0.12em] text-muted-foreground uppercase">
            {t("model.steps.label")}
          </h4>
          <ol className="grid gap-3">
            <Step index={1} icon={TrophyIcon} label={t("model.steps.claim")} />
            <Step index={2} icon={ActivityIcon} label={t("model.steps.train")} />
            <Step index={3} icon={RouteIcon} label={t("model.steps.predict")} />
          </ol>
        </div>
      </div>
    </Card>
  );
}

interface PlaceholderCardProps {
  title: string;
  icon: LucideIcon;
  emptyTitle: string;
  emptyBody: string;
  cta: string;
  to: "/courses" | "/races";
}

function PlaceholderCard({ title, icon, emptyTitle, emptyBody, cta, to }: PlaceholderCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <EmptyState
        icon={icon}
        title={emptyTitle}
        description={emptyBody}
        className="flex-1 py-8"
        action={
          <Button asChild variant="outline" size="sm">
            <Link to={to}>
              {cta}
              <ArrowRightIcon aria-hidden />
            </Link>
          </Button>
        }
      />
    </Card>
  );
}

export function HomePage() {
  const { t } = useTranslation(["home", "common"]);
  const me = useCurrentUser();
  // Read the clock once per mount; the greeting doesn't need to tick.
  const [hour] = useState(() => new Date().getHours());
  useDocumentTitle(t("common:nav.home"));

  return (
    <div className="space-y-8">
      <PageHeader
        title={t(`home:${greetingKey(hour)}`, { name: me?.username ?? "" })}
        description={t("home:subtitle")}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <ModelCard />
        <PlaceholderCard
          title={t("home:courses.title")}
          icon={MapIcon}
          emptyTitle={t("home:courses.emptyTitle")}
          emptyBody={t("home:courses.emptyBody")}
          cta={t("home:courses.cta")}
          to="/courses"
        />
        <PlaceholderCard
          title={t("home:races.title")}
          icon={MountainIcon}
          emptyTitle={t("home:races.emptyTitle")}
          emptyBody={t("home:races.emptyBody")}
          cta={t("home:races.cta")}
          to="/races"
        />
      </div>
    </div>
  );
}
