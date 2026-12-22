import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { AuthPage } from "@/components/auth/auth-page";
import { InitialAdminDialog } from "@/components/auth/initial-admin-dialog";
import { ThemeToggle } from "@/components/theme-toggle";
import { PublicBrand, PublicSurface } from "@/features/home/public-surface";
import { stories } from "@/features/home/stories";
import { normalizeAuthRedirect } from "@/lib/auth/redirect";
import { getProjectArtStyleLabel } from "@/lib/projects/art-style";
import { getProjectCreationIntent } from "@/lib/projects/creation-intent";
import { getPublicAuthConfig } from "@/lib/server/auth-config";
import { getCurrentUser } from "@/lib/server/auth";
import { isInitialSetupRequired } from "@/lib/server/installation";
import home from "@/features/home/home.module.css";
import styles from "./login.module.css";

export const metadata: Metadata = {
  title: "登录 · Cyanyi Drama",
};

export default async function LoginRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const rawMode = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const rawOauthError = Array.isArray(params.oauth_error)
    ? params.oauth_error[0]
    : params.oauth_error;
  const nextPath = normalizeAuthRedirect(rawNext);
  const target = new URL(nextPath, "http://cyanyi.local");
  const creationIntent = target.pathname === "/projects"
    ? getProjectCreationIntent(target.searchParams)
    : null;
  const [user, authConfig, setupRequired] = await Promise.all([
    getCurrentUser(), getPublicAuthConfig(), isInitialSetupRequired(),
  ]);

  if (user && !user.anonymous) {
    redirect(nextPath);
  }

  const artStyle = creationIntent?.artStyle ?? "chinese-comic";
  const story = stories.find(item => item.style === artStyle) ?? stories[0];
  const recommended = artStyle === "cyberpunk-sci-fi" ? "blue" : artStyle === "chinese-ink" ? "light" : "dark";
  return (
    <PublicSurface recommended={recommended}>
      {setupRequired && <InitialAdminDialog />}
      <div className={styles.layout}>
        <header className={home.bar}>
          <PublicBrand />
          <div className={home.tools}>
            <Link href="/" className={styles.back}><ArrowLeft size={15} />返回首页</Link>
            <div className={home.rule} />
            <ThemeToggle label="切换主题" showLabel />
          </div>
        </header>
        <aside className={styles.scene} aria-label="画风预览">
          <Image fill priority unoptimized src={`/theater/${story.style}.webp`} alt=""
            style={{ objectPosition: `${story.focus}% 35%` }} />
          <div className={styles.credit}>
            <div className={styles.genre}>
              {story.genre}
              {!creationIntent?.artStyle && <span>{getProjectArtStyleLabel(story.style, "zh")}</span>}
            </div>
            <p className={styles.title}>{story.title}</p>
            <p className={styles.hook}>{story.hook}</p>
          </div>
        </aside>
        <div className={styles.panel}>
          <AuthPage
            authConfig={authConfig}
            creationIntent={creationIntent}
            hasAnonymousSession={Boolean(user?.anonymous)}
            initialMode={rawMode === "register" ? "register" : "login"}
            nextPath={nextPath}
            oauthError={rawOauthError}
          />
        </div>
      </div>
    </PublicSurface>
  );
}
