import { z } from "zod";
import { spatialAuditContentSchema, videoVisualReviewSchema } from "@/lib/media/visual-review-contract";
import { SourceNotesSchema } from "@/lib/episodes/source-notes-schema";

import { PROMPT_IDS, type PromptId } from "./ids";
import { StoryPackageSchema } from "@/lib/production/story-package-contract";
import {
  ACTION_DESIGN_KINDS,
  ACTION_PHASES,
  SFX_CUE_TYPES,
  VFX_CUE_CATEGORIES,
} from "@/lib/production/action-cues";

const text = z.string().trim().min(1);
const exactText = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0, "Text cannot be whitespace only");
const optionalText = z.string().trim().min(1).nullish();
const stringList = z.array(text).max(100).default([]);
const evidenceQuotes = z.array(exactText).min(1).max(12);
const interactionContact = z.enum([
  "none",
  "touch",
  "grab",
  "strike",
  "block",
  "transfer",
  "support",
]);

const riskFocus = z.enum([
  "character_count",
  "identity_state",
  "screen_direction",
  "spatial_layout",
  "prop_continuity",
  "interaction_physics",
  "camera_motion",
  "focus_continuity",
  "dialogue_lipsync",
  "audio_pollution",
  "lighting_weather",
  "vfx_continuity",
]);

export const actionDesignSchema = z
  .object({
    kind: z.enum(ACTION_DESIGN_KINDS),
    performer: text,
    target: optionalText,
    realm: optionalText,
    technique: optionalText,
    visualMotif: optionalText,
    visualMotifSource: z
      .enum(["source", "world_bible", "production_inference"])
      .nullish(),
    visualMotifRationale: optionalText,
    choreography: z.array(text).min(1).max(12),
    impact: optionalText,
    environmentResponse: optionalText,
    vfxPlan: z
      .array(
        z
          .object({
            phase: z.enum(ACTION_PHASES),
            category: z.enum(VFX_CUE_CATEGORIES),
            description: text,
          })
          .strict(),
      )
      .max(12),
    sfxPlan: z
      .array(
        z
          .object({
            phase: z.enum(ACTION_PHASES),
            type: z.enum(SFX_CUE_TYPES),
            description: text,
          })
          .strict(),
      )
      .max(12),
    evidence: evidenceQuotes,
  })
  .strict();

const characterSchema = z
  .object({
    name: text,
    aliases: stringList,
    profile: z.record(z.string(), z.unknown()).default({}),
    introduction: optionalText,
    evidence: z.array(exactText).max(12).default([]),
  })
  .strip();

const locationSchema = z
  .object({
    name: text,
    summary: optionalText,
    evidence: z.array(exactText).max(12).default([]),
  })
  .strip();

const propSchema = z
  .object({
    name: text,
    summary: optionalText,
    evidence: z.array(exactText).max(12).default([]),
  })
  .strip();

export const characterAnalysisSchema = z
  .object({ characters: z.array(characterSchema).max(200) })
  .strip();

export const locationPropAnalysisSchema = z
  .object({
    locations: z.array(locationSchema).max(200),
    props: z.array(propSchema).max(100),
  })
  .strict();

export const clipSegmentationSchema = z
  .object({
    clips: z
      .array(
        z
          .object({
            endUnitId: z.string().regex(/^U\d{4,}$/),
            summary: text,
            location: z.string().trim().nullable(),
            characters: stringList,
            props: stringList,
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const screenplayContentSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("action"),
      text: exactText,
      // Bridges complete an explicit event; inferred actions enrich performance or continuity.
      origin: z.enum(["source", "bridge", "inferred"]).optional(),
      evidence: evidenceQuotes.optional(),
      inferenceType: z
        .enum(["performance", "continuity", "production_detail"])
        .optional(),
      rationale: optionalText,
      confidence: z.number().min(0).max(1).optional(),
      actionDesign: actionDesignSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("dialogue"),
      character: text,
      parenthetical: optionalText,
      lines: exactText,
    })
    .strict(),
  z
    .object({
      type: z.literal("voiceover"),
      character: optionalText,
      text: exactText,
    })
    .strict(),
]);

export const screenplayBeatPlanSchema = z
  .object({
    clipId: text,
    scenes: z
      .array(
        z
          .object({
            heading: z
              .object({
                intExt: z.enum(["INT", "EXT"]),
                location: text,
                time: text,
              })
              .strict(),
            description: z.string(),
            characters: stringList,
            beats: z
              .array(z.object({ text: exactText }).strict())
              .min(1)
              .max(200),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strip();

const orderedPlacementFields = {
  sceneIndex: z.number().int().nonnegative(),
  afterBeatIndex: z.number().int().nonnegative().nullable(),
};

export const screenplayDialoguePlanSchema = z
  .object({
    clipId: text,
    lines: z
      .array(
        z
          .object({
            ...orderedPlacementFields,
            character: text,
            parenthetical: optionalText,
            lines: exactText,
          })
          .strict(),
      )
      .max(300),
  })
  .strict();

export const screenplayNarrationPlanSchema = z
  .object({
    clipId: text,
    lines: z
      .array(
        z
          .object({
            ...orderedPlacementFields,
            character: optionalText,
            text: exactText,
          })
          .strict(),
      )
      .max(300),
  })
  .strict();

export const screenplayEffectsPlanSchema = z
  .object({
    clipId: text,
    designs: z
      .array(
        z
          .object({
            sceneIndex: z.number().int().nonnegative(),
            beatIndex: z.number().int().nonnegative(),
            actionDesign: actionDesignSchema,
          })
          .strict(),
      )
      .max(200),
  })
  .strict();

export const screenplayAssemblySceneSchema = z
  .object({
    scene: z
      .object({
        heading: z
          .object({
            intExt: z.enum(["INT", "EXT"]),
            location: text,
            time: text,
          })
          .strict(),
        description: z.string(),
        characters: stringList,
        content: z.array(screenplayContentSchema).min(1).max(500),
      })
      .strict(),
  })
  .strict();

export const screenplayConversionSchema = z
  .object({
    clipId: text,
    originalText: exactText,
    beatCoverage: z
      .array(
        z
          .object({
            beatId: z.string().regex(/^B\d{2,}$/),
            sceneNumbers: z
              .array(z.number().int().nonnegative())
              .min(1)
              .max(20),
          })
          .strict(),
      )
      .max(40)
      .optional(),
    coverage: z
      .array(
        z
          .object({
            eventId: z.string().regex(/^E\d{3,}$/),
            evidence: exactText,
            modes: z
              .array(z.enum(["visual", "dialogue", "voiceover", "omitted"]))
              .min(1)
              .max(4),
            reason: optionalText,
          })
          .strict(),
      )
      .max(500)
      .optional(),
    scenes: z
      .array(
        z
          .object({
            sceneNumber: z.number().int().nonnegative(),
            heading: z
              .object({
                intExt: z.enum(["INT", "EXT"]),
                location: text,
                time: text,
              })
              .strict(),
            description: z.string(),
            characters: stringList,
            content: z.array(screenplayContentSchema).min(1),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();

const productionAssetNames = z.array(z.string().trim().min(1)).max(500);
export const productionScriptOrganizationSchema = z
  .object({
    assets: z
      .object({
        characters: productionAssetNames,
        locations: productionAssetNames,
        props: productionAssetNames,
      })
      .strict(),
    scenes: z
      .array(
        z
          .object({
            endUnitId: z.string().regex(/^U\d{4,}$/),
            summary: z.string().trim().min(1),
            props: productionAssetNames,
            scene: screenplayAssemblySceneSchema.shape.scene,
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();

export type ScreenplayConversion = z.infer<typeof screenplayConversionSchema>;

const continuityStateSchema = z
  .object({
    body: text,
    hands: text,
    gaze: text,
    screenDirection: text,
    props: text,
    characterStates: z
      .array(
        z
          .object({
            name: text,
            assetVersion: optionalText,
            position: text,
            posture: text,
            facing: text,
            gazeTarget: optionalText,
            leftHand: text,
            rightHand: text,
            contact: optionalText,
          })
          .strict(),
      )
      .max(30)
      .optional(),
    propStates: z
      .array(
        z
          .object({
            name: text,
            assetVersion: optionalText,
            holder: optionalText,
            position: text,
            state: text,
          })
          .strict(),
      )
      .max(30)
      .optional(),
    environmentState: z
      .object({
        keyLightSource: text,
        lightDirection: text,
        weather: text,
        windDirection: optionalText,
        damageState: z.array(text).max(20),
        particles: z.array(text).max(20),
        ambientAudioKey: optionalText,
      })
      .strict()
      .optional(),
  })
  .strict();

const worldContextSchema = z
  .object({
    realm: optionalText,
    technique: optionalText,
    powerRule: optionalText,
    visualMotif: optionalText,
    environmentScale: optionalText,
    evidence: evidenceQuotes.optional(),
    shotIntent: z
      .object({
        audienceTakeaway: text,
        primaryVisibleEvent: text,
        endBeat: text,
      })
      .strict()
      .optional(),
    constraints: z
      .object({
        mustHold: z.array(text).min(1).max(20),
        changesHere: z.array(text).max(20),
        mustNotAppear: z.array(text).max(3),
      })
      .strict()
      .optional(),
    riskFocus: z.array(riskFocus).max(3).optional(),
    referenceScopes: z
      .array(
        z
          .object({
            assetName: text,
            assetVersion: optionalText,
            inherit: z.array(text).min(1).max(12),
            exclude: z.array(text).max(12),
          })
          .strict(),
      )
      .max(30)
      .optional(),
  })
  .strict();

const vfxCueSchema = z
  .object({
    atSecond: z.number().int().min(0).max(15),
    phase: z.enum(ACTION_PHASES),
    category: z.enum(VFX_CUE_CATEGORIES),
    description: text,
    evidence: evidenceQuotes,
  })
  .strict();

const sfxCueSchema = z
  .object({
    startSecond: z.number().int().min(0).max(15),
    endSecond: z.number().int().min(0).max(15),
    type: z.enum(SFX_CUE_TYPES),
    description: text,
    evidence: evidenceQuotes,
  })
  .strict();

export const storyboardPanelSchema = z
  .object({
    panelIndex: z.number().int().nonnegative(),
    sceneNumber: z.number().int().nonnegative().optional(),
    shotType: text,
    cameraMove: text,
    durationSeconds: z.number().int().min(1).max(15),
    productionBeatIds: z
      .array(z.string().regex(/^B\d{2,}$/))
      .min(1)
      .max(1)
      .optional(),
    motionTimeline: z
      .array(
        z
          .object({
            startSecond: z.number().int().min(0).max(14),
            endSecond: z.number().int().min(1).max(15),
            action: text,
            camera: text,
            phase: z.enum(ACTION_PHASES).optional(),
            beatId: optionalText,
            actor: optionalText,
            target: optionalText,
            bodyPart: optionalText,
            prop: optionalText,
            trigger: optionalText,
            preparation: optionalText,
            forceSource: optionalText,
            trajectory: optionalText,
            contact: interactionContact.optional(),
            contactPoint: optionalText,
            contactMaterial: optionalText,
            reaction: optionalText,
            result: optionalText,
            settle: optionalText,
            causedBy: optionalText,
            choreographyStep: optionalText,
          })
          .strict(),
      )
      .min(1)
      .max(15),
    startState: continuityStateSchema.optional(),
    endState: continuityStateSchema.optional(),
    worldContext: worldContextSchema.optional(),
    vfxCues: z.array(vfxCueSchema).max(24).default([]),
    sfxCues: z.array(sfxCueSchema).max(24).default([]),
    speakingCharacter: optionalText,
    lipSyncText: optionalText,
    voiceoverText: optionalText,
    description: text,
    locationName: optionalText,
    characters: stringList,
    props: stringList,
    imagePrompt: optionalText,
    videoPrompt: text,
    sourceEvidence: evidenceQuotes,
  })
  .strict();

export const storyboardPlanningSchema = z
  .object({ panels: z.array(storyboardPanelSchema).min(1).max(500) })
  .strict();

export const cinematographySchema = z
  .object({
    rules: z.array(
      z
        .object({
          panelIndex: z.number().int().nonnegative(),
          camera: text,
          cameraPosition: text,
          focalLength: text,
          lighting: text,
          composition: text,
          depthOfField: text,
          colorTone: text,
          cameraStart: z
            .object({
              position: text,
              height: text,
              angle: text,
              shotSize: text,
              composition: text,
              focus: text,
            })
            .strict()
            .optional(),
          cameraPath: z
            .object({
              primaryMovement: z.enum([
                "locked",
                "pan",
                "tilt",
                "push",
                "pull",
                "track",
                "orbit",
                "crane",
                "handheld",
              ]),
              direction: text,
              speed: text,
              distance: text,
              stabilization: text,
              focusChange: optionalText,
            })
            .strict()
            .optional(),
          cameraEnd: z
            .object({
              shotSize: text,
              composition: text,
              focus: text,
              nextCutPoint: text,
            })
            .strict()
            .optional(),
        })
        .strict(),
    ),
  })
  .strict();

export const actingDirectionSchema = z
  .object({
    directions: z.array(
      z
        .object({
          panelIndex: z.number().int().nonnegative(),
          characters: z.array(
            z
              .object({
                name: text,
                emotion: text,
                action: text,
                expression: text,
                evidence: evidenceQuotes,
                performancePriority: z
                  .enum(["primary", "reaction", "background"])
                  .optional(),
                allowedMicroMotion: optionalText,
                beats: z
                  .array(
                    z
                      .object({
                        startSecond: z.number().int().min(0).max(14),
                        endSecond: z.number().int().min(1).max(15),
                        objective: text,
                        subtext: optionalText,
                        trigger: optionalText,
                        microPause: optionalText,
                        breath: optionalText,
                        weightShift: optionalText,
                        action: text,
                        expression: text,
                        gazeTarget: optionalText,
                        reactionTo: optionalText,
                        evidence: evidenceQuotes,
                      })
                      .strict(),
                  )
                  .max(15)
                  .optional(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();

export const storyboardRefinementSchema = z
  .object({ panels: z.array(storyboardPanelSchema).min(1).max(500) })
  .strict();

export const voiceAnalysisSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            speaker: text,
            content: exactText,
            delivery: z
              .enum(["dialogue", "inner_monologue", "voiceover"])
              .default("dialogue"),
            emotionPrompt: optionalText,
            emotionStrength: z.number().min(0).max(1),
            matchedPanelIndex: z.number().int().nonnegative().nullable(),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();

export const continuityReviewSchema = z
  .object({
    passed: z.boolean(),
    issues: z
      .array(
        z
          .object({
            code: text,
            severity: z.enum(["error", "warning"]),
            panelIndex: z.number().int().nonnegative().nullable(),
            entityType: z
              .enum(["character", "location", "prop", "camera", "timeline"])
              .nullable(),
            entityName: optionalText,
            message: text,
            suggestedFix: optionalText,
          })
          .strict(),
      )
      .max(500),
  })
  .strict()
  .superRefine((value, context) => {
    const hasErrors = value.issues.some((issue) => issue.severity === "error");
    if (value.passed === hasErrors)
      context.addIssue({
        code: "custom",
        message: "passed must be false exactly when error issues exist",
        path: ["passed"],
      });
  });

const visualEntitySchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(4_000),
    evidence: z.array(z.string().trim().min(1)).min(1).max(12),
  })
  .strict();

export const visualAssetExtractionSchema = z
  .object({
    characters: z.array(visualEntitySchema).max(30),
    locations: z.array(visualEntitySchema).max(30),
    props: z.array(visualEntitySchema).max(50),
  })
  .strict();

export const characterReferenceDescriptionSchema = z
  .object({
    description: z.string().trim().min(1).max(8_000),
    uncertainties: z.array(z.string().trim().min(1)).max(20),
  })
  .strict();

export const episodeSplitSchema = z
  .object({
    episodes: z
      .array(
        z
          .object({
            number: z.number().int().positive(),
            title: z.string().trim().min(1).max(160),
            summary: z.string().trim().max(4_000),
            startMarker: exactText,
            endMarker: exactText,
          })
          .strict(),
      )
      .min(1)
      .max(500),
  })
  .strict();

export const voicePerformanceDesignSchema = z
  .object({
    speakers: z
      .array(
        z
          .object({
            speaker: text,
            voiceProfilePrompt: z.string().trim().min(12).max(96),
          })
          .strict(),
      )
      .max(100),
    lines: z
      .array(
        z
          .object({
            lineId: text,
            emotionPrompt: z.string().trim().min(12).max(96),
            emotionStrength: z.number().min(0).max(1),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();

export const episodeAdaptationSchema = z.string().trim().min(1);

export const assetVisualDesignSchema = z.string().trim().min(1);

export const storyboardMediaPromptDesignSchema = z
  .object({
    spatialAudit: spatialAuditContentSchema.optional(),
    prompt: z.string().trim().min(20).max(12_000),
    designNotes: z.array(z.string().trim().min(1).max(600)).min(1).max(12),
    continuitySafeguards: z
      .array(z.string().trim().min(1).max(600))
      .min(1)
      .max(16),
  })
  .strict();

const studioAgentOperations = [
        "cancel_media_task",
        "cancel_workflow",
        "pause_workflow",
        "resume_workflow",
        "revise_screenplay",
        "retry_media_task",
        "retry_workflow",
        "update_canvas_prompt",
        "read_project_object",
        "start_script_organization",
        "start_storyboard_generation",
        "start_voice_analysis",
        "start_voice_design",
        "start_episode_adaptation",
        "start_asset_visual_design",
        "start_story_package_generation",
        "start_manuscript_analysis",
        "start_original_episode_generation",
        "start_episode_preproduction",
] as const;

/**
 * Normalize common chat-style structured replies before validation. Reply-only
 * answers are valid; operation fields stay opt-in and are never inferred from
 * prose. Unknown provider fields are stripped by Zod's default object mode.
 */
export function normalizeStudioWorkflowAgentResponse(value: unknown) {
  if (typeof value === "string") {
    return { reply: value, operation: null, targetId: null, canvasPrompt: null };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const raw = value as Record<string, unknown>;
  const reply = raw.reply ?? raw.response ?? raw.message ?? raw.content ?? raw.text;
  const rawOperation = raw.operation ?? raw.proposedOperation ?? raw.action;
  const operation = typeof rawOperation === "string" &&
    (studioAgentOperations as readonly string[]).includes(rawOperation)
    ? rawOperation
    : null;
  const rawTarget = raw.targetId ?? raw.target_id;
  const rawCanvasPrompt = raw.canvasPrompt ?? raw.canvas_prompt;
  return {
    reply,
    operation,
    targetId: typeof rawTarget === "string" && rawTarget.trim() ? rawTarget : null,
    canvasPrompt: typeof rawCanvasPrompt === "string" && rawCanvasPrompt.trim() ? rawCanvasPrompt : null,
  };
}

export const studioWorkflowAgentSchema = z.object({
  reply: z.string().trim().min(1).max(16_000),
  operation: z.enum(studioAgentOperations).nullable().default(null),
  targetId: z.string().trim().min(1).nullable().default(null),
  canvasPrompt: z.string().trim().min(1).max(30_000).nullable().default(null),
});

export const directorShotSchema = z.object({
  cameraMove: z.string().trim().min(1).max(800),
  performance: z.string().trim().min(1).max(1200),
  sound: z.string().trim().min(1).max(800),
  rationale: z.string().trim().min(1).max(500),
}).strict();

export const PROMPT_SCHEMAS: Record<PromptId, z.ZodType> = {
  [PROMPT_IDS.DIRECTOR_SHOT]: directorShotSchema,
  [PROMPT_IDS.SOURCE_NOTES]: SourceNotesSchema,
  [PROMPT_IDS.PRODUCTION_SCRIPT_ORGANIZATION]:
    productionScriptOrganizationSchema,
  [PROMPT_IDS.STORY_CHARACTER_ANALYSIS]: characterAnalysisSchema,
  [PROMPT_IDS.STORY_LOCATION_PROP_ANALYSIS]: locationPropAnalysisSchema,
  [PROMPT_IDS.STORY_CLIP_SEGMENTATION]: clipSegmentationSchema,
  [PROMPT_IDS.STORY_SCREENPLAY_BEATS]: screenplayBeatPlanSchema,
  [PROMPT_IDS.STORY_SCREENPLAY_DIALOGUE]: screenplayDialoguePlanSchema,
  [PROMPT_IDS.STORY_SCREENPLAY_NARRATION]: screenplayNarrationPlanSchema,
  [PROMPT_IDS.STORY_SCREENPLAY_EFFECTS]: screenplayEffectsPlanSchema,
  [PROMPT_IDS.STORY_SCREENPLAY_REVISION]: screenplayConversionSchema,
  [PROMPT_IDS.STORY_STORYBOARD_PLANNING]: storyboardPlanningSchema,
  [PROMPT_IDS.STORY_CINEMATOGRAPHY]: cinematographySchema,
  [PROMPT_IDS.STORY_ACTING_DIRECTION]: actingDirectionSchema,
  [PROMPT_IDS.STORY_STORYBOARD_REFINEMENT]: storyboardRefinementSchema,
  [PROMPT_IDS.STORY_VOICE_ANALYSIS]: voiceAnalysisSchema,
  [PROMPT_IDS.STORY_VOICE_PERFORMANCE_DESIGN]: voicePerformanceDesignSchema,
  [PROMPT_IDS.STORY_CONTINUITY_REVIEW]: continuityReviewSchema,
  [PROMPT_IDS.ASSET_VISUAL_EXTRACTION]: visualAssetExtractionSchema,
  [PROMPT_IDS.ASSET_VISUAL_DESIGN]: assetVisualDesignSchema,
  [PROMPT_IDS.STORYBOARD_MEDIA_PROMPT_DESIGN]:
    storyboardMediaPromptDesignSchema,
  [PROMPT_IDS.STORYBOARD_VIDEO_REVIEW]: videoVisualReviewSchema,
  [PROMPT_IDS.CHARACTER_REFERENCE_DESCRIPTION]:
    characterReferenceDescriptionSchema,
  [PROMPT_IDS.EPISODE_SPLIT]: episodeSplitSchema,
  [PROMPT_IDS.EPISODE_ADAPTATION]: episodeAdaptationSchema,
  [PROMPT_IDS.STORY_PACKAGE_GENERATION]: StoryPackageSchema,
  [PROMPT_IDS.STUDIO_WORKFLOW_AGENT]: studioWorkflowAgentSchema,
};
