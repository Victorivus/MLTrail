import { CheckCircle2Icon, ChevronDownIcon, UsersIcon } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { UserAvatar } from "@/components/layout/user-avatar";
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
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { UserOut as User, UserRole, UserUpdate } from "@/lib/api/schema";
import { formatDate, formatDateTime, formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { useUpdateUser, useUsers } from "../api";

interface PendingChange {
  user: User;
  update: UserUpdate;
}

const ROLES: readonly UserRole[] = ["user", "admin"];

function RoleSelect({
  user,
  disabled,
  describedBy,
  onChange,
}: {
  user: User;
  disabled: boolean;
  describedBy: string | undefined;
  onChange: (role: UserRole) => void;
}) {
  const { t } = useTranslation("admin");
  return (
    <div className="relative w-32">
      <select
        value={user.role}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-label={t("users.roleLabel", { username: user.username })}
        onChange={(event) => {
          const role = ROLES.find((item) => item === event.target.value);
          if (role) onChange(role);
        }}
        className="h-9 w-full cursor-pointer appearance-none rounded-md border border-input bg-card py-1 pr-8 pl-3 text-sm shadow-xs transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-4 focus-visible:ring-ring/25 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60"
      >
        {ROLES.map((role) => (
          <option key={role} value={role}>
            {t(`roles.${role}`)}
          </option>
        ))}
      </select>
      <ChevronDownIcon
        className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
    </div>
  );
}

function UserIdentity({ user, isSelf }: { user: User; isSelf: boolean }) {
  const { t } = useTranslation("admin");
  return (
    <div className="flex min-w-0 items-center gap-3">
      <UserAvatar name={user.username} className={cn("size-9", !user.is_active && "grayscale")} />
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <span className={cn("truncate", !user.is_active && "text-muted-foreground")}>
            {user.username}
          </span>
          {isSelf ? <Badge>{t("users.you")}</Badge> : null}
          {!user.is_active ? <Badge variant="muted">{t("users.inactive")}</Badge> : null}
        </p>
        <p className="truncate text-[0.8125rem] text-muted-foreground">{user.email}</p>
      </div>
    </div>
  );
}

function ConfirmDialog({
  pending,
  onCancel,
  onConfirm,
}: {
  pending: PendingChange | null;
  onCancel: () => void;
  onConfirm: (change: PendingChange) => void;
}) {
  const { t } = useTranslation("admin");
  // Keep the last change while the dialog animates closed.
  const [shown, setShown] = useState<PendingChange | null>(pending);
  if (pending && pending !== shown) setShown(pending);
  const change = pending ?? shown;
  if (!change) return null;
  const username = change.user.username;
  const { update } = change;

  let title: string;
  let body: string;
  let action: string;
  let destructive = false;
  if (update.role === "admin") {
    title = t("users.confirm.makeAdminTitle", { username });
    body = t("users.confirm.makeAdminBody", { username });
    action = t("users.confirm.makeAdmin");
  } else if (update.role === "user") {
    title = t("users.confirm.makeUserTitle", { username });
    body = t("users.confirm.makeUserBody", { username });
    action = t("users.confirm.makeUser");
  } else if (update.is_active === false) {
    title = t("users.confirm.deactivateTitle", { username });
    body = t("users.confirm.deactivateBody", { username });
    action = t("users.confirm.deactivate");
    destructive = true;
  } else {
    title = t("users.confirm.activateTitle", { username });
    body = t("users.confirm.activateBody", { username });
    action = t("users.confirm.activate");
  }

  return (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="outline">{t("users.confirm.cancel")}</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              variant={destructive ? "destructive" : "default"}
              onClick={() => onConfirm(change)}
            >
              {action}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function UsersCard({ currentUserId }: { currentUserId: number }) {
  const { t } = useTranslation("admin");
  const users = useUsers();
  const update = useUpdateUser();
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const selfHintId = useId();

  const request = (user: User, change: UserUpdate) => {
    setNotice(null);
    update.reset();
    setPending({ user, update: change });
  };
  const confirm = ({ user, update: change }: PendingChange) => {
    setPending(null);
    update.mutate(
      { userId: user.id, update: change },
      { onSuccess: () => setNotice(t("users.saved", { username: user.username })) },
    );
  };
  const busy = (user: User) => update.isPending && update.variables.userId === user.id;

  let body;
  if (users.isPending) {
    body = (
      <>
        <LoadingAnnouncement />
        <ListSkeleton rows={4} />
      </>
    );
  } else if (users.isError) {
    body = (
      <ErrorState
        error={users.error}
        compact
        onRetry={() => void users.refetch()}
        retrying={users.isFetching}
      />
    );
  } else if (users.data.length === 0) {
    body = (
      <EmptyState
        icon={UsersIcon}
        title={t("users.emptyTitle")}
        description={t("users.emptyBody")}
      />
    );
  } else {
    const rows = users.data.toSorted(
      (a, b) => Number(b.id === currentUserId) - Number(a.id === currentUserId),
    );
    const controls = (user: User) => {
      const isSelf = user.id === currentUserId;
      const describedBy = isSelf ? selfHintId : undefined;
      return {
        isSelf,
        role: (
          <RoleSelect
            user={user}
            disabled={isSelf || busy(user)}
            describedBy={describedBy}
            onChange={(role) => request(user, { role })}
          />
        ),
        active: (
          <Switch
            checked={user.is_active}
            disabled={isSelf || busy(user)}
            aria-describedby={describedBy}
            aria-label={t("users.activeLabel", { username: user.username })}
            onCheckedChange={(isActive) => request(user, { is_active: isActive })}
          />
        ),
      };
    };

    body = (
      <>
        {/* Phones: one card per user. */}
        <ul
          className="divide-y md:hidden"
          aria-label={t("users.count", { count: users.data.length })}
        >
          {rows.map((user) => {
            const { isSelf, role, active } = controls(user);
            return (
              <li key={user.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                <UserIdentity user={user} isSelf={isSelf} />
                <div className="flex items-center justify-between gap-3">
                  {role}
                  <span className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
                    {t("users.columns.active")}
                    {active}
                  </span>
                </div>
                <p className="num text-xs text-muted-foreground">
                  {user.last_login_at
                    ? t("users.lastLogin", { time: formatRelativeTime(user.last_login_at) })
                    : t("users.neverSignedIn")}
                </p>
              </li>
            );
          })}
        </ul>

        {/* Wider screens: a table. */}
        <div className="-mx-5 hidden overflow-x-auto sm:-mx-6 md:block">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("users.count", { count: users.data.length })}</caption>
            <thead>
              <tr className="border-y bg-subtle text-left text-xs whitespace-nowrap text-muted-foreground">
                <th scope="col" className="px-6 py-2.5 font-medium">
                  {t("users.columns.user")}
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  {t("users.columns.role")}
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  {t("users.columns.active")}
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  {t("users.columns.lastLogin")}
                </th>
                <th scope="col" className="px-6 py-2.5 text-right font-medium">
                  {t("users.columns.created")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((user) => {
                const { isSelf, role, active } = controls(user);
                return (
                  <tr key={user.id} className="align-middle">
                    <th scope="row" className="px-6 py-3 text-left font-normal">
                      <UserIdentity user={user} isSelf={isSelf} />
                    </th>
                    <td className="px-3 py-3">{role}</td>
                    <td className="px-3 py-3">{active}</td>
                    <td className="num px-3 py-3 whitespace-nowrap text-muted-foreground">
                      {user.last_login_at ? (
                        <time
                          dateTime={user.last_login_at}
                          title={formatDateTime(user.last_login_at)}
                        >
                          {formatRelativeTime(user.last_login_at)}
                        </time>
                      ) : (
                        t("users.never")
                      )}
                    </td>
                    <td className="num px-6 py-3 text-right whitespace-nowrap text-muted-foreground">
                      <time dateTime={user.created_at} title={formatDateTime(user.created_at)}>
                        {formatDate(user.created_at)}
                      </time>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p id={selfHintId} className="text-xs text-muted-foreground">
          {t("users.selfHint")}
        </p>
      </>
    );
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground">
          <UsersIcon className="size-[1.125rem]" aria-hidden />
        </span>
        <div className="space-y-1">
          <CardTitle>{t("users.title")}</CardTitle>
          <CardDescription>{t("users.description")}</CardDescription>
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
        {update.error ? <ErrorState error={update.error} compact className="py-2" /> : null}
        {body}
      </CardContent>
      <ConfirmDialog pending={pending} onCancel={() => setPending(null)} onConfirm={confirm} />
    </Card>
  );
}
