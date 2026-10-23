/** A syntactically valid body is not proof that generation reached a terminal state. */
export class TextCompletionError extends Error {
  constructor(readonly code: "TEXT_STREAM_TERMINAL_MISSING" | "TEXT_COMPLETION_INCOMPLETE") {
    super(code === "TEXT_STREAM_TERMINAL_MISSING"
      ? "TEXT_STREAM_TERMINAL_MISSING: 模型响应缺少有效结束事件，已接收内容不能视为完整结果。"
      : "TEXT_COMPLETION_INCOMPLETE: 模型未正常完成输出，请检查输出长度限制或上游结束原因。");
    this.name = "TextCompletionError";
  }
}

export function assertTextCompletion(reason: string | undefined, allowTools = false) {
  if (reason === undefined || reason === "stop" || (allowTools && reason === "tool-calls")) return;
  throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
}
