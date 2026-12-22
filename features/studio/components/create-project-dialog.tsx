"use client";

import { FormEvent, useEffect, useState } from "react";
import { ChevronDown, LoaderCircle, Plus } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ProjectArtStylePicker } from "@/components/projects/project-art-style-picker";
import { getProjectArtStyleLabel } from "@/lib/projects/art-style";
import { workspacePath } from "@/lib/projects/workspace-url";
import type { ProjectCreationIntent } from "@/lib/projects/creation-intent";
import { projectCreationSettings, type CreateProjectInput, type ProjectCreationSettings } from "@/lib/projects/creation";
import { loadCreativeDefaults } from "@/lib/settings/creative-client";
import { runtimeSettingsSchema } from "@/lib/settings/runtime-contract";
import { MIN_EPISODE_TARGET_SECONDS, MAX_EPISODE_DURATION_SECONDS, isEpisodeTargetDurationSeconds } from "@/lib/episodes/episode-duration";

import { getStudioCopy } from "../i18n";
import type { StudioLocale } from "../types";

// The preferences response also contains model routes and sound settings owned by the server.
const creationDefaults = projectCreationSettings.required().strip();

export function resolveCreationSettings(
  defaults: Required<ProjectCreationSettings>,
  overrides: ProjectCreationSettings,
  secondsOverride: string | null,
) {
  const { artStyle, videoRatio, videoResolution, episodeTargetDurationSeconds } = { ...defaults, ...overrides };
  return {
    artStyle,
    videoRatio,
    videoResolution,
    episodeTargetDurationSeconds: secondsOverride === null ? episodeTargetDurationSeconds : Number(secondsOverride),
  };
}

export function CreateProjectDialog({
  createProject,
  initialIntent,
  locale,
}: {
  createProject: (input: CreateProjectInput) => Promise<{ id: string }>;
  initialIntent: ProjectCreationIntent | null;
  locale: StudioLocale;
}) {
  const copy = getStudioCopy(locale);
  const router = useRouter();
  const [open, setOpen] = useState(Boolean(initialIntent));
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [defaults, setDefaults] = useState<Required<ProjectCreationSettings> | null>(null);
  const [defaultsFailed, setDefaultsFailed] = useState(false);
  const [overrides, setOverrides] = useState<ProjectCreationSettings>(initialIntent ?? {});
  const [secondsOverride, setSecondsOverride] = useState<string | null>(null);
  const settings = defaults && resolveCreationSettings(defaults, overrides, secondsOverride);
  const seconds = secondsOverride ?? String(settings?.episodeTargetDurationSeconds ?? "");
  const style = settings && getProjectArtStyleLabel(settings.artStyle, locale);
  const en = locale === "en";
  const validDuration = settings && isEpisodeTargetDurationSeconds(settings.episodeTargetDurationSeconds);

  useEffect(() => {
    if (!open || defaultsFailed) return;
    const controller = new AbortController();
    loadCreativeDefaults(controller.signal)
      .then(preferences => {
        if (!controller.signal.aborted) setDefaults(creationDefaults.parse(preferences));
      })
      .catch(() => {
        if (!controller.signal.aborted) setDefaultsFailed(true);
      });
    return () => controller.abort();
  }, [open, defaultsFailed]);

  function resetForm() {
    setOpen(false);
    setName("");
    setDescription("");
    setError(null);
    setDefaults(null);
    setDefaultsFailed(false);
    setOverrides({});
    setSecondsOverride(null);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (isSubmitting) return;
    if (nextOpen) {
      setOpen(true);
      return;
    }
    resetForm();
    if (initialIntent) router.replace("/projects", { scroll: false });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedName = name.trim();
    if (!normalizedName || !settings || !validDuration || isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    try {
      const project = await createProject({
        name: normalizedName,
        description: description.trim() || undefined,
        config: settings,
      });
      resetForm();
      const href = workspacePath(project.id);
      if (initialIntent) router.replace(href);
      else router.push(href);
    } catch (submitError) {
      setError(
        submitError instanceof Error ? submitError.message : copy.loadFailed,
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogTrigger render={<Button size="default" />}>
        <Plus className="size-4" />
        {copy.newProject}
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-lg sm:max-w-md">
        <form className="contents" onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{copy.createProject}</DialogTitle>
            <DialogDescription className="sr-only">
              {copy.createProject}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-1">
            <label className="grid gap-1.5 text-sm font-medium">
              {copy.projectName}
              <Input
                autoFocus
                className="bg-background caret-primary dark:bg-background"
                maxLength={100}
                onChange={(event) => setName(event.target.value)}
                placeholder={copy.projectNamePlaceholder}
                value={name}
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              {copy.projectDescription}
              <Textarea
                className="studio-manuscript min-h-24 resize-none"
                maxLength={500}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={copy.projectDescriptionPlaceholder}
                value={description}
              />
            </label>
            {defaultsFailed ? (
              <div className="flex items-center justify-between gap-2 border-t pt-3">
                <span className="text-xs text-destructive" role="alert">
                  {en ? "Could not load project defaults." : "未能加载默认制作规格。"}
                </span>
                <Button onClick={() => setDefaultsFailed(false)} size="sm" type="button" variant="outline">
                  {copy.retry}
                </Button>
              </div>
            ) : !settings ? (
              <div className="flex items-center gap-2 border-t pt-3 text-xs text-muted-foreground" role="status">
                <LoaderCircle className="size-4 animate-spin" />
                {en ? "Loading production settings…" : "正在加载制作规格…"}
              </div>
            ) : (
              <details className="group border-t pt-3" open={Boolean(initialIntent?.artStyle)}>
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 rounded-sm text-xs text-muted-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover">
                  <span className="mr-auto text-sm font-medium text-foreground group-open:text-primary">{en ? "Production settings" : "制作规格"}</span>
                  <span className="min-w-0 wrap-anywhere">{style} · {settings.videoRatio} · {settings.videoResolution} · {seconds || "–"}s</span>
                  <ChevronDown className="size-4 transition-transform group-open:rotate-180 group-open:text-primary" />
                </summary>
                <fieldset disabled={isSubmitting} className="studio-enter mt-3 grid min-w-0 grid-cols-2 gap-3 text-xs">
                  <div className="grid min-w-0 gap-1.5">
                    {copy.artStyle}
                    <ProjectArtStylePicker locale={locale} value={settings.artStyle}
                      onChange={artStyle => setOverrides(current => ({ ...current, artStyle }))}
                      trigger={<Button type="button" variant="outline" className="min-w-0 justify-between border-input dark:bg-background">
                        <span className="truncate">{style}</span><ChevronDown />
                      </Button>} />
                  </div>
                  <label className="grid min-w-0 gap-1.5">
                    {en ? "Episode length (s)" : "单集时长（秒）"}
                    <Input type="number" className="bg-background caret-primary dark:bg-background" step="1" required min={MIN_EPISODE_TARGET_SECONDS} max={MAX_EPISODE_DURATION_SECONDS}
                      value={seconds} aria-invalid={!validDuration} onChange={event => setSecondsOverride(event.target.value)} />
                  </label>
                  {(["videoRatio", "videoResolution"] as const).map(field => {
                    const label = field === "videoRatio" ? copy.ratio : copy.resolution;
                    const values = field === "videoRatio" ? runtimeSettingsSchema.shape.videoGenerationRatio.options
                      : runtimeSettingsSchema.shape.videoGenerationResolution.options;
                    return <div className="grid gap-1.5" key={field}>
                      {label}
                      <Select value={settings[field]} onValueChange={value => {
                        if (value) setOverrides(current => ({ ...current, [field]: value }));
                      }}>
                        <SelectTrigger className="w-full" aria-label={label}><SelectValue /></SelectTrigger>
                        <SelectContent>{values.map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>;
                  })}
                </fieldset>
              </details>
            )}
            {settings && !validDuration && <p role="alert" className="text-xs text-destructive">
              {en ? "Enter a whole number from 60 to 180 seconds." : "单集时长请填 60 到 180 秒之间的整数。"}
            </p>}
            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </div>

          <DialogFooter className="-mx-4 -mb-4 rounded-b-lg bg-sidebar">
            <Button
              disabled={isSubmitting}
              onClick={() => handleOpenChange(false)}
              type="button"
              variant="outline"
            >
              {copy.cancel}
            </Button>
            <Button disabled={!name.trim() || !settings || isSubmitting || !validDuration} type="submit">
              {isSubmitting ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4" />
              )}
              {isSubmitting ? copy.creating : copy.createProject}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
