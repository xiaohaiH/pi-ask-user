import assert from "node:assert/strict";
import { test } from "node:test";
import { createAskService, type AskContext, type AskRequest } from "../src/dialog.ts";

const question: AskRequest = { question: "请选择", mode: "select", options: ["A", "B"] };
function mock(answers: (string | undefined)[] = []) {
  const calls: { method: string; title: string; choices?: string[] }[] = [];
  const ctx: AskContext = {
    hasUI: true,
    ui: {
      async select(title, choices) { calls.push({ method: "select", title, choices }); return answers.shift(); },
      async input(title) { calls.push({ method: "input", title }); return answers.shift(); },
    },
  };
  return { ctx, calls };
}

test("选择答案通过结构化结果返回", async () => {
  const { ctx } = mock(["B"]);
  assert.deepEqual(await createAskService().ask("s", question, ctx), { status: "answered", selection: "B" });
});

test("自定义输入后可填写补充说明", async () => {
  const { ctx, calls } = mock(["其他, 自定义输入", "我的方案", "我的说明"]);
  assert.deepEqual(await createAskService().ask("s", { ...question, allowCustom: true, askComment: true }, ctx), {
    status: "answered", text: "我的方案", comment: "我的说明",
  });
  assert.deepEqual(calls.map(call => call.method), ["select", "input", "input"]);
});

test("普通选项也可以补充文字", async () => {
  const { ctx } = mock(["A", "补充"]);
  assert.deepEqual(await createAskService().ask("s", { ...question, askComment: true }, ctx), { status: "answered", selection: "A", comment: "补充" });
});

test("确认、拒绝、取消互不混淆", async () => {
  for (const [value, expected] of [
    ["是, 确认", { status: "answered", confirmed: true }],
    ["否, 不同意", { status: "answered", confirmed: false }],
    [undefined, { status: "cancelled" }],
  ] as const) {
    const { ctx } = mock([value]);
    assert.deepEqual(await createAskService().ask("s", { question: "允许吗?", mode: "confirm" }, ctx), expected);
  }
});

test("文本保持原样, 空字符串不是取消", async () => {
  for (const text of ["", "  路径 C:\\测试  ", "第一行\n第二行"]) {
    const { ctx } = mock([text]);
    assert.deepEqual(await createAskService().ask("s", { question: "内容", mode: "input" }, ctx), { status: "answered", text });
  }
});

test("选择或自定义正文取消不返回部分答案", async () => {
  for (const answers of [[undefined], ["其他, 自定义输入", undefined]]) {
    const { ctx } = mock(answers);
    assert.deepEqual(await createAskService().ask("s", { ...question, allowCustom: true, askComment: true }, ctx), { status: "cancelled" });
  }
});

test("补充说明按 Esc 或空回车提交已有答案", async () => {
  for (const comment of [undefined, ""]) {
    for (const [request, answers, expected] of [
      [question, ["A", comment], { selection: "A" }],
      [{ question: "确认?", mode: "confirm" }, ["否, 不同意", comment], { confirmed: false }],
      [{ ...question, allowCustom: true }, ["其他, 自定义输入", "自定义正文", comment], { text: "自定义正文" }],
      [{ question: "输入", mode: "input" }, ["正文", comment], { text: "正文" }],
    ] as [AskRequest, (string | undefined)[], object][]) {
      const { ctx } = mock(answers);
      assert.deepEqual(await createAskService().ask("s", { ...request, askComment: true }, ctx), {
        status: "answered", ...expected, ...(comment === undefined ? {} : { comment }),
      });
    }
  }
});

test("纯文本正文按 Esc 仍取消", async () => {
  const { ctx } = mock([undefined]);
  assert.deepEqual(await createAskService().ask("s", { question: "输入", mode: "input", askComment: true }, ctx), { status: "cancelled" });
});

test("各界面获得剩余时间, 不重置总预算", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const timeouts: (number | undefined)[] = [];
  const ctx: AskContext = {
    hasUI: true,
    ui: {
      async select(_title, _choices, opts) {
        timeouts.push(opts?.timeout);
        now = 600;
        return "其他, 自定义输入";
      },
      async input(_title, _placeholder, opts) {
        timeouts.push(opts?.timeout);
        now += 150;
        return "正文";
      },
    },
  };
  const result = await createAskService().ask("s", { ...question, allowCustom: true, askComment: true, timeoutMs: 10000 }, ctx);
  assert.equal(result.status, "answered");
  assert.deepEqual(timeouts, [10000, 9400, 9250]);
});

test("补充说明超时或外部中断不提交已有选项", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  for (const abort of [false, true]) {
    now = 0;
    const controller = new AbortController();
    const { ctx } = mock(["A"]);
    ctx.ui.input = async () => {
      if (abort) controller.abort();
      else now = 10000;
      return undefined;
    };
    assert.deepEqual(await createAskService().ask("s", { ...question, askComment: true, timeoutMs: 10000 }, ctx, controller.signal), {
      status: abort ? "aborted" : "timed_out",
    });
  }
});

test("无交互界面时不调用界面", async () => {
  const { ctx, calls } = mock();
  ctx.hasUI = false;
  assert.equal((await createAskService().ask("s", question, ctx)).status, "unavailable");
  assert.equal(calls.length, 0);
});

test("非法输入在展示界面前被拒绝", async () => {
  const invalid: AskRequest[] = [
    { ...question, question: " " },
    { ...question, options: [] },
    { ...question, options: ["A", " A "] },
    { ...question, options: [" "] },
    { ...question, options: Array.from({ length: 21 }, (_, i) => String(i)) },
    { ...question, options: ["其他, 自定义输入"], allowCustom: true },
    { ...question, timeoutMs: 0 },
    { ...question, timeoutMs: 1800001 },
    { ...question, timeoutMs: NaN },
    { ...question, mode: "input" },
  ];
  const { ctx, calls } = mock();
  for (const request of invalid) assert.equal((await createAskService().ask("s", request, ctx)).status, "invalid");
  assert.equal(calls.length, 0);
});

test("客户端返回未知选项时拒绝采纳", async () => {
  const { ctx } = mock(["伪造选项"]);
  assert.equal((await createAskService().ask("s", question, ctx)).status, "error");
});

test("客户端异常不泄露原文, 锁被释放", async () => {
  const service = createAskService();
  const { ctx } = mock(["A"]);
  const bad: AskContext = { hasUI: true, ui: { ...ctx.ui, select: async () => { throw new Error("secret-token"); } } };
  const result = await service.ask("s", question, bad);
  assert.equal(result.status, "error");
  assert.ok(!JSON.stringify(result).includes("secret-token"));
  assert.equal((await service.ask("s", question, ctx)).status, "answered");
});

function hanging() {
  const { ctx } = mock();
  let finish!: (value: string | undefined) => void;
  let signal: AbortSignal | undefined;
  ctx.ui.select = (_title, _choices, options) => {
    signal = options?.signal;
    return new Promise(resolve => { finish = resolve; });
  };
  return { ctx, finish: (value?: string) => finish(value), signal: () => signal };
}

test("超时不依赖客户端正确响应取消", async () => {
  const service = createAskService();
  const ui = hanging();
  assert.deepEqual(await service.ask("s", { ...question, timeoutMs: 10 }, ui.ctx), { status: "timed_out" });
  assert.equal(ui.signal()?.aborted, true);
  ui.finish("A");
  assert.equal((await service.ask("s", question, mock(["B"]).ctx)).status, "answered");
});

test("外部中断和预先中断不会被当成同意", async () => {
  for (const before of [true, false]) {
    const controller = new AbortController();
    const ui = hanging();
    if (before) controller.abort();
    const result = createAskService().ask("s", question, ui.ctx, controller.signal);
    if (!before) controller.abort();
    assert.deepEqual(await result, { status: "aborted" });
    if (!before) ui.finish("A");
  }
});

test("同一会话不能并行提问, 不同会话相互独立", async () => {
  const service = createAskService();
  const ui = hanging();
  const pending = service.ask("one", question, ui.ctx);
  assert.equal((await service.ask("one", question, mock(["A"]).ctx)).status, "busy");
  assert.deepEqual(await service.ask("two", question, mock(["B"]).ctx), { status: "answered", selection: "B" });
  ui.finish("A");
  assert.equal((await pending).selection, "A");
});

test("扩展实例不共享待回答状态", async () => {
  const a = createAskService();
  const b = createAskService();
  const ui = hanging();
  const pending = a.ask("same", question, ui.ctx);
  assert.equal((await b.ask("same", question, mock(["A"]).ctx)).status, "answered");
  a.shutdown();
  assert.equal((await pending).status, "aborted");
  ui.finish("B");
});

test("关闭会话后忽略迟到答案, 不打开后续输入", async () => {
  const service = createAskService();
  const ui = hanging();
  let inputCalls = 0;
  ui.ctx.ui.input = async () => { inputCalls++; return "迟到"; };
  const pending = service.ask("s", { ...question, askComment: true }, ui.ctx);
  service.shutdown();
  assert.deepEqual(await pending, { status: "aborted" });
  ui.finish("A");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(inputCalls, 0);
});

test("自定义和补充说明共享总超时预算", async () => {
  const service = createAskService();
  const { ctx } = mock(["其他, 自定义输入"]);
  ctx.ui.input = () => new Promise(() => {});
  assert.deepEqual(await service.ask("s", { ...question, allowCustom: true, timeoutMs: 10 }, ctx), { status: "timed_out" });
});
