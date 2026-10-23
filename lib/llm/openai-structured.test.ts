import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { PROMPT_IDS, renderPrompt } from "@/lib/prompts";
import { characterAnalysisSchema } from "@/lib/prompts/schemas";
import {
  buildStructuredResponseFormat,
  requestOpenAiStructured,
} from "./openai-structured";
import { StructuredOutputError } from "./structured-output";

const schema = z.object({ value: z.number() }).strict();

describe("OpenAI structured requests", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("builds native strict JSON Schema only when requested", () => {
    expect(
      buildStructuredResponseFormat({
        mode: "json_object",
        schema,
        name: "sample",
      }),
    ).toEqual({ type: "json_object" });

    const native = buildStructuredResponseFormat({
      mode: "json_schema",
      schema,
      name: "sample schema",
    });
    expect(native.type).toBe("json_schema");
    if (native.type === "json_schema") {
      expect(native.json_schema.name).toBe("sample_schema");
      expect(native.json_schema.strict).toBe(true);
      expect(native.json_schema.schema).toMatchObject({
        type: "object",
        required: ["value"],
        additionalProperties: false,
      });
    }

    const optionalNative = buildStructuredResponseFormat({
      mode: "json_schema",
      schema: z
        .object({ value: z.number(), note: z.string().nullable().optional() })
        .strict(),
      name: "optional schema",
    });
    expect(optionalNative.type).toBe("json_schema");
    if (optionalNative.type === "json_schema")
      expect(optionalNative.json_schema.schema).toMatchObject({
        required: ["value", "note"],
        additionalProperties: false,
      });

    expect(
      buildStructuredResponseFormat({
        mode: "json_schema",
        schema: characterAnalysisSchema,
        name: "dynamic profile schema",
      }),
    ).toEqual({ type: "json_object" });
  });

  it("sends separate system and user messages and returns a trace", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "response-1",
          choices: [{ message: { content: '{"value":7}' } }],
          usage: {
            prompt_tokens: 12,
            completion_tokens: 4,
            total_tokens: 16,
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const prompt = renderPrompt({
      id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
      variables: {
        source_text: "source",
        character_library: "[]",
      },
    });

    const result = await requestOpenAiStructured({
      baseUrl: "https://provider.test/v1",
      apiKeys: ["test-key"],
      model: "test-model",
      prompt,
      schema,
    });

    const requestBody = JSON.parse(
      String(fetchMock.mock.calls[0][1]?.body),
    ) as {
      messages: Array<{ role: string; content: string }>;
      response_format: { type: string };
      stream: boolean;
      stream_options: { include_usage: boolean };
    };
    expect(requestBody.messages.map((message) => message.role)).toEqual([
      "system",
      "user",
    ]);
    expect(requestBody.messages[0].content).toContain("casting_director");
    expect(requestBody.response_format.type).toBe("json_object");
    expect(requestBody.stream).toBe(true);
    expect(requestBody.stream_options).toEqual({ include_usage: true });
    expect(result.trace).toMatchObject({
      promptId: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
      agentId: "casting_director",
      model: "test-model",
      correctionAttempts: 0,
      repaired: false,
      tokenUsage: {
        inputTokens: 12,
        outputTokens: 4,
        totalTokens: 16,
      },
      characterUsage: { inputCharacters: expect.any(Number), outputCharacters: expect.any(Number), totalCharacters: expect.any(Number) },
      requestCount: 1,
    });
    expect(result.trace.outputHash).toHaveLength(64);
  });

  it("keeps a safe token and output-hash trace when model output fails JSON validation", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse("plain text that is not JSON", {
        prompt_tokens: 25,
        completion_tokens: 7,
        total_tokens: 32,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    let failure: unknown;
    try {
      await requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["test-key"],
        model: "test-model",
        channelId: "channel-1",
        prompt: renderPrompt({
          id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
          variables: { source_text: "source", character_library: "[]" },
        }),
        schema,
        stream: false,
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(StructuredOutputError);
    expect(failure).toMatchObject({
      code: "STRUCTURED_SCHEMA_INVALID",
      executionTrace: {
        model: "test-model",
        channelId: "channel-1",
        correctionAttempts: 0,
        tokenUsage: { inputTokens: 25, outputTokens: 7, totalTokens: 32 },
      },
    });
    expect((failure as StructuredOutputError).executionTrace?.outputHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify((failure as StructuredOutputError).executionTrace)).not.toContain(
      "plain text that is not JSON",
    );
  });

  it("supports non-streaming structured responses", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse('{"value":8}'));
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestOpenAiStructured({
      baseUrl: "https://provider.test/v1",
      apiKeys: ["test-key"],
      model: "test-model",
      prompt: renderPrompt({
        id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
        variables: { source_text: "source", character_library: "[]" },
      }),
      schema,
      stream: false,
    });

    const requestBody = JSON.parse(
      String(fetchMock.mock.calls[0][1]?.body),
    ) as Record<string, unknown>;
    expect(requestBody.stream).toBe(false);
    expect(requestBody).not.toHaveProperty("stream_options");
    expect(result.data).toEqual({ value: 8 });
  });

  it("stops when a provider terminates the response body", async () => {
    const terminated = {
      status: 200,
      ok: true,
      headers: new Headers({ "content-type": "application/json" }),
      text: vi.fn().mockRejectedValue(new TypeError("terminated")),
    } as unknown as Response;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(terminated)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"value":9}' } }],
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["test-key"],
        model: "test-model",
        prompt: renderPrompt({
          id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
          variables: { source_text: "source", character_library: "[]" },
        }),
        schema,
      }),
    ).rejects.toThrow(/attempts=1/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry an empty structured response payload", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: {} }] }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(jsonResponse('{"value":9}'));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["test-key"],
        model: "test-model",
        prompt: renderPrompt({
          id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
          variables: { source_text: "source", character_library: "[]" },
        }),
        schema,
      }),
    ).rejects.toThrow(/attempts=1/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports an empty payload at the response stage", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: {} }] }), {
        status: 200,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["test-key"],
        model: "test-model",
        prompt: renderPrompt({
          id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
          variables: { source_text: "source", character_library: "[]" },
        }),
        schema,
      }),
    ).rejects.toThrow(
      /STRUCTURED_PROVIDER_TRANSPORT_FAILED:stage=response_payload;attempts=1;.*reason=empty structured response content;causeCode=STRUCTURED_PROVIDER_TEXT_MISSING/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports the failed transport stage and timeout without retrying", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers({ "content-type": "application/json" }),
      text: vi.fn().mockRejectedValue(
        Object.assign(new TypeError("terminated"), {
          cause: Object.assign(new Error("socket closed"), {
            code: "UND_ERR_SOCKET",
          }),
        }),
      ),
    } as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    const result = requestOpenAiStructured({
      baseUrl: "https://provider.test/v1",
      apiKeys: ["test-key"],
      model: "test-model",
      prompt: renderPrompt({
        id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
        variables: { source_text: "source", character_library: "[]" },
      }),
      schema,
      timeoutMs: 600_000,
    });

    await expect(result).rejects.toThrow(
      /STRUCTURED_PROVIDER_TRANSPORT_FAILED:stage=response_body;attempts=1;timeoutMs=600000;.*reason=terminated;causeCode=UND_ERR_SOCKET/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("honors a bounded transport retry policy for interrupted connections", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers({ "content-type": "application/json" }),
      text: vi.fn().mockRejectedValue(new TypeError("terminated")),
    } as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["test-key"],
        model: "test-model",
        prompt: renderPrompt({
          id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
          variables: { source_text: "source", character_library: "[]" },
        }),
        schema,
        maxTransportAttempts: 2,
      }),
    ).rejects.toThrow(/attempts=2/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps an explicitly terminated event-stream result when the socket closes", async () => {
    const encoder = new TextEncoder();
    let readCount = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (readCount === 0) {
          readCount += 1;
          controller.enqueue(
            encoder.encode(
              [
                'data: {"choices":[{"delta":{"content":"{\\"value\\":11}"}}]}',
                "",
                "data: [DONE]",
                "",
              ].join("\n"),
            ),
          );
          return;
        }
        controller.error(
          Object.assign(new TypeError("terminated"), { code: "ECONNRESET" }),
        );
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      ),
    );

    const result = await requestOpenAiStructured({
      baseUrl: "https://provider.test/v1",
      apiKeys: ["test-key"],
      model: "test-model",
      prompt: renderPrompt({
        id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
        variables: { source_text: "source", character_library: "[]" },
      }),
      schema,
    });

    expect(result.data).toEqual({ value: 11 });
  });

  it("assembles structured JSON and usage from an event stream", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        [
          'data: {"choices":[{"delta":{"content":"{\\"value\\":"}}]}',
          'data: {"choices":[{"delta":{"content":"7}"}}]}',
          'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":4,"total_tokens":16}}',
          "data: [DONE]",
          "",
        ].join("\n\n"),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const prompt = renderPrompt({
      id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
      variables: { source_text: "source", character_library: "[]" },
    });

    const result = await requestOpenAiStructured({
      baseUrl: "https://provider.test/v1",
      apiKeys: ["test-key"],
      model: "test-model",
      prompt,
      schema,
    });

    expect(result.data).toEqual({ value: 7 });
    expect(result.trace.tokenUsage).toEqual({
      inputTokens: 12,
      outputTokens: 4,
      totalTokens: 16,
    });
  });

  it("forwards structured response deltas while preserving final validation", async () => {
    const outputStarts = vi.fn();
    const deltas: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          [
            'data: {"choices":[{"delta":{"content":"{\\"value\\":"}}]}',
            'data: {"choices":[{"delta":{"content":"7}"}}]}',
            "data: [DONE]",
            "",
          ].join("\n\n"),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        ),
      ),
    );

    const result = await requestOpenAiStructured({
      baseUrl: "https://provider.test/v1",
      apiKeys: ["test-key"],
      model: "test-model",
      prompt: renderPrompt({
        id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
        variables: { source_text: "source", character_library: "[]" },
      }),
      schema,
      onOutputStart: outputStarts,
      onTextDelta: (delta) => deltas.push(delta),
    });

    expect(outputStarts).toHaveBeenCalledTimes(1);
    expect(deltas).toEqual(['{"value":', "7}"]);
    expect(result.data).toEqual({ value: 7 });
  });

  it("attaches owned visual references to the first user message", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse('{"value":7}'),
    );
    vi.stubGlobal("fetch", fetchMock);
    const prompt = renderPrompt({
      id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
      variables: { source_text: "source", character_library: "[]" },
    });

    await requestOpenAiStructured({
      baseUrl: "https://provider.test/v1",
      apiKeys: ["test-key"],
      model: "vision-model",
      prompt,
      schema,
      imageUrls: ["https://media.test/reference.png"],
    });

    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      messages: Array<{ role: string; content: unknown }>;
    };
    expect(body.messages[0].content).toEqual(expect.any(String));
    expect(body.messages[1].content).toEqual([
      { type: "text", text: prompt.text },
      {
        type: "image_url",
        image_url: { url: "https://media.test/reference.png" },
      },
    ]);
  });

  it("returns the first semantic validation failure without correction", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse('{"value":1}', {
          prompt_tokens: 10,
          completion_tokens: 2,
          total_tokens: 12,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse('{"value":2}', {
          input_tokens: 14,
          output_tokens: 3,
          total_tokens: 17,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const prompt = renderPrompt({
      id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
      variables: { source_text: "source", character_library: "[]" },
    });

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["first-key", "second-key"],
        model: "test-model",
        prompt,
        schema,
        validate: (data) =>
          data.value === 2
            ? []
            : [{ code: "VALUE_INVALID", path: "value", message: "must be 2" }],
      }),
    ).rejects.toMatchObject({ code: "STRUCTURED_SEMANTIC_INVALID" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const call of fetchMock.mock.calls) {
      const headers = call[1]?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer first-key");
    }
  });

  it("does not rotate API keys after semantic correction is exhausted", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => jsonResponse('{"value":1}'));
    vi.stubGlobal("fetch", fetchMock);
    const prompt = renderPrompt({
      id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
      variables: { source_text: "source", character_library: "[]" },
    });

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["first-key", "second-key"],
        model: "test-model",
        prompt,
        schema,
        validate: () => [
          { code: "VALUE_INVALID", path: "value", message: "always invalid" },
        ],
      }),
    ).rejects.toMatchObject({ code: "STRUCTURED_SEMANTIC_INVALID" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const call of fetchMock.mock.calls) {
      const headers = call[1]?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer first-key");
    }
  });

  it("uses the correction budget rendered from the agent contract", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => jsonResponse('{"value":1}'));
    vi.stubGlobal("fetch", fetchMock);
    const prompt = {
      ...renderPrompt({
        id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
        variables: { source_text: "source", character_library: "[]" },
      }),
      maxSemanticCorrections: 0,
    };

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["first-key", "second-key"],
        model: "test-model",
        prompt,
        schema,
        validate: () => [
          { code: "VALUE_INVALID", path: "value", message: "always invalid" },
        ],
      }),
    ).rejects.toMatchObject({ code: "STRUCTURED_SEMANTIC_INVALID" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not rotate API keys for provider failures", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "unauthorized" }), {
          status: 401,
        }),
      )
      .mockResolvedValueOnce(jsonResponse('{"value":7}'));
    vi.stubGlobal("fetch", fetchMock);
    const prompt = renderPrompt({
      id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
      variables: { source_text: "source", character_library: "[]" },
    });

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["bad-key", "good-key"],
        model: "test-model",
        prompt,
        schema,
      }),
    ).rejects.toThrow("STRUCTURED_PROVIDER_FAILED:401:unauthorized");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      (fetchMock.mock.calls[0][1]?.headers as Record<string, string>)
        .Authorization,
    ).toBe("Bearer bad-key");
  });

  it("reports provider timeouts with the configured duration", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockRejectedValue(
          new DOMException(
            "The operation was aborted due to timeout",
            "TimeoutError",
          ),
        ),
    );
    const prompt = renderPrompt({
      id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
      variables: { source_text: "source", character_library: "[]" },
    });

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["test-key"],
        model: "test-model",
        prompt,
        schema,
        timeoutMs: 600_000,
      }),
    ).rejects.toThrow(
      "STRUCTURED_PROVIDER_TIMEOUT:stage=request;timeoutMs=600000",
    );
  });

  it("reports a stream read timeout with the configured duration", async () => {
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(
            new DOMException(
              "The operation was aborted due to timeout",
              "TimeoutError",
            ),
          );
        },
      }),
    );
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(response));
    const prompt = renderPrompt({
      id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
      variables: { source_text: "source", character_library: "[]" },
    });

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["test-key"],
        model: "test-model",
        prompt,
        schema,
        timeoutMs: 600_000,
      }),
    ).rejects.toThrow(
      "STRUCTURED_PROVIDER_TIMEOUT:stage=response_body;timeoutMs=600000",
    );
  });

  it("stores a concise message for an HTML gateway timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          "<!DOCTYPE html><html><head><title>524: A timeout occurred</title></head></html>",
          { status: 524 },
        ),
      ),
    );
    const prompt = renderPrompt({
      id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
      variables: { source_text: "source", character_library: "[]" },
    });

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["test-key"],
        model: "test-model",
        prompt,
        schema,
      }),
    ).rejects.toThrow(
      "STRUCTURED_PROVIDER_FAILED:524:Provider gateway timeout",
    );
  });

  it("does not issue a correction request after semantic validation fails", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse('{"value":1}'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "temporary provider failure" }), {
          status: 503,
        }),
      )
      .mockResolvedValueOnce(jsonResponse('{"value":1}'));
    vi.stubGlobal("fetch", fetchMock);
    const prompt = renderPrompt({
      id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS,
      variables: { source_text: "source", character_library: "[]" },
    });

    await expect(
      requestOpenAiStructured({
        baseUrl: "https://provider.test/v1",
        apiKeys: ["first-key", "second-key"],
        model: "test-model",
        prompt,
        schema,
        validate: () => [
          { code: "VALUE_INVALID", path: "value", message: "always invalid" },
        ],
      }),
    ).rejects.toMatchObject({ code: "STRUCTURED_SEMANTIC_INVALID" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      fetchMock.mock.calls.map(
        (call) =>
          (call[1]?.headers as Record<string, string>).Authorization,
      ),
    ).toEqual(["Bearer first-key"]);
  });
});

function jsonResponse(
  content: string,
  usage?: Record<string, number>,
) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      ...(usage ? { usage } : {}),
    }),
    { status: 200 },
  );
}
