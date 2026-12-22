import localFont from "next/font/local";
import { cookies } from "next/headers";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import { HomeSurface } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";
import styles from "./home.module.css";

const titles = localFont({
  src: "./ma-shan-zheng.ttf",
  variable: "--film-title",
  display: "swap",
  adjustFontFallback: false,
});

export async function PublicSurface({ children, className, recommended }: {
  children: ReactNode;
  className?: string;
  recommended: "dark" | "blue" | "light";
}) {
  const useGlobal = (await cookies()).get("cyanyi_home_theme")?.value === "global";
  return (
    <HomeSurface className={cn(styles.home, titles.variable, className)}
      initialGlobal={useGlobal} recommended={recommended}>
      {children}
    </HomeSurface>
  );
}

export function PublicBrand() {
  return (
    <Link className={styles.brand} href="/" aria-label="Cyanyi Drama 首页">
      <Image alt="" height={29} width={29} priority src="/brand/agent-ui-logo.png" />
      <span>Cyanyi <strong>Drama</strong></span>
    </Link>
  );
}
