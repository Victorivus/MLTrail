import { CheckCircle2Icon, LogOutIcon, MonitorIcon, SmartphoneIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorState } from "@/components/states/error-state";
import { ListSkeleton, LoadingAnnouncement } from "@/components/states/skeletons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useRevokeOtherSessions, useRevokeSession, useSessions } from "@/features/auth/api";
import { describeUserAgent } from "@/features/auth/user-agent";
import type { SessionOut as Session } from "@/lib/api/schema";
import { formatDateTime, formatRelativeTime } from "@/lib/format";

function useDeviceLabel() {
  const { t } = useTranslation("settings");
  return (session: Session) => {
    const { browser, os } = describeUserAgent(session.user_agent);
    if (browser && os) return t("sessions.device", { browser, os });
    return browser ?? os ?? t("sessions.unknownDevice");
  };
}

function SessionRow({
  session,
  onRevoke,
  revoking,
}: {
  session: Session;
  onRevoke: (id: string) => void;
  revoking: boolean;
}) {
  const { t } = useTranslation("settings");
  const deviceLabel = useDeviceLabel();
  const label = deviceLabel(session);
  const lastActive = formatRelativeTime(session.last_seen_at);
  const Icon = describeUserAgent(session.user_agent).mobile ? SmartphoneIcon : MonitorIcon;

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 first:pt-0 last:pb-0">
      <span
        className={
          session.current
            ? "flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground"
            : "flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"
        }
      >
        <Icon className="size-5" aria-hidden strokeWidth={1.75} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <span className="truncate">{label}</span>
          {session.current ? <Badge>{t("sessions.thisDevice")}</Badge> : null}
        </p>
        <p className="num mt-1 text-[0.8125rem] text-muted-foreground">
          <span>{t("sessions.lastActive", { time: lastActive })}</span>
          {session.ip ? (
            <>
              <span aria-hidden> · </span>
              <span className="font-mono text-xs">{session.ip}</span>
            </>
          ) : null}
          <span aria-hidden> · </span>
          <span>{t("sessions.signedIn", { date: formatDateTime(session.created_at) })}</span>
        </p>
      </div>
      {session.current ? null : (
        <Button
          variant="outline"
          size="sm"
          onClick={() => onRevoke(session.id)}
          disabled={revoking}
          aria-label={t("sessions.logoutLabel", { device: label, time: lastActive })}
        >
          <LogOutIcon aria-hidden />
          {revoking ? t("sessions.loggingOut") : t("sessions.logout")}
        </Button>
      )}
    </li>
  );
}

export function SessionsCard() {
  const { t } = useTranslation("settings");
  const sessions = useSessions();
  const revoke = useRevokeSession();
  const revokeOthers = useRevokeOtherSessions();
  const [notice, setNotice] = useState<string | null>(null);
  const others = sessions.data?.filter((session) => !session.current).length ?? 0;
  const mutationError = revoke.error ?? revokeOthers.error;

  return (
    <Card>
      <CardHeader className="sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="space-y-1.5">
          <CardTitle>{t("sessions.title")}</CardTitle>
          <CardDescription>{t("sessions.description")}</CardDescription>
        </div>
        {sessions.data && others > 0 ? (
          <Button
            variant="destructive-outline"
            size="sm"
            className="shrink-0 self-start"
            disabled={revokeOthers.isPending}
            onClick={() =>
              revokeOthers.mutate(undefined, {
                onSuccess: () => setNotice(t("sessions.othersRevoked")),
              })
            }
          >
            <LogOutIcon aria-hidden />
            {revokeOthers.isPending ? t("sessions.loggingOut") : t("sessions.logoutOthers")}
          </Button>
        ) : null}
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
        {mutationError ? <ErrorState error={mutationError} compact /> : null}

        {sessions.isPending ? (
          <>
            <LoadingAnnouncement />
            <ListSkeleton rows={2} />
          </>
        ) : sessions.isError ? (
          <ErrorState
            error={sessions.error}
            compact
            onRetry={() => void sessions.refetch()}
            retrying={sessions.isFetching}
          />
        ) : (
          <>
            <ul
              className="divide-y"
              aria-label={t("sessions.count", { count: sessions.data.length })}
            >
              {sessions.data.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  revoking={revoke.isPending && revoke.variables === session.id}
                  onRevoke={(id) =>
                    revoke.mutate(id, { onSuccess: () => setNotice(t("sessions.revoked")) })
                  }
                />
              ))}
            </ul>
            {others === 0 ? (
              <p className="border-t pt-4 text-sm text-muted-foreground">
                {t("sessions.onlyThisDevice")}
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
