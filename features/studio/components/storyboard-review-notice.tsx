import Link from "next/link";
import { Button } from "@/components/ui/button";
import { workspacePath } from "@/lib/projects/workspace-url";
import type { StudioLocale } from "../types";

export function StoryboardReviewNotice({ projectId, episodeNumber, locale }: {
  projectId: string; episodeNumber: number; locale: StudioLocale;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b py-3 text-sm">
      <p className="min-w-0 flex-1 text-muted-foreground">
        {locale === "en" ? "Draft shots can be used now. Check timing and continuity before a batch run."
          : "可以直接试拍。批量生成前建议检查分镜时长和连续性。"}
      </p>
      <Button nativeButton={false} size="sm" variant="outline" render={<Link href={`${workspacePath(projectId)}?ep=${episodeNumber}&stage=storyboard`} />}>
        {locale === "en" ? "Review shots" : "查看分镜"}
      </Button>
    </div>
  );
}
