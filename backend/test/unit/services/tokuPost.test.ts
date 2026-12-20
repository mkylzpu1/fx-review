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
  it("トレードジョークは、指示モードでhumorがONのときだけ入る", () => {
    const base = { text: "お題", level: 2 as const };
    const on = buildTokuPostPrompt({ ...base, mode: "research", humor: true });
    const off = buildTokuPostPrompt({ ...base, mode: "research" });
    const w = buildTokuPostPrompt({ ...base, mode: "rewrite", humor: true });
    expect(on).toContain("トレードジョーク");
    expect(on).toContain("おにぎりロング");
    expect(off).not.toContain("トレードジョーク");
    expect(w).not.toContain("トレードジョーク");
  });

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

  it("指示モード: 入力をお題として扱い、徳さん自身の考えを言わせる。検索はしないので最新の事実を断定させない", () => {
    const p = buildTokuPostPrompt({
      mode: "research",
      text: "今の日本の政府に物申して",
      level: 3,
    });
    expect(p).toContain("今の日本の政府に物申して");
    expect(p).toContain("言い換えではなく");
    expect(p).toContain("徳さん自身の考え");
    expect(p).toContain("Web検索はできない");
    expect(p).toContain("断定しない");
    // 辛口レベルは徳さんのコメントの辛さに効く
    expect(p).toContain("辛口レベル: 激辛");
    expect(p).not.toContain("口調の荒さ");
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
  it("どのモードでも検索ツールを付けず、参照元は返さない", async () => {
    for (const mode of ["rewrite", "research"] as const) {
      const fetchFn = vi
        .fn()
        .mockResolvedValue(
          okResponse("  ワシやで #FX  ", [{ uri: "https://a" }]),
        );
      const r = await generateTokuPost({ mode, text: "x", level: 2 }, cfg, {
        fetchFn,
      });
      expect(r).toEqual({ text: "ワシやで #FX", sources: [] });
      const body = sentBody(fetchFn);
      expect(body.tools).toBeUndefined();
      expect(body.generationConfig.temperature).toBe(0.9);
      expect((fetchFn.mock.calls[0] as [string])[0]).toContain(
        "models/gemini-test:",
      );
    }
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
      input: {
        mode: "rewrite",
        text: "文",
        level: 3,
        humor: false,
        revision: undefined,
      },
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
