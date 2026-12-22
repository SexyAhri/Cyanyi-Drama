import { describe, expect, it, vi } from "vitest";
import { prioritizeDirectorRow, recentDirectorTurns, serializeBudgetedContext } from "./context-budget";

describe("director context budget", () => {
  it.each([100, 200])("keeps the selected item beyond the first %i without duplicating or widening the list", async limit => {
    const rows = Array.from({ length: limit }, (_, index) => ({ id: String(index) }));
    const lookup = vi.fn(async (id: string) => id === "late" ? { id } : null);
    expect(await prioritizeDirectorRow(rows, undefined, limit, lookup)).toBe(rows);
    const inPage = await prioritizeDirectorRow(rows, "4", limit, lookup);
    expect(inPage[0].id).toBe("4");
    expect(new Set(inPage).size).toBe(limit);
    expect(lookup).not.toHaveBeenCalled();
    const late = await prioritizeDirectorRow(rows, "late", limit, lookup);
    expect(late).toHaveLength(limit);
    expect(late[0].id).toBe("late");
    expect(await prioritizeDirectorRow(rows, "other-episode", limit, lookup)).toBe(rows);
    expect(rows[0].id).toBe("0");
  });
  it("keeps complete production choices and the latest request when a large project is condensed", () => {
    const productionOptions = {
      discussionOnly: true,
      storySetup: {
        storyIdea: "星海".repeat(2000), genres: ["悬疑", "音乐", "家庭"],
        hooks: ["夜航", "倒计时", "意外重逢", "背叛", "回信"], creativeNotes: "伏笔".repeat(600),
      },
    };
    const turns = Array.from({ length: 16 }, (_, id) => ({ role: "user", content: "旧".repeat(3800) + id }));
    const conversation = recentDirectorTurns(turns);
    const serialized = serializeBudgetedContext({
      panels: Array.from({ length: 200 }, () => ({ description: "场面".repeat(4500) })),
    }, 32000, { productionOptions, conversation });
    const result = JSON.parse(serialized);
    expect(serialized.length).toBeLessThanOrEqual(32000);
    expect(result.productionOptions).toEqual(productionOptions);
    expect(result.conversation.at(-1)).toEqual(turns.at(-1));
    expect(result.conversation[0].content).toMatch(/14$/);
    expect(result.panels.at(-1)).toMatchObject({ truncated: true, totalItems: 200 });
    expect(turns).toHaveLength(16);
  });
  it("keeps the latest twelve short turns in chronological order", () => {
    const turns = Array.from({ length: 14 }, (_, id) => ({ content: String(id) }));
    expect(recentDirectorTurns(turns)).toEqual(turns.slice(2));
    expect(recentDirectorTurns()).toEqual([]);
  });
});
