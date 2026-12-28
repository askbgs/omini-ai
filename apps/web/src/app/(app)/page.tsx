"use client";
import type { ConversationItem, DashboardResponse, Page } from "@omniai/shared";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, ArrowUp, Circle, CircleCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  Button,
  Card,
  ErrorNote,
  PageTitle,
  Skeleton,
  useErrorText,
} from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { useOrgQuery, useWorkspace } from "@/features/shell/workspace";
import { api } from "@/lib/api";
import { askLater } from "@/lib/ask";
import { useFormat } from "@/lib/format";
import { cn } from "@/lib/utils";

function Step({
  done,
  children,
  action,
}: {
  done: boolean;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
      {done ? (
        <CircleCheck className="size-5 shrink-0 text-good" />
      ) : (
        <Circle className="size-5 shrink-0 text-muted" />
      )}
      <span
        className={
          done ? "min-w-0 flex-1 text-muted" : "min-w-0 flex-1 basis-40"
        }
      >
        {children}
      </span>
      {!done && action}
    </li>
  );
}

function Setup({ data }: { data: DashboardResponse }) {
  const t = useTranslations("dashboard");
  const { me, org, can } = useWorkspace();
  const toast = useToast();
  const errorText = useErrorText();
  const resend = useMutation({
    mutationFn: () => api("/auth/resend-verification", { method: "POST" }),
    onSuccess: () => toast(t("resent", { email: me.user.email })),
    onError: (e) => toast(errorText(e), true),
  });
  const verified = me.user.emailVerified || !me.emailEnabled;
  const named = org.name !== me.user.name;
  const invited = data.members.count > 1 || data.openInvitations > 0;
  const done =
    verified &&
    (!can("org.update") || named) &&
    (!can("members.invite") || invited);
  if (done) return null;
  return (
    <Card title={t("setup")}>
      <ul className="-my-2.5 divide-y">
        <Step
          done={verified}
          action={
            <Button
              size="sm"
              variant="secondary"
              busy={resend.isPending}
              onClick={() => resend.mutate()}
            >
              {t("resend")}
            </Button>
          }
        >
          {t("stepVerify")}
        </Step>
        {can("org.update") && (
          <Step
            done={named}
            action={<GoTo href="/settings/workspace" label={t("stepName")} />}
          >
            {t("stepName")}
          </Step>
        )}
        {can("members.invite") && (
          <Step
            done={invited}
            action={<GoTo href="/settings/members" label={t("stepInvite")} />}
          >
            {t("stepInvite")}
          </Step>
        )}
      </ul>
    </Card>
  );
}

function Ask() {
  const t = useTranslations("dashboard");
  const router = useRouter();
  const [text, setText] = useState("");
  return (
    <form
      className="mb-4 flex items-center gap-2 rounded-3xl border bg-panel p-2.5 focus-within:border-accent"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) {
          askLater(text.trim());
          router.push("/chat");
        }
      }}
    >
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label={t("ask")}
        placeholder={t("ask")}
        className="min-h-11 min-w-0 flex-1 bg-transparent px-3 text-base outline-none placeholder:text-muted sm:text-lg"
      />
      <Button
        type="submit"
        size="icon"
        aria-label={t("askSend")}
        disabled={!text.trim()}
      >
        <ArrowUp className="size-5!" />
      </Button>
    </form>
  );
}

function RecentChats() {
  const t = useTranslations("chat");
  const format = useFormat();
  const { data } = useOrgQuery<Page<ConversationItem>>(
    "/chat/conversations?limit=5",
  );
  return (
    <Card
      title={t("recent")}
      action={
        <Button asChild size="sm" variant="secondary">
          <Link href="/chat">{t("new")}</Link>
        </Button>
      }
    >
      {!data && <Skeleton className="h-20" />}
      {data?.items.length === 0 && (
        <p className="text-sm text-muted">{t("noneYet")}</p>
      )}
      <ul className="-my-1 text-sm">
        {data?.items.map((c) => (
          <li key={c.id}>
            <Link
              href={`/chat/${c.id}` as never}
              className="-mx-3 flex min-h-10 items-center justify-between gap-4 rounded-lg px-3 hover:bg-raised"
            >
              <span className="truncate">{c.title}</span>
              <span className="shrink-0 text-xs text-muted">
                {format.ago(c.lastMessageAt)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const GoTo = ({ href, label }: { href: string; label: string }) => (
  <Button asChild size="sm" variant="secondary">
    <Link href={href as never} aria-label={label}>
      <ArrowRight />
    </Link>
  </Button>
);

export default function Dashboard() {
  const t = useTranslations();
  const format = useFormat();
  const { me, can } = useWorkspace();
  const { data, error, refetch } = useOrgQuery<DashboardResponse>("/dashboard");
  const title = (
    <PageTitle>{t("dashboard.greeting", { name: me.user.name })}</PageTitle>
  );
  if (error)
    return (
      <>
        {title}
        <ErrorNote error={error} onRetry={() => void refetch()} />
      </>
    );
  if (!data)
    return (
      <>
        {title}
        <Skeleton className="mb-4 h-16 rounded-3xl" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <Skeleton className="h-60 rounded-3xl lg:col-span-3" />
          <Skeleton className="h-60 rounded-3xl lg:col-span-2" />
        </div>
      </>
    );

  const { credits, plan, members, activity } = data;
  return (
    <>
      {title}
      {can("chat.use") && <Ask />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        {credits && (
          <Link
            href="/billing"
            className="group flex flex-col justify-between gap-8 rounded-3xl bg-fill p-6 text-on-fill hover:bg-fill-hover sm:p-7 lg:col-span-3"
          >
            <span className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1 font-semibold">
              {t("dashboard.credits")}
              <span className="text-sm underline underline-offset-4">
                {t("dashboard.seeUsage")}
              </span>
            </span>
            <span>
              <span className="block text-6xl font-extrabold tracking-tight tabular-nums sm:text-8xl">
                {format.number(Math.floor(credits.available * 10) / 10)}
              </span>
              <span className="mt-2 block text-sm font-medium">
                {credits.reserved
                  ? t("dashboard.reserved", {
                      amount: format.number(credits.reserved),
                    })
                  : t("dashboard.noneReserved")}
              </span>
            </span>
          </Link>
        )}
        <Card
          className={cn(
            "flex flex-col justify-center divide-y",
            credits ? "lg:col-span-2" : "lg:col-span-5",
          )}
        >
          <div className="pb-5">
            <p className="text-muted">{t("dashboard.plan")}</p>
            <p className="mt-0.5 text-3xl font-extrabold tracking-tight">
              {plan ? t(`plans.${plan.key}` as "plans.FREE") : "–"}
            </p>
          </div>
          <div className="pt-5">
            <p className="text-muted">{t("dashboard.members")}</p>
            <p className="mt-0.5 text-3xl font-extrabold tracking-tight">
              {t("dashboard.seats", {
                count: members.count,
                limit: members.limit,
              })}
            </p>
            {data.openInvitations > 0 && (
              <p className="mt-1 text-sm text-muted">
                {t("dashboard.invitations", { count: data.openInvitations })}
              </p>
            )}
          </div>
        </Card>
      </div>
      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {can("chat.use") && <RecentChats />}
        <div className="grid grid-cols-1 gap-4">
          <Setup data={data} />
          {activity && (
            <Card title={t("dashboard.activity")}>
              <ul className="space-y-3 text-sm">
                {activity.map((a) => (
                  <li
                    key={a.id}
                    className="flex items-baseline justify-between gap-4"
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {t(
                        `activity.${a.action}` as never,
                        { actor: a.actorName ?? "", ...a.metadata } as never,
                      )}
                    </span>
                    <time
                      dateTime={a.createdAt}
                      className="shrink-0 text-xs text-muted"
                    >
                      {format.ago(a.createdAt)}
                    </time>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
