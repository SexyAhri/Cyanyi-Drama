import type { Metadata } from "next";
import Link from "next/link";
import { FolderOpen, Plus } from "lucide-react";

import { InitialAdminDialog } from "@/components/auth/initial-admin-dialog";
import { ThemeToggle } from "@/components/theme-toggle";
import { buttonVariants } from "@/components/ui/button";
import { PublicBrand, PublicSurface } from "@/features/home/public-surface";
import { RecentProjects } from "@/features/home/recent-projects";
import { Theater } from "@/features/home/theater";
import { createProjectHref } from "@/lib/projects/creation-intent";
import { getCurrentUser } from "@/lib/server/auth";
import { getPublicAuthConfig } from "@/lib/server/auth-config";
import { isInitialSetupRequired } from "@/lib/server/installation";
import { cn } from "@/lib/utils";
import styles from "@/features/home/home.module.css";

export const metadata: Metadata = {
  title: "Cyanyi Drama · AI 短剧与漫剧创作",
  description: "浏览短剧开场与画风，创作剧本、角色和分镜，制作连续短剧。",
};

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const [session, setupRequired, params] = await Promise.all([
    getCurrentUser(), isInitialSetupRequired(), searchParams,
  ]);
  const user = session && !session.anonymous ? session : null;
  const auth = user ? null : await getPublicAuthConfig();
  const gallery = params.view === "styles";
  const recent = Boolean(user && params.view === "recent");

  return (
    <PublicSurface className={gallery ? styles.library : undefined}
      recommended={gallery ? "blue" : recent ? "light" : "dark"}>
      {setupRequired && <InitialAdminDialog />}
      <h1 className="sr-only">Cyanyi Drama · {gallery ? "画风片库" : recent ? "继续创作" : "短剧创作"}</h1>
      <header className={styles.header}>
        <div className={styles.bar}>
          <PublicBrand />
          <nav className={styles.nav} aria-label="首页导航">
            <Link aria-current={!gallery && !recent ? "page" : undefined} href="/">首页</Link>
            <Link aria-current={gallery ? "page" : undefined} href="/?view=styles">画风片库</Link>
            {user && <Link aria-current={recent ? "page" : undefined} href="/?view=recent">继续创作</Link>}
          </nav>
          <div className={styles.tools}>
            <ThemeToggle label="切换主题" showLabel />
            <div className={styles.rule} />
            {user ? (
              <>
                <Link aria-label="我的项目" className={styles.projects} href="/projects">
                  <FolderOpen aria-hidden /><span>我的项目</span>
                </Link>
                <Link aria-label="新建项目" className={cn(buttonVariants(), styles.newProject)}
                  href={createProjectHref()} prefetch={false}>
                  <Plus aria-hidden /><span>新建项目</span>
                </Link>
              </>
            ) : (
              <>
                <Link className={styles.signIn} href="/login?next=/">登录</Link>
                {auth?.registrationEnabled && auth.emailAuthEnabled && (
                  <Link className={cn(buttonVariants(), styles.register)}
                    href="/login?mode=register&next=/">注册</Link>
                )}
              </>
            )}
          </div>
        </div>
      </header>
      {recent && user
        ? <RecentProjects userId={user.id} />
        : <Theater gallery={gallery} key={gallery ? "styles" : "theater"} />}
    </PublicSurface>
  );
}
