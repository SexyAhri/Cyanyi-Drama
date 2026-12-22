import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PromptText, PromptTextarea, ScriptEditor } from "./script-editor";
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
    expect(runs.map(r => [r.tone, text.slice(r.start, r.end)])).toEqual([
      ["time", "0–3秒"], ["direction", "中景"], ["motion", "缓慢推进"],
      ["time", "3到7秒"], ["direction", "过肩镜头"], ["motion", "焦点转移"],
      ["time", "7–11s"], ["direction", "Over-the-shoulder"],
    ]);
  });

  it("recognizes close-ups and movements in older prose, keeping places, names and quotes plain", () => {
    const value = [
      "国产冷调悬疑，老车站失物招领室",
      "老车站失物招领室递物口特写，冷蓝雨夜。赵成伸手，手持轻跟，腕表朝上。",
      "0–3秒　林晚手部特写，固定机位，红伞收回。",
      "镜头：低机位近景，镜头缓慢推近。",
      "赵成：手持，跟拍，特写。", "林晚说：“等一下，近景，跟拍。”",
      "对白：林晚：特写，手持。；赵成：跟拍。",
    ].join("\r\n");
    const { text, runs } = scriptMarkup(value, "prompt");
    expect(runs.map(r => [r.tone, text.slice(r.start, r.end)])).toEqual([
      ["direction", "特写"], ["motion", "手持轻跟"],
      ["time", "0–3秒"], ["direction", "手部特写"], ["motion", "固定机位"],
      ["direction", "镜头："], ["direction", "低机位近景"], ["motion", "镜头缓慢推近"],
      ["speaker", "对白："], ["speaker", "林晚："], ["speaker", "赵成："],
    ]);
  });

  it("uses the same framing and camera spans in the editor and submitted preview", () => {
    const value = "Pier, dawn\nClose-up, rack focus. Han stops.\n3–6s Slow tilt down, the box opens.";
    const preview = renderToStaticMarkup(<PromptText value={value} />);
    const editor = renderToStaticMarkup(<PromptTextarea value={value} readOnly />);
    const spans = (html: string) => html.match(/data-tone="[^"]+">[^<]+/gu);
    expect(spans(editor)).toEqual(spans(preview));
    expect(spans(preview)).toEqual([
      'data-tone="direction">Close-up', 'data-tone="motion">rack focus',
      'data-tone="time">3–6s', 'data-tone="motion">Slow tilt down',
    ]);
    expect(editor).toContain(value + "</textarea>");
  });

  it("keeps quoted dialogue plain while recognizing later camera cues and the compact timeline", () => {
    const value = [
      "写实江湖武侠，贺平的渡船",
      "0–7秒　特写，贺平把两枚钱分别按在舱板两处，指节各敲一下。",
      "7–13秒　中景侧拍，撑篙顶岸，船离岸，跳板被水推得晃了一下。",
      "沈青说：“近景，手持。”镜头缓慢横移，船离开渡口。",
      'Han says "Tracking, close-up." Locked-off camera, the boat drifts.',
    ].join("\n");
    const { text, runs } = scriptMarkup(value, "prompt");
    expect(runs.map(r => [r.tone, text.slice(r.start, r.end)])).toEqual([
      ["time", "0–7秒"], ["direction", "特写"],
      ["time", "7–13秒"], ["direction", "中景侧拍"],
      ["motion", "镜头缓慢横移"], ["motion", "Locked-off camera"],
    ]);
  });

  it("separates embedded framing and camera movement from the target and action", () => {
    const value = "林晚过肩看向窗外，玻璃反光叠在赵成脸上。\n0–4秒　竖幅中景沿台侧横移，林夏俯身。\n4–8秒　手部近景缓慢推至接缝，林夏压合盒盖。";
    const { text, runs } = scriptMarkup(value, "prompt");
    expect(runs.map(r => [r.tone, text.slice(r.start, r.end)])).toEqual([
      ["direction", "过肩"],
      ["time", "0–4秒"], ["direction", "中景"], ["motion", "横移"],
      ["time", "4–8秒"], ["direction", "手部近景"], ["motion", "缓慢推"],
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
