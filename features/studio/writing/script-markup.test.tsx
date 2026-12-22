import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PromptTextarea, ScriptEditor } from "./script-editor";
import { scriptMarkup } from "./script-markup";

describe("script markup", () => {
  it("tracks draft headings across line endings, Unicode and repeated scene numbers", () => {
    const input = "🎞 序章\r\n  **场次 01｜时长：18秒｜纸扎铺**\r\n宋禾：船票？\r\n第十二场 夜渡\nScene 01 | Quay\nEXT. RIVER - NIGHT\n";
    const { text, runs, scenes } = scriptMarkup(input);
    expect(scenes.map(scene => scene.title)).toEqual([
      "场次 01｜时长：18秒｜纸扎铺", "第十二场 夜渡", "Scene 01 | Quay", "EXT. RIVER - NIGHT",
    ]);
    expect(scenes.map(scene => text.slice(scene.start).split("\n")[0])).toEqual([
      "  **场次 01｜时长：18秒｜纸扎铺**", "第十二场 夜渡", "Scene 01 | Quay", "EXT. RIVER - NIGHT",
    ]);
    expect(runs.map(r => r.tone)).toEqual(["heading", "speaker", "heading", "heading", "heading"]);
  });

  it("recognizes production fields, inline dialogue and English scripts without formatting prose", () => {
    const { text, runs } = scriptMarkup("人物：宋禾\n动作：起身\n对白/旁白：宋禾（低声）：走。；程叔：等我。\n镜头：近景\nDialogue:\nUncle Cheng: Wait!\nSound: Rain");
    expect(runs.map(r => [r.tone, text.slice(r.start, r.end)])).toEqual([
      ["cast", "人物："], ["action", "动作："], ["speaker", "对白/旁白："],
      ["speaker", "宋禾（低声）："], ["speaker", "程叔："], ["direction", "镜头："],
      ["speaker", "Dialogue:"], ["speaker", "Uncle Cheng:"], ["direction", "Sound:"],
    ]);
    expect(scriptMarkup("那时的场景很安静。\n场景：纸扎铺\n她说：该走了。\n场次 1个\nScene changes").runs).toEqual([]);
    expect(scriptMarkup("").scenes).toEqual([]);
    expect(scriptMarkup("题记\r\n场次｜时长：18秒｜码头").scenes).toEqual([
      { start: 3, title: "场次｜时长：18秒｜码头" },
    ]);
  });

  it("keeps one accessible native textarea, escapes untrusted text and leaves plain drafts untouched", () => {
    const render = (text: string) => renderToStaticMarkup(
      <ScriptEditor markup={scriptMarkup(text)} aria-label="正文" readOnly />,
    );
    const script = render("场次 1\n人物：<img src=x>\n");
    expect(script.match(/<textarea/g)).toHaveLength(1);
    expect(script).toContain('aria-hidden="true"');
    expect(script).toContain('data-tone="heading"');
    expect(script).not.toContain("<img");
    expect(render("散文原文")).not.toContain("aria-hidden");
  });
});

describe("prompt markup", () => {
  it("colors timed framing and camera directions without coloring the following action", () => {
    const { text, runs } = scriptMarkup("0–3秒｜中景 · 缓慢推进\n蒋三转身。\n3到7秒｜过肩镜头 · 焦点转移｜沈青停步。\n7–11s | Over-the-shoulder: Still.", "prompt");
    expect(runs.map(r => text.slice(r.start, r.end))).toEqual([
      "0–3秒", "中景 · 缓慢推进", "3到7秒", "过肩镜头 · 焦点转移", "7–11s", "Over-the-shoulder",
    ]);
  });
  it("marks timed shots without inserting characters or changing the script parser", () => {
    const value = "🎬 纸扎铺\r\n  0–3秒　案沿近景，抽出一页\r\n3.5s-6s: Wide shot, rain\n[00:06–00:10] 正面中近景转纸面特写，纸页翻开\n";
    const { text, runs, scenes } = scriptMarkup(value, "prompt");
    expect(text).toBe(value.replaceAll("\r\n", "\n"));
    expect(scenes).toEqual([]);
    expect(runs.map(r => [r.tone, text.slice(r.start, r.end)])).toEqual([
      ["time", "0–3秒"], ["direction", "案沿近景"],
      ["time", "3.5s-6s"], ["direction", "Wide shot"],
      ["time", "[00:06–00:10]"], ["direction", "正面中近景转纸面特写"],
    ]);
    expect(scriptMarkup(value).runs).toEqual([]);
    expect(scriptMarkup("2026-12-22\n3-5 stars\n她等了 0–3秒，转身。", "prompt").runs).toEqual([]);
  });

  it("marks image fields and keeps a single native input for editing and form submission", () => {
    const value = "场景：纸扎铺\nLighting: dusk\n镜头：近景 <img src=x>";
    const render = (disabled: boolean) => renderToStaticMarkup(
      <PromptTextarea value={value} aria-label="首帧图提示词" maxLength={4000} disabled={disabled} readOnly />,
    );
    const html = render(false);
    expect(html.match(/<textarea/g)).toHaveLength(1);
    expect(html).toContain('aria-label="首帧图提示词"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('data-tone="cast">场景：</span>');
    expect(html).toContain('data-tone="cast">Lighting:</span>');
    expect(html).toContain('data-tone="direction">镜头：</span>');
    expect(html).not.toContain("<img");
    expect(html).toContain("场景：纸扎铺\nLighting: dusk\n镜头：近景 &lt;img src=x&gt;</textarea>");
    expect(render(true)).not.toContain("data-tone");
  });
});
