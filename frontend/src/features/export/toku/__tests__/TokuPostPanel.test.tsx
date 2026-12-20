import "@testing-library/jest-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TokuPostPanel } from "../TokuPostPanel";
import { useToastStore } from "@/stores/toastStore";

const json = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body)));

type Handler = (url: string, init?: RequestInit) => Promise<Response>;

function stubFetch(handler: Handler) {
  const fn = vi.fn(handler);
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** /gemini-toku-post に送った本文 */
const lastTokuBody = (fn: ReturnType<typeof stubFetch>) => {
  const call = [...fn.mock.calls]
    .reverse()
    .find(([url]) => String(url).endsWith("/gemini-toku-post"));
  return JSON.parse(String(call?.[1]?.body)) as Record<string, unknown>;
};

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <TokuPostPanel />
    </QueryClientProvider>,
  );
}

const generateOk = (text = "ワシや！損切りせえ #FX #損切り", sources = []) =>
  json({ ok: true, text, sources });

describe("徳さん口調でX投稿パネル", () => {
  beforeEach(() => {
    useToastStore.setState({ items: [] });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("入力が空のあいだは生成できない", () => {
    renderPanel();
    expect(
      screen.getByRole("button", { name: "徳さん口調にする" }),
    ).toBeDisabled();
  });

  it("言い換え: 入力と辛口レベルを送り、生成結果を編集できる欄に出す", async () => {
    const fetchFn = stubFetch(() => generateOk());
    renderPanel();
    await userEvent.type(
      screen.getByLabelText("投稿したい内容"),
      "今日は損切りできなかった",
    );
    await userEvent.click(screen.getByRole("button", { name: /4 超激辛/ }));
    await userEvent.click(
      screen.getByRole("button", { name: "徳さん口調にする" }),
    );

    expect(await screen.findByLabelText("生成された投稿文")).toHaveValue(
      "ワシや！損切りせえ #FX #損切り",
    );
    expect(lastTokuBody(fetchFn)).toEqual({
      mode: "rewrite",
      text: "今日は損切りできなかった",
      level: 4,
      humor: false,
    });
    expect(screen.getByText(/辛口レベル: 超激辛/)).toBeInTheDocument();
  });

  it("「指示として扱う」をONにすると、考えを述べるモードで送る", async () => {
    const fetchFn = stubFetch(() => generateOk("ワシはな、知らんけど #FX"));
    renderPanel();
    await userEvent.click(
      screen.getByRole("checkbox", { name: /指示として扱う/ }),
    );
    await userEvent.type(
      screen.getByLabelText("徳さんに考えを言わせたいこと（指示）"),
      "今の日本の政府に物申して",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "徳さんの考えを投稿文にする" }),
    );

    await screen.findByLabelText("生成された投稿文");
    expect(lastTokuBody(fetchFn)).toMatchObject({
      mode: "research",
      text: "今の日本の政府に物申して",
    });
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("お笑いは「指示として扱う」がONのときだけ選べ、ONで送ると humor: true になる", async () => {
    const fetchFn = stubFetch(() =>
      generateOk("ワシはな、おにぎりロングや #FX"),
    );
    renderPanel();
    const humor = screen.getByRole("checkbox", { name: /お笑いを入れる/ });
    expect(humor).toBeDisabled();
    await userEvent.click(
      screen.getByRole("checkbox", { name: /指示として扱う/ }),
    );
    expect(humor).toBeEnabled();
    await userEvent.click(humor);
    await userEvent.type(
      screen.getByLabelText("徳さんに考えを言わせたいこと（指示）"),
      "お昼ごはん",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "徳さんの考えを投稿文にする" }),
    );
    await screen.findByLabelText("生成された投稿文");
    expect(lastTokuBody(fetchFn)).toMatchObject({
      mode: "research",
      humor: true,
    });
  });

  it("ランダムを選ぶと、引いたレベルで生成し、その名前を画面に出す", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const fetchFn = stubFetch(() => generateOk());
    renderPanel();
    await userEvent.type(screen.getByLabelText("投稿したい内容"), "テスト");
    await userEvent.click(screen.getByRole("button", { name: /ランダム/ }));
    await userEvent.click(
      screen.getByRole("button", { name: "徳さん口調にする" }),
    );

    await screen.findByLabelText("生成された投稿文");
    expect(lastTokuBody(fetchFn)).toMatchObject({ level: 5 });
    expect(screen.getByText(/辛口レベル: MAX/)).toBeInTheDocument();
  });

  it("編集した文をそのままXに投稿する", async () => {
    const fetchFn = stubFetch((url) => {
      if (url.endsWith("/gemini-toku-post")) return generateOk("元の文");
      if (url.endsWith("/x-post")) return json({ ok: true, jobId: "j1" });
      return json({ ok: true, status: "done" });
    });
    renderPanel();
    await userEvent.type(screen.getByLabelText("投稿したい内容"), "テスト");
    await userEvent.click(
      screen.getByRole("button", { name: "徳さん口調にする" }),
    );
    const box = await screen.findByLabelText("生成された投稿文");
    await userEvent.clear(box);
    await userEvent.type(box, "直した文 #FX");
    await userEvent.click(
      screen.getByRole("button", { name: "承認してXに投稿" }),
    );

    // 投稿の完了確認は0.7秒ごとの確認を挟むため、待ち時間を長めにする
    expect(
      await screen.findByText(
        /X への投稿が完了しました/,
        {},
        { timeout: 3000 },
      ),
    ).toBeInTheDocument();
    const post = fetchFn.mock.calls.find(([url]) =>
      String(url).endsWith("/x-post"),
    );
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      text: "直した文 #FX",
    });
  });

  it("Xの上限を超えたら、投稿できない", async () => {
    stubFetch(() => generateOk("あ".repeat(141)));
    renderPanel();
    await userEvent.type(screen.getByLabelText("投稿したい内容"), "テスト");
    await userEvent.click(
      screen.getByRole("button", { name: "徳さん口調にする" }),
    );
    await screen.findByLabelText("生成された投稿文");
    expect(screen.getByText(/超過しています/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "承認してXに投稿" }),
    ).toBeDisabled();
  });

  it("修正指示つきで再生成すると、前回の文と指示を送る", async () => {
    const fetchFn = stubFetch(() => generateOk("前回の文 #FX"));
    renderPanel();
    await userEvent.type(screen.getByLabelText("投稿したい内容"), "テスト");
    await userEvent.click(
      screen.getByRole("button", { name: "徳さん口調にする" }),
    );
    await screen.findByLabelText("生成された投稿文");
    await userEvent.click(
      screen.getByRole("button", { name: "却下・修正依頼" }),
    );
    await userEvent.type(screen.getByLabelText("修正指示"), "もっと短く");
    await userEvent.click(
      screen.getByRole("button", { name: "この指示で再生成" }),
    );

    await waitFor(() =>
      expect(lastTokuBody(fetchFn)).toMatchObject({
        revision: { previousText: "前回の文 #FX", instruction: "もっと短く" },
      }),
    );
  });

  it("syncServerに接続できなければ、起動を案内するエラーを出す", async () => {
    stubFetch(() => Promise.reject(new TypeError("failed")));
    renderPanel();
    await userEvent.type(screen.getByLabelText("投稿したい内容"), "テスト");
    await userEvent.click(
      screen.getByRole("button", { name: "徳さん口調にする" }),
    );
    await waitFor(() =>
      expect(useToastStore.getState().items[0]).toMatchObject({
        kind: "error",
      }),
    );
    expect(useToastStore.getState().items[0].message).toContain("make dev");
  });
});
