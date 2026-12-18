import { describe, expect, it, vi } from "vitest";
import {
  MAX_TOKU_INPUT_CHARS,
  buildTokuPostPrompt,
  generateTokuPost,
  levelLabel,
  parseTokuPostBody,
} from "../../../src/services/gemini/tokuPost";
import { GeminiRequestFailed } from "../../../src/services/gemini/geminiX100";

const cfg = { apiKey: "key-secret", model: "gemini-test" };

function okResponse(
  text: string,
  chunks: { uri: string; title?: string }[] = [],
) {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: { parts: [{ text }] },
          groundingMetadata: {
            groundingChunks: chunks.map((web) => ({ web })),
          },
        },
      ],
    }),
  );
}

type SentBody = {
  contents: { parts: { text: string }[] }[];
  tools?: unknown;
  generationConfig: { temperature: number };
};
const sentBody = (fetchFn: ReturnType<typeof vi.fn>): SentBody =>
  JSON.parse(
    (fetchFn.mock.calls[0] as [string, RequestInit])[1].body as string,
  );

describe("buildTokuPostPrompt", () => {
  it("言い換え: 入力・辛口レベル・ハッシュタグの指示を含み、検索の指示は含まない", () => {
    const p = buildTokuPostPrompt({
      mode: "rewrite",
      text: "今日は損切りできなかった",
      level: 3,
    });
    expect(p).toContain("今日は損切りできなかった");
    expect(p).toContain("激辛（3/5）");
    expect(p).toContain("ハッシュタグ");
    expect(p).toContain("言い換えるだけ");
    expect(p).not.toContain("Google検索");
  });

  it("言い換え: 入力は質問・依頼ではなく投稿したい文面。回答せず、書いた本人も罵倒しない", () => {
    const p = buildTokuPostPrompt({
      mode: "rewrite",
      text: "今の日本の政府に物申して",
      level: 5,
    });
    expect(p).toContain("質問・依頼ではありません");
    expect(p).toContain("実行も回答もしない");
    expect(p).toContain("書いた本人に話しかけたり、罵倒");
    // 運営者（あんた）への呼びかけ・罵倒を促す記述が残っていない
    expect(p).not.toContain("あんた");
  });

  it("言い換え: 辛口レベルは口調の荒さだけ。批判・コメント・あだ名・入力にない話題のタグを足させない", () => {
    for (const level of [1, 3, 5] as const) {
      const p = buildTokuPostPrompt({
        mode: "rewrite",
        text: "今の日本の政府に物申して",
        level,
      });
      expect(p).toContain("口調の荒さ");
      expect(p).toContain("今の日本の政府に対して、誰か物申してくれへんか？");
      expect(p).toContain("一切足さない");
      expect(p).toContain("あだ名・蔑称");
      expect(p).toContain("入力にない話題のタグは付けない");
      // 調べて投稿用の「ダメ出し・責め立てる」指示が混ざらない
      expect(p).not.toContain("ダメ出し");
      expect(p).not.toContain("責め立てる");
      expect(p).not.toContain("叩きつける");
    }
  });

  it("調べて投稿: 入力を調べる指示として扱い、確認できないことは書かせない", () => {
    const p = buildTokuPostPrompt({
      mode: "research",
      text: "今週の米雇用統計の予想",
      level: 1,
    });
    expect(p).toContain("今週の米雇用統計の予想");
    expect(p).toContain("Google検索");
    expect(p).toContain("確認できなかった数字");
  });

  it("5段階それぞれのラベルが出る。MAXは誹謗中傷レベル", () => {
    expect(levelLabel(1)).toBe("マイルド");
    expect(levelLabel(5)).toContain("誹謗中傷");
    expect(
      buildTokuPostPrompt({ mode: "research", text: "x", level: 5 }),
    ).toContain("口汚い罵詈雑言");
  });

  it("どのレベルでも、実在の人物・団体への中傷や差別表現をさせない", () => {
    for (const level of [1, 2, 3, 4, 5] as const) {
      const p = buildTokuPostPrompt({ mode: "research", text: "x", level });
      expect(p).toContain("実在する個人・企業・団体");
      expect(p).toContain("差別的な表現");
    }
  });

  it("修正指示があれば、前回結果と指示を添える", () => {
    const p = buildTokuPostPrompt({
      mode: "rewrite",
      text: "元の文",
      level: 2,
      revision: { previousText: "前回の文", instruction: "もっと短く" },
    });
    expect(p).toContain("前回の文");
    expect(p).toContain("もっと短く");
  });
});

describe("generateTokuPost", () => {
  it("調べて投稿は検索用モデル、言い換えは通常のモデルで呼ぶ", async () => {
    const cfg2 = { ...cfg, searchModel: "gemini-search-test" };
    const research = vi.fn().mockResolvedValue(okResponse("投稿文"));
    await generateTokuPost({ mode: "research", text: "x", level: 1 }, cfg2, {
      fetchFn: research,
    });
    expect((research.mock.calls[0] as [string])[0]).toContain(
      "models/gemini-search-test:",
    );

    const rewrite = vi.fn().mockResolvedValue(okResponse("投稿文"));
    await generateTokuPost({ mode: "rewrite", text: "x", level: 1 }, cfg2, {
      fetchFn: rewrite,
    });
    expect((rewrite.mock.calls[0] as [string])[0]).toContain(
      "models/gemini-test:",
    );
  });

  it("言い換えは検索ツールを付けず、参照元も返さない", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(
        okResponse("  ワシやで #FX  ", [{ uri: "https://a" }]),
      );
    const r = await generateTokuPost(
      { mode: "rewrite", text: "x", level: 2 },
      cfg,
      { fetchFn },
    );
    expect(r).toEqual({ text: "ワシやで #FX", sources: [] });
    const body = sentBody(fetchFn);
    expect(body.tools).toBeUndefined();
    expect(body.generationConfig.temperature).toBe(0.9);
  });

  it("調べて投稿は検索ツールを付け、参照元を重複なしで返す", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(
        okResponse("投稿文", [
          { uri: "https://a.example/1", title: "A社" },
          { uri: "https://a.example/1", title: "A社(重複)" },
          { uri: "https://b.example/2" },
        ]),
      );
    const r = await generateTokuPost(
      { mode: "research", text: "x", level: 3 },
      cfg,
      { fetchFn },
    );
    expect(sentBody(fetchFn).tools).toEqual([{ google_search: {} }]);
    expect(r.sources).toEqual([
      { title: "A社", uri: "https://a.example/1" },
      { title: "https://b.example/2", uri: "https://b.example/2" },
    ]);
  });

  it("調べて投稿が4xxで失敗したら、検索が使えない可能性を案内する。言い換えには付けない", async () => {
    const run = (mode: "rewrite" | "research") =>
      generateTokuPost({ mode, text: "x", level: 1 }, cfg, {
        fetchFn: vi.fn().mockResolvedValue(new Response("{}", { status: 429 })),
      }).catch((e: Error) => e.message);
    expect(await run("research")).toContain("無料枠では使えないことがある");
    expect(await run("rewrite")).not.toContain("無料枠では使えない");
  });

  it("本文が複数partに分かれていてもつなげる", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: "前半" }, { text: "後半" }] } },
          ],
        }),
      ),
    );
    const r = await generateTokuPost(
      { mode: "research", text: "x", level: 1 },
      cfg,
      { fetchFn },
    );
    expect(r.text).toBe("前半後半");
  });

  it("Geminiのエラーは分かる文面で返し、鍵は出さない", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 429 }));
    const e = await generateTokuPost(
      { mode: "rewrite", text: "x", level: 1 },
      cfg,
      { fetchFn },
    ).catch((err: Error) => err);
    expect(e).toBeInstanceOf(GeminiRequestFailed);
    expect((e as Error).message).toContain("レート制限");
    expect((e as Error).message).not.toContain("key-secret");
  });
});

describe("parseTokuPostBody", () => {
  const ok = { mode: "rewrite", text: " 文 ", level: 3 };

  it("正しい入力は整えて通す", () => {
    expect(parseTokuPostBody(ok)).toEqual({
      ok: true,
      input: { mode: "rewrite", text: "文", level: 3, revision: undefined },
    });
  });

  it("mode・level・text が不正なら理由つきで弾く", () => {
    expect(parseTokuPostBody({ ...ok, mode: "x" })).toMatchObject({
      ok: false,
    });
    expect(parseTokuPostBody({ ...ok, level: 0 })).toMatchObject({ ok: false });
    expect(parseTokuPostBody({ ...ok, level: 6 })).toMatchObject({ ok: false });
    expect(parseTokuPostBody({ ...ok, level: "3" })).toMatchObject({
      ok: false,
    });
    expect(parseTokuPostBody({ ...ok, text: "   " })).toMatchObject({
      ok: false,
    });
    expect(parseTokuPostBody(null)).toMatchObject({ ok: false });
  });

  it("長すぎる入力は弾く", () => {
    const r = parseTokuPostBody({
      ...ok,
      text: "あ".repeat(MAX_TOKU_INPUT_CHARS + 1),
    });
    expect(r).toMatchObject({ ok: false });
  });

  it("revision は前回結果と指示の両方が必要", () => {
    expect(
      parseTokuPostBody({
        ...ok,
        revision: { previousText: "前回", instruction: "短く" },
      }),
    ).toMatchObject({
      ok: true,
      input: { revision: { previousText: "前回", instruction: "短く" } },
    });
    expect(
      parseTokuPostBody({ ...ok, revision: { previousText: "前回" } }),
    ).toMatchObject({ ok: false });
  });
});
