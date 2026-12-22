"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Clapperboard,
  CheckCircle2,
  Eye,
  EyeOff,
  GitBranch,
  LoaderCircle,
  LockKeyhole,
  Mail,
  ShieldCheck,
  UserRound,
  Waypoints,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { submitCredentials } from "@/lib/auth/credential-request";
import { getProjectArtStyleLabel } from "@/lib/projects/art-style";
import type { ProjectCreationIntent } from "@/lib/projects/creation-intent";
import type { PublicAuthConfig } from "@/lib/server/auth-config";

import styles from "./auth-page.module.css";

type AuthMode = "login" | "register";

type AuthResponse = {
  message?: string;
  user?: { id: string };
};

export function AuthPage({
  authConfig,
  creationIntent,
  hasAnonymousSession,
  initialMode,
  nextPath,
  oauthError,
}: {
  authConfig: PublicAuthConfig;
  creationIntent: ProjectCreationIntent | null;
  hasAnonymousSession: boolean;
  initialMode: AuthMode;
  nextPath: string;
  oauthError?: string;
}) {
  const router = useRouter();
  const canRegister = authConfig.emailAuthEnabled && authConfig.registrationEnabled;
  const hasProviders = authConfig.github.enabled || authConfig.linuxdo.enabled;
  const [mode, setMode] = useState<AuthMode>(
    canRegister ? initialMode : "login",
  );
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<{
    location: "oauth" | "code" | "submit";
    message: string;
  } | null>(() =>
    oauthError ? { location: "oauth", message: oauthErrorMessage(oauthError) } : null,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);

  // Until React owns submission, native GET would put named credentials in the URL.
  useEffect(() => { setReady(true); }, []);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = window.setInterval(
      () => setSecondsLeft((current) => Math.max(0, current - 1)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [secondsLeft]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || sendingCode) return;
    setError(null);
    setNotice(null);

    if (mode === "register" && password !== confirmPassword) {
      setError({ location: "submit", message: "两次输入的密码不一致" });
      return;
    }
    if (
      mode === "register" &&
      authConfig.emailVerificationEnabled &&
      !/^\d{6}$/.test(verificationCode)
    ) {
      setError({ location: "code", message: "请输入 6 位邮箱验证码" });
      event.currentTarget.querySelector<HTMLInputElement>("#verification-code")?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const response = await submitCredentials(`/api/auth/${mode}`, {
        email,
        password,
        ...(mode === "register" ? { displayName, verificationCode } : {}),
      });
      const result = (await response.json().catch(() => ({}))) as AuthResponse;

      if (!response.ok || !result.user) {
        setError({ location: "submit", message: result.message || "认证失败，请稍后重试" });
        setSubmitting(false);
        return;
      }

      router.replace(nextPath);
      router.refresh();
    } catch {
      setError({ location: "submit", message: "暂时无法连接，请检查网络后重试" });
      setSubmitting(false);
    }
  }

  async function sendCode() {
    setError(null);
    setNotice(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError({ location: "code", message: "请先填写正确的邮箱地址" });
      return;
    }

    setSendingCode(true);
    try {
      const response = await submitCredentials("/api/auth/email-code", { email });
      const result = (await response.json().catch(() => ({}))) as AuthResponse;
      if (!response.ok) {
        setError({ location: "code", message: result.message || "验证码发送失败" });
        return;
      }
      setSecondsLeft(60);
      setNotice("验证码已发送，请在 10 分钟内完成注册");
    } catch {
      setError({ location: "code", message: "验证码发送失败，请检查网络后重试" });
    } finally {
      setSendingCode(false);
    }
  }

  function changeMode(value: AuthMode) {
    if (mode === value) return;
    setMode(value);
    setError(null);
    setNotice(null);
    setPassword("");
    setConfirmPassword("");
    const url = new URL(window.location.href);
    if (value === "register") url.searchParams.set("mode", value);
    else url.searchParams.delete("mode");
    url.searchParams.delete("oauth_error");
    window.history.replaceState(null, "", url);
  }

  const registering = mode === "register";
  const action = registering ? "注册" : "登录";
  return (
    <section className={styles.access} data-mode={mode} aria-label={action}>
      {canRegister ? (
        <>
          <h1 className="sr-only">{action}</h1>
          <div className={styles.modes} role="group" aria-label="账号操作">
            {(["login", "register"] as const).map(value => (
              <Button
                key={value}
                aria-pressed={mode === value}
                disabled={submitting || sendingCode}
                onClick={() => changeMode(value)}
                type="button"
                variant="ghost"
              >
                {value === "login" ? "登录" : "注册"}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <h1 className={styles.heading}>登录</h1>
      )}

      {creationIntent?.artStyle && (
        <p className={styles.selection}>
          <Clapperboard size={16} aria-hidden />
          新项目画风
          <strong>{getProjectArtStyleLabel(creationIntent.artStyle, "zh")}</strong>
        </p>
      )}

      {hasAnonymousSession && registering && (
        <Alert role="note" className="mb-4">
          <ShieldCheck />
          <AlertDescription>注册后会保留当前浏览器里的项目和设置。</AlertDescription>
        </Alert>
      )}

      {error?.location === "oauth" && (
        <Alert variant="destructive">
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      )}

      {authConfig.emailAuthEnabled && (
        <form method="post" action={`/api/auth/${mode}`} className={styles.form} onSubmit={submit} aria-busy={submitting}>
          <noscript><p role="alert">请启用 JavaScript 后再登录或注册。</p></noscript>
          {registering && (
            <AuthField autoComplete="name" icon={<UserRound />} id="display-name" label="显示名称（可选）"
              onChange={setDisplayName} placeholder="你的称呼" required={false} value={displayName} />
          )}
          <AuthField autoComplete="email" icon={<Mail />} id="email" label="邮箱"
            onChange={value => {
              setEmail(value);
              setNotice(null);
              setVerificationCode("");
              setError(null);
            }} placeholder="输入邮箱地址" type="email" value={email} />

          {registering && authConfig.emailVerificationEnabled && (
            <div className="grid gap-1.5">
              <Label htmlFor="verification-code">邮箱验证码</Label>
              <div className="flex gap-2">
                <Input
                  autoComplete="one-time-code"
                  className="font-mono"
                  id="verification-code"
                  inputMode="numeric"
                  maxLength={6}
                  onChange={event => {
                    setVerificationCode(event.target.value.replace(/\D/g, ""));
                    setError(null);
                  }}
                  placeholder="6 位验证码"
                  required
                  value={verificationCode}
                />
                <Button
                  className="h-11 w-28 text-[13px]"
                  disabled={submitting || sendingCode || secondsLeft > 0}
                  onClick={() => void sendCode()}
                  type="button"
                  variant="outline"
                >
                  {sendingCode && <LoaderCircle className="animate-spin" />}
                  {sendingCode ? "发送中" : secondsLeft > 0 ? secondsLeft + "s 后重发" : "发送验证码"}
                </Button>
              </div>
              {error?.location === "code" && (
                <p role="alert" className="text-[13px] text-destructive">{error.message}</p>
              )}
              {notice && (
                <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CheckCircle2 size={14} />{notice}
                </p>
              )}
            </div>
          )}

          <AuthField key={mode} autoComplete={registering ? "new-password" : "current-password"}
            icon={<LockKeyhole />} id="password" label="密码" type="password"
            placeholder={registering ? "至少 8 位" : "输入密码"}
            onChange={value => { setPassword(value); setError(null); }} value={password} />

          {registering && (
            <AuthField autoComplete="new-password" icon={<LockKeyhole />} id="confirm-password"
              label="确认密码" type="password" onChange={value => { setConfirmPassword(value); setError(null); }}
              placeholder="再次输入密码" value={confirmPassword} />
          )}

          {error?.location === "submit" && (
            <p role="alert" className="-mb-2 text-[13px] text-destructive">{error.message}</p>
          )}
          <Button className={styles.submit} disabled={!ready || submitting || sendingCode} type="submit">
            {submitting ? (
              <><LoaderCircle className="animate-spin" />{action}中…</>
            ) : (
              <>
                {creationIntent ? action + "后填写项目信息" : registering ? "创建账号" : "登录"}
                <ArrowRight aria-hidden />
              </>
            )}
          </Button>
        </form>
      )}

      {hasProviders && (
        <>
          {authConfig.emailAuthEnabled && <p className={styles.separator}>其他登录方式</p>}
          <div className={styles.options}>
            {authConfig.github.enabled && (
              <a className={buttonVariants({ variant: "outline" })}
                href={`/api/auth/oauth/github/start?next=${encodeURIComponent(nextPath)}`}>
                <GitBranch />使用 GitHub 继续
              </a>
            )}
            {authConfig.linuxdo.enabled && (
              <a className={buttonVariants({ variant: "outline" })}
                href={`/api/auth/oauth/linuxdo/start?next=${encodeURIComponent(nextPath)}`}>
                <Waypoints />使用 LinuxDO 继续
              </a>
            )}
          </div>
        </>
      )}

      {!authConfig.emailAuthEnabled && !hasProviders && (
        <Alert>
          <AlertDescription>暂无可用的登录方式，请联系管理员。</AlertDescription>
        </Alert>
      )}
    </section>
  );
}

function oauthErrorMessage(code: string) {
  return (
    {
      service_unavailable: "该登录服务尚未配置或暂时不可用",
      state_invalid: "登录请求已过期，请重新发起",
      trust_level_low: "LinuxDO 信任等级未达到系统要求",
      registration_disabled: "系统当前不允许创建新账号",
      already_bound: "该账号已绑定其他身份",
      unknown_provider: "不支持的登录服务",
      oauth_failed: "第三方登录失败，请重试",
    } as Record<string, string>
  )[code] ?? "第三方登录失败，请重试";
}

function AuthField({
  autoComplete,
  icon,
  id,
  label,
  onChange,
  placeholder,
  required = true,
  type = "text",
  value,
}: {
  autoComplete: string;
  icon: React.ReactNode;
  id: string;
  label: string;
  onChange: (value: string) => void;
  placeholder: string;
  required?: boolean;
  type?: string;
  value: string;
}) {
  const [visible, setVisible] = useState(false);
  const isPassword = type === "password";
  const toggle = visible ? "隐藏" : "显示";
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className={styles.field}>
        {icon}
        <Input
          autoComplete={autoComplete}
          name={id}
          minLength={isPassword ? 8 : undefined}
          id={id}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          required={required}
          type={isPassword && visible ? "text" : type}
          value={value}
        />
        {isPassword && (
          <Button
            aria-label={toggle + label}
            title={toggle + label}
            onClick={() => setVisible(current => !current)}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            {visible ? <EyeOff /> : <Eye />}
          </Button>
        )}
      </div>
    </div>
  );
}
