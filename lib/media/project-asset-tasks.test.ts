import { describe, expect, it } from "vitest";

import {
  assertStoryboardApprovedForMedia,
  compileStoryboardEventBlueprint,
  parseGenerationIterationDiagnostics,
  ProjectAssetTaskError,
} from "./project-asset-tasks";

describe("storyboard media task contract", () => {
  it("allows advisory review states and blocks only unfinished storyboards", () => {
    expect(() => assertStoryboardApprovedForMedia("ready")).not.toThrow();
    expect(() => assertStoryboardApprovedForMedia("director_review_required")).not.toThrow();
    expect(() =>
      assertStoryboardApprovedForMedia("review_required"),
    ).not.toThrow();
    expect(() =>
      assertStoryboardApprovedForMedia("continuity_warning"),
    ).not.toThrow();
    let error: unknown;
    try {
      assertStoryboardApprovedForMedia("draft");
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ProjectAssetTaskError);
    expect(error).toMatchObject({ status: 409 });
  });

  it("compiles only the static first-frame state without future motion", () => {
    const prompt = compileStoryboardEventBlueprint(
      "保持克制",
      {
        description: "林澈格挡顾言的剑",
        charactersJson: JSON.stringify(["林澈", "顾言"]),
        propsJson: JSON.stringify(["长剑"]),
        startStateJson: JSON.stringify({
          body: "两人相对",
          environmentState: {
            keyLightSource: "窗光",
            lightDirection: "画左至画右",
            weather: "雨",
            damageState: [],
            particles: ["雨雾"],
          },
        }),
        endStateJson: JSON.stringify({ body: "剑刃相抵后停稳" }),
        worldContextJson: JSON.stringify({
          shotIntent: {
            audienceTakeaway: "林澈勉强守住",
            primaryVisibleEvent: "双剑相抵",
            endBeat: "林澈退半步停稳",
          },
          constraints: {
            mustHold: ["仅两名角色"],
            changesHere: ["林澈退半步"],
            mustNotAppear: ["第三人"],
          },
          riskFocus: ["interaction_physics"],
        }),
        motionBeatsJson: JSON.stringify([
          {
            startSecond: 0,
            endSecond: 2,
            trigger: "顾言挥剑",
            preparation: "林澈沉肩举剑",
            forceSource: "后腿蹬地",
            action: "双剑相抵",
            contactMaterial: "金属剑刃",
            settle: "林澈退半步停稳",
          },
        ]),
        photographyRules: JSON.stringify({
          cameraPath: { primaryMovement: "track", direction: "向画右" },
        }),
      },
    );

    expect(prompt).toContain("姿态：两人相对");
    expect(prompt).toContain("角色：林澈、顾言");
    expect(prompt).toContain("道具：长剑");
    expect(prompt).toContain("窗光");
    expect(prompt.match(/雨雾/gu)).toHaveLength(1);
    expect(prompt).not.toMatch(/body=|environmentState|未指定|无额外|锚点|参考资产/u);
    expect(prompt).not.toContain("双剑相抵");
    expect(prompt).not.toContain("林澈退半步");
    expect(prompt).not.toContain("primaryMovement=track");
    expect(prompt).not.toContain("剑刃相抵后停稳");
    expect(prompt).not.toContain('{"');
  });

  it("preserves hand-written first-frame prose without repeating it or listing imaginary references", () => {
    const prompt = "药渣房。沈砚蹲在炉旁，右手握铲。";
    const panel = {
      locationName: "药渣房", charactersJson: '["沈砚"]', propsJson: '["铲"]',
      startStateJson: JSON.stringify({ body: "沈砚蹲在炉旁", hands: "右手握铲", props: "无" }),
      worldContextJson: JSON.stringify({ referenceScopes: ["沈砚", "铲"].map(assetName => ({
        assetName, inherit: ["外观"], exclude: ["姿态"],
      })) }),
    };
    expect(compileStoryboardEventBlueprint(prompt, panel)).toBe(prompt);
    const referenced = compileStoryboardEventBlueprint(prompt, panel, undefined, true);
    expect(referenced).toBe(prompt + "\n沈砚、铲：保留外观，不沿用姿态。");
  });

  it("persists complete iteration diagnostics and escalates after two flat rounds", () => {
    expect(
      parseGenerationIterationDiagnostics({
        failureCode: "CONTACT_SLIDES",
        responsibilityLayer: "action_physics",
        changedVariables: ["contactPoint", "settle"],
        hypothesis: "接触与收势不够明确",
        expectedImprovement: "剑刃接触稳定且不滑移",
        mustRemainUnchanged: ["角色身份", "镜头轴线"],
        noImprovementCount: 1,
      }),
    ).toEqual(
      expect.objectContaining({
        failureCode: "CONTACT_SLIDES",
        responsibilityLayer: "action_physics",
        noImprovementCount: 1,
      }),
    );

    expect(() =>
      parseGenerationIterationDiagnostics({
        failureCode: "CONTACT_SLIDES",
        responsibilityLayer: "action_physics",
        changedVariables: ["contactPoint"],
        hypothesis: "继续同一假设",
        expectedImprovement: "接触更稳定",
        mustRemainUnchanged: ["角色身份"],
        noImprovementCount: 2,
      }),
    ).toThrow("连续两轮无改善");
  });
});
