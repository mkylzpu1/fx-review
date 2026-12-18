import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_SEARCH_MODEL,
  GeminiRequestFailed,
  buildGeminiUserText,
  cleanGeneratedText,
  generateX100Post,
  loadGeminiConfig,
} from "../../../src/services/gemini/geminiX100";

const cfg = { apiKey: "key-secret", model: "gemini-2.5-flash" };

function okResponse(text: string) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] } }],
    }),
  );
}

describe("loadGeminiConfig", () => {
  it("GEMINI_API_KEYがあれば読み、GEMINI_MODELが無ければ既定値", () => {
    expect(loadGeminiConfig({ GEMINI_API_KEY: "k" })).toEqual({
      apiKey: "k",
      model: DEFAULT_GEMINI_MODEL,
      searchModel: DEFAULT_GEMINI_SEARCH_MODEL,
    });
  });
  it("GEMINI_MODELを指定すればそれを使う", () => {
    expect(
      loadGeminiConfig({ GEMINI_API_KEY: "k", GEMINI_MODEL: "gemini-x" }),
    ).toEqual({
      apiKey: "k",
      model: "gemini-x",
      searchModel: DEFAULT_GEMINI_SEARCH_MODEL,
    });
  });
  it("GEMINI_SEARCH_MODELを指定すれば、検索つき生成にそれを使う", () => {
    expect(
      loadGeminiConfig({ GEMINI_API_KEY: "k", GEMINI_SEARCH_MODEL: "gemini-s" })
        ?.searchModel,
    ).toBe("gemini-s");
  });
  it("APIキーが無ければnull", () => {
    expect(loadGeminiConfig({})).toBeNull();
    expect(loadGeminiConfig({ GEMINI_API_KEY: "  " })).toBeNull();
  });
});

describe("buildGeminiUserText", () => {
  it("修正指示が無ければ指示書＋CSVそのまま", () => {
    expect(buildGeminiUserText({ promptAndCsv: "PROMPT" })).toBe("PROMPT");
  });
  it("修正指示があれば、前回結果と指示を添える", () => {
    const text = buildGeminiUserText({
      promptAndCsv: "PROMPT",
      revision: { previousText: "前回の文", instruction: "もっと短く" },
    });
    expect(text).toContain("PROMPT");
    expect(text).toContain("前回の文");
    expect(text).toContain("もっと短く");
  });
});

describe("cleanGeneratedText", () => {
  it("前後の空白・コードフェンス・囲み引用符を落とす", () => {
    expect(cleanGeneratedText("  hello  ")).toBe("hello");
    expect(cleanGeneratedText("```\nhello\n```")).toBe("hello");
    expect(cleanGeneratedText('"hello"')).toBe("hello");
    expect(cleanGeneratedText("「hello」")).toBe("hello");
  });
});

describe("generateX100Post", () => {
  it("候補の最初のテキストを整形して返す", async () => {
    const fetchFn = vi.fn().mockResolvedValue(okResponse("  投稿文だよ  "));
    const text = await generateX100Post({ promptAndCsv: "PROMPT" }, cfg, {
      fetchFn,
    });
    expect(text).toBe("投稿文だよ");

    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=key-secret",
    );
    const body = JSON.parse(init.body as string) as {
      contents: { parts: { text: string }[] }[];
    };
    expect(body.contents[0].parts[0].text).toBe("PROMPT");
  });

  it("鍵が使えない（401/403）・レート制限（429）・障害（5xx）・接続失敗を、分かる文面で返す。鍵は文面に出さない", async () => {
    const run = (res: Response | Error) =>
      generateX100Post({ promptAndCsv: "PROMPT" }, cfg, {
        fetchFn: vi.fn().mockImplementation(async () => {
          if (res instanceof Error) throw res;
          return res;
        }),
      }).catch((e: Error) => e);

    const e401 = await run(new Response("{}", { status: 401 }));
    expect(e401).toBeInstanceOf(GeminiRequestFailed);
    expect((e401 as Error).message).toContain("鍵");

    const e429 = await run(new Response("{}", { status: 429 }));
    expect((e429 as Error).message).toContain("レート制限");

    const e500 = await run(
      new Response(JSON.stringify({ error: { message: "boom" } }), {
        status: 500,
      }),
    );
    expect((e500 as Error).message).toContain("障害");

    const eNet = await run(new Error("net"));
    expect((eNet as Error).message).toContain("接続できません");

    for (const e of [e401, e429, e500, eNet])
      expect((e as Error).message).not.toContain("key-secret");
  });

  it("ブロックされた・候補が無いときはエラー", async () => {
    const blocked = new Response(
      JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } }),
    );
    await expect(
      generateX100Post({ promptAndCsv: "PROMPT" }, cfg, {
        fetchFn: vi.fn().mockResolvedValue(blocked),
      }),
    ).rejects.toThrow("SAFETY");

    const empty = new Response(JSON.stringify({ candidates: [] }));
    await expect(
      generateX100Post({ promptAndCsv: "PROMPT" }, cfg, {
        fetchFn: vi.fn().mockResolvedValue(empty),
      }),
    ).rejects.toThrow(GeminiRequestFailed);
  });

  it("却下→修正指示のときは、前回結果と指示を本文に含めて送る", async () => {
    const fetchFn = vi.fn().mockResolvedValue(okResponse("修正後の文"));
    await generateX100Post(
      {
        promptAndCsv: "PROMPT",
        revision: { previousText: "前回の文", instruction: "もっと短く" },
      },
      cfg,
      { fetchFn },
    );
    const [, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as {
      contents: { parts: { text: string }[] }[];
    };
    expect(body.contents[0].parts[0].text).toContain("前回の文");
    expect(body.contents[0].parts[0].text).toContain("もっと短く");
  });
});
