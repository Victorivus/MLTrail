import { CheckCircle2Icon, MailCheckIcon, MailIcon, MailXIcon, TicketIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { ListSkeleton, LoadingAnnouncement } from "@/components/states/skeletons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { InviteSummary } from "@/lib/api/schema";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { useInvites, useRevokeInvite } from "../api";

type InviteState = "pending" | "used" | "expired";

function stateOf(invite: InviteSummary, now: number): InviteState {
  if (invite.used_at !== null) return "used";
  return Date.parse(invite.expires_at) <= now ? "expired" : "pending";
}

const LOOK = {
  pending: {
    icon: MailIcon,
    tone: "bg-primary-soft text-primary-soft-foreground",
    badge: "default",
  },
  used: { icon: MailCheckIcon, tone: "bg-muted text-muted-foreground", badge: "muted" },
  expired: { icon: MailXIcon, tone: "bg-muted text-muted-foreground", badge: "outline" },
} as const;

function InviteRow({
  invite,
  now,
  revoking,
  onRevoke,
}: {
  invite: InviteSummary;
  now: number;
  revoking: boolean;
  onRevoke: (invite: InviteSummary) => void;
}) {
  const { t } = useTranslation("admin");
  const state = stateOf(invite, now);
  const { icon: Icon, tone, badge } = LOOK[state];
  const when =
    state === "used"
      ? t("invites.used", { time: formatRelativeTime(invite.used_at) })
      : state === "expired"
        ? t("invites.expired", { time: formatRelativeTime(invite.expires_at) })
        : t("invites.expires", { time: formatRelativeTime(invite.expires_at) });

  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1 py-3.5 first:pt-0 last:pb-0 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", tone)}>
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <span className={cn("truncate", state !== "pending" && "text-muted-foreground")}>
            {invite.email}
          </span>
          <Badge variant={badge}>{t(`invites.status.${state}`)}</Badge>
        </p>
        <p className="num mt-0.5 text-[0.8125rem] text-muted-foreground">
          <time dateTime={invite.created_at} title={formatDateTime(invite.created_at)}>
            {t("invites.created", { time: formatRelativeTime(invite.created_at) })}
          </time>
          <span aria-hidden> · </span>
          {when}
        </p>
      </div>
      {state === "used" ? null : (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="col-start-2 -ml-3 justify-self-start text-muted-foreground hover:text-destructive sm:col-start-auto sm:ml-0"
              disabled={revoking}
              aria-label={t("invites.revokeLabel", { email: invite.email })}
            >
              {t("invites.revoke")}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("invites.revokeTitle", { email: invite.email })}
              </AlertDialogTitle>
              <AlertDialogDescription>{t("invites.revokeBody")}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel asChild>
                <Button variant="outline">{t("invites.revokeCancel")}</Button>
              </AlertDialogCancel>
              <AlertDialogAction asChild>
                <Button variant="destructive" onClick={() => onRevoke(invite)}>
                  {t("invites.revokeConfirm")}
                </Button>
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </li>
  );
}

/** Invites already created (pending, used, expired), with revoke for unused ones. */
export function InvitesCard() {
  const { t } = useTranslation("admin");
  const invites = useInvites();
  const revoke = useRevokeInvite();
  const [notice, setNotice] = useState<string | null>(null);
  // Expiry is judged when the list loads; it refetches on focus and after changes.
  const now = invites.dataUpdatedAt;

  let body;
  if (invites.isPending) {
    body = (
      <>
        <LoadingAnnouncement />
        <ListSkeleton rows={2} />
      </>
    );
  } else if (invites.isError) {
    body = (
      <ErrorState
        error={invites.error}
        compact
        onRetry={() => void invites.refetch()}
        retrying={invites.isFetching}
      />
    );
  } else if (invites.data.length === 0) {
    body = (
      <EmptyState
        icon={TicketIcon}
        tone="muted"
        title={t("invites.emptyTitle")}
        description={t("invites.emptyBody")}
        className="py-8"
      />
    );
  } else {
    body = (
      <ul aria-label={t("invites.listLabel")} className="divide-y">
        {invites.data.map((invite) => (
          <InviteRow
            key={invite.id}
            invite={invite}
            now={now}
            revoking={revoke.isPending && revoke.variables === invite.id}
            onRevoke={(target) => {
              setNotice(null);
              revoke.mutate(target.id, {
                onSuccess: () => setNotice(t("invites.revoked", { email: target.email })),
              });
            }}
          />
        ))}
      </ul>
    );
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <TicketIcon className="size-[1.125rem]" aria-hidden />
        </span>
        <div className="space-y-1">
          <CardTitle>{t("invites.title")}</CardTitle>
          <CardDescription>{t("invites.description")}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div aria-live="polite">
          {notice ? (
            <Alert variant="success">
              <CheckCircle2Icon aria-hidden />
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          ) : null}
        </div>
        {revoke.error ? <ErrorState error={revoke.error} compact className="py-2" /> : null}
        {body}
      </CardContent>
    </Card>
  );
}
