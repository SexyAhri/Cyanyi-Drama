"use client";

import { formatAmount } from "@/lib/billing/display";
import { Decimal } from "@prisma/client/runtime/index-browser";
import { useEffect, useState } from "react";
import { CreditCard, LoaderCircle, RefreshCw, WalletCards } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import type { ShellUser } from "./chat-shell-types";

export const ACCOUNT_SETTINGS_FORM_ID = "agent-account-settings-form";
const MAX_TOPUP_AMOUNT = 100_000;

export type AccountSettingsPanelStatus = {
  loading: boolean;
  submitting: boolean;
};

type AccountLocale = "zh-CN" | "en";

type AccountSettingsPanelProps = {
  formId: string;
  locale?: AccountLocale;
  onStatusChange: (status: AccountSettingsPanelStatus) => void;
  user?: ShellUser | null;
};

type Balance = {
  balance: string;
  frozenAmount: string;
  available: string;
  totalSpent: string;
};

type TopupConfig = {
  enabled: boolean;
  methods: string[];
  minimumAmount: string;
  creditRate: string;
};

type PaymentOrder = {
  tradeNo: string;
  amount: string;
  creditAmount: string;
  paymentMethod: string;
  status: string;
  paidAt: string | null;
  createdAt: string;
};

const accountCopy = {
  "zh-CN": {
    title: "账户余额", current: "当前账户", refresh: "刷新账户余额", retry: "重新加载",
    available: "可用余额", frozen: "任务冻结", spent: "累计消费",
    loading: "正在加载余额…", failed: "余额加载失败", login: "请重新登录后查看账户信息",
    topup: "在线充值", loadingTopup: "正在加载充值信息…", failedTopup: "充值方式与订单加载失败",
    disabled: "在线充值暂不可用。", amount: "充值金额", method: "支付方式", pay: "去支付",
    preview: (minimum: string, credit: string) => `最低充值 ${minimum} 元，预计到账 ${credit} 额度`,
    history: "充值记录", recent: "最近 20 笔在线充值订单。", empty: "暂无充值记录",
    time: "时间", channel: "方式", paid: "金额", credits: "充值额度", status: "状态",
    paymentError: "无法创建充值订单，请重试",
  },
  en: {
    title: "Account balance", current: "Current account", refresh: "Refresh account balance", retry: "Retry",
    available: "Available", frozen: "Reserved for tasks", spent: "Total spent",
    loading: "Loading balance…", failed: "Could not load balance", login: "Sign in again to view your account.",
    topup: "Online top-up", loadingTopup: "Loading top-up details…", failedTopup: "Could not load payment methods or orders",
    disabled: "Online top-up is unavailable.", amount: "Amount (CNY)", method: "Payment method", pay: "Pay now",
    preview: (minimum: string, credit: string) => `Minimum ¥${minimum} · Estimated credits ${credit}`,
    history: "Top-up history", recent: "Last 20 online top-up orders.", empty: "No top-up orders yet",
    time: "Time", channel: "Method", paid: "Amount (CNY)", credits: "Credits", status: "Status",
    paymentError: "Could not create the top-up order. Try again.",
  },
};

const methodLabels: Record<AccountLocale, Record<string, string>> = {
  "zh-CN": { alipay: "支付宝", wxpay: "微信支付", qqpay: "QQ 钱包" },
  en: { alipay: "Alipay", wxpay: "WeChat Pay", qqpay: "QQ Wallet" },
};

const statusLabels: Record<AccountLocale, Record<string, string>> = {
  "zh-CN": { pending: "待支付", paid: "已到账", canceled: "已取消", expired: "已过期", failed: "失败" },
  en: { pending: "Pending", paid: "Credited", canceled: "Canceled", expired: "Expired", failed: "Failed" },
};

class SessionRequired extends Error {}

function isMoney(value: unknown) {
  return typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value));
}

async function loadBalance(signal: AbortSignal) {
  const { balance } = await fetch("/api/user/balance", { cache: "no-store", signal }).then(readJson);
  const data = balance as Balance;
  if (!data || ![data.available, data.frozenAmount, data.totalSpent].every(isMoney)) {
    throw new Error();
  }
  return data;
}

async function loadTopup(signal: AbortSignal) {
  const { config, orders } = await fetch("/api/billing/topup?limit=20", { cache: "no-store", signal }).then(readJson);
  const data = config as TopupConfig;
  if (!Array.isArray(data?.methods) || typeof data.enabled !== "boolean" || !Array.isArray(orders) ||
      (data.enabled && ![data.minimumAmount, data.creditRate].every(value => isMoney(value) && Number(value) > 0))) {
    throw new Error();
  }
  return { config: data, orders: orders as PaymentOrder[] };
}

function useAccountSection<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ revision: number; data?: T; loginRequired?: boolean }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    load(signal).then(
      data => { if (!signal.aborted) setResult({ revision, data }); },
      error => { if (!signal.aborted) setResult({ revision, loginRequired: error instanceof SessionRequired }); },
    );
    return () => controller.abort();
  }, [load, revision]);
  const loading = result?.revision !== revision;
  return {
    data: loading ? undefined : result?.data,
    loginRequired: !loading && result?.loginRequired,
    loading,
    reload: () => setRevision(value => value + 1),
  };
}

function LoadFailure({ locale, message, onRetry }: { locale: AccountLocale; message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive" role="alert">
      {message}
      <Button type="button" size="sm" variant="outline" onClick={onRetry}>{accountCopy[locale].retry}</Button>
    </div>
  );
}

export function AccountSettingsPanel(props: AccountSettingsPanelProps) {
  return <AccountForm key={props.user?.id} {...props} />;
}

function AccountForm({
  formId,
  locale = "zh-CN",
  onStatusChange,
  user,
}: AccountSettingsPanelProps) {
  const text = accountCopy[locale];
  const methods = methodLabels[locale];
  const balance = useAccountSection(loadBalance);
  const topup = useAccountSection(loadTopup);
  const config = topup.data?.config;
  const orders = topup.data?.orders;
  const [amountDraft, setAmount] = useState<string>();
  const [method, setPaymentMethod] = useState("");
  const minimum = config?.enabled ? formatAmount(config.minimumAmount) : "";
  const amount = amountDraft ?? minimum;
  const paymentMethod = config?.methods.includes(method) ? method : config?.methods[0] ?? "";
  const loading = balance.loading || topup.loading;
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    onStatusChange({ loading, submitting });
  }, [loading, onStatusChange, submitting]);

  const orderAmount = config?.enabled && amount && Number(amount) >= Number(minimum) && Number(amount) <= MAX_TOPUP_AMOUNT
    ? new Decimal(amount)
    : null;
  const expectedCredit = config?.enabled && orderAmount && orderAmount.decimalPlaces() <= 2
    ? formatAmount(orderAmount.mul(config.creditRate).toDecimalPlaces(6).toFixed())
    : "—";

  if (balance.loginRequired && topup.loginRequired) {
    return <LoadFailure locale={locale} message={text.login} onRetry={() => { balance.reload(); topup.reload(); }} />;
  }

  async function createOrder() {
    if (!orderAmount || orderAmount.decimalPlaces() > 2 || !paymentMethod || submitting) return;
    setSubmitting(true);
    try {
      const payload = await readJson(
        await fetch("/api/billing/topup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ amount: orderAmount.toFixed(2), paymentMethod }),
        }),
      );
      const paymentUrl =
        typeof payload.paymentUrl === "string" ? payload.paymentUrl : "";
      if (!paymentUrl) throw new Error("PAYMENT_URL_MISSING");
      window.location.assign(paymentUrl);
    } catch (error) {
      toast.error(readableError(error, locale));
      setSubmitting(false);
    }
  }

  return (
    <form
      className="grid min-w-0 grid-cols-1 gap-6"
      id={formId}
      onSubmit={(event) => {
        event.preventDefault();
        void createOrder();
      }}
    >
      <section className="grid min-w-0 grid-cols-1 gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold">{text.title}</h3>
            <p className="mt-1 break-all text-xs text-muted-foreground">
              {user?.email || user?.name || text.current}
            </p>
          </div>
          <Button
            aria-label={text.refresh}
            disabled={loading || submitting}
            onClick={() => { balance.reload(); topup.reload(); }}
            size="icon-sm"
            type="button"
            variant="outline"
          >
            <RefreshCw className={loading ? "animate-spin" : undefined} />
          </Button>
        </div>

        {balance.data ? (
          <div className="grid overflow-hidden rounded-md border sm:grid-cols-3 sm:divide-x">
            <BalanceItem label={text.available} value={balance.data.available} />
            <BalanceItem label={text.frozen} value={balance.data.frozenAmount} />
            <BalanceItem label={text.spent} value={balance.data.totalSpent} />
          </div>
        ) : balance.loading ? (
          <p role="status" className="text-sm text-muted-foreground">{text.loading}</p>
        ) : <LoadFailure locale={locale} message={balance.loginRequired ? text.login : text.failed} onRetry={balance.reload} />}
      </section>

      <section className="grid min-w-0 grid-cols-1 gap-4 border-t pt-6">
        <h3 className="text-base font-semibold">{text.topup}</h3>

        {topup.loading ? (
          <p role="status" className="text-sm text-muted-foreground">{text.loadingTopup}</p>
        ) : !config ? (
          <LoadFailure locale={locale} message={topup.loginRequired ? text.login : text.failedTopup} onRetry={topup.reload} />
        ) : config.enabled ? (
          <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <div className="grid gap-1.5">
              <Label className="text-xs" htmlFor="topup-amount">
                {text.amount}
              </Label>
              <Input
                id="topup-amount"
                min={minimum}
                max={MAX_TOPUP_AMOUNT}
                required
                disabled={submitting}
                onChange={(event) => setAmount(event.target.value)}
                step="0.01"
                type="number"
                value={amount}
              />
            </div>
            <div className="grid gap-1.5">
              <Label className="text-xs">{text.method}</Label>
              <Select
                disabled={submitting}
                onValueChange={(value) => value && setPaymentMethod(value)}
                value={paymentMethod}
              >
                <SelectTrigger className="w-full" aria-label={text.method}>
                  <SelectValue>{methods[paymentMethod] || paymentMethod}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {config.methods.map((method) => (
                    <SelectItem key={method} value={method}>
                      {methods[method] || method}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              disabled={submitting || !paymentMethod || !amount}
              type="submit"
            >
              {submitting ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <CreditCard />
              )}
              {text.pay}
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-md border border-dashed px-4 py-3 text-sm text-muted-foreground">
            <WalletCards className="size-4 shrink-0" />
            {text.disabled}
          </div>
        )}

        {config?.enabled ? (
          <p className="text-xs text-muted-foreground">
            {text.preview(minimum, expectedCredit)}
          </p>
        ) : null}
      </section>

      {orders && <section className="grid min-w-0 grid-cols-1 gap-4 border-t pt-6">
        <div>
          <h3 className="text-base font-semibold">{text.history}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {text.recent}
          </p>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{text.time}</TableHead>
              <TableHead>{text.channel}</TableHead>
              <TableHead>{text.paid}</TableHead>
              <TableHead>{text.credits}</TableHead>
              <TableHead>{text.status}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.length ? (
              orders.map((order) => (
                <TableRow key={order.tradeNo}>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {formatDate(order.createdAt, locale)}
                  </TableCell>
                  <TableCell>
                    {methods[order.paymentMethod] || order.paymentMethod}
                  </TableCell>
                  <TableCell>{formatAmount(order.amount)}</TableCell>
                  <TableCell>{formatAmount(order.creditAmount)}</TableCell>
                  <TableCell>
                    <Badge
                      variant={order.status === "paid" ? "default" : "outline"}
                    >
                      {statusLabels[locale][order.status] || order.status}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  className="py-8 text-center text-muted-foreground"
                  colSpan={5}
                >
                  {text.empty}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </section>}
    </form>
  );
}

function BalanceItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 p-4">
      <span className="text-xs text-muted-foreground">{label}</span>
      <strong className="break-all text-lg font-semibold tabular-nums">
        {formatAmount(value)}
      </strong>
    </div>
  );
}

function formatDate(value: string, locale: AccountLocale) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "-"
    : new Intl.DateTimeFormat(locale, {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
}

async function readJson(response: Response) {
  if (response.status === 401) throw new SessionRequired();
  const payload = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  >;
  if (!response.ok || !payload) {
    throw new Error(
      typeof payload?.message === "string" ? payload.message : "REQUEST_FAILED",
    );
  }
  return payload;
}

function readableError(error: unknown, locale: AccountLocale) {
  if (error instanceof SessionRequired) return accountCopy[locale].login;
  const en = locale === "en";
  const messages: Record<string, string> = {
    TOPUP_AMOUNT_INVALID: en ? "Enter an amount in whole cents." : "充值金额须精确到分",
    TOPUP_AMOUNT_OUT_OF_RANGE: en ? "Amount is outside the allowed range." : "充值金额不在允许范围内",
    TOPUP_METHOD_INVALID: en ? "Choose an available payment method." : "请选择可用的支付方式",
    EPAY_CONFIGURATION_REQUIRED: en ? "Online top-up is not configured." : "在线充值服务尚未配置完成",
    EPAY_NOT_CONFIGURED: accountCopy[locale].disabled,
    PAYMENT_URL_MISSING: en ? "No payment link was returned." : "支付地址生成失败",
  };
  return messages[error instanceof Error ? error.message : ""] ?? accountCopy[locale].paymentError;
}
