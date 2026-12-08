import assert from "node:assert/strict";
import { test } from "node:test";
import { createAskService, type AskContext, type AskRequest } from "../src/dialog.ts";

const request: AskRequest = {
  questions: [
    { id: "plan", question: "选方案", mode: "select", options: ["A", "B"] },
    { id: "approve", question: "是否同意", mode: "confirm" },
    { id: "details", question: "填写要求", mode: "input" },
  ],
  askComment: true,
};

function fixture(values: (string | undefined)[]) {
  const calls: { method: string; title: string; choices?: string[]; timeout?: number }[] = [];
  const ctx: AskContext = {
    hasUI: true,
    ui: {
      async select(title, choices, opts) {
        calls.push({ method: "select", title, choices: [...choices], timeout: opts?.timeout });
        const value = values.shift();
        if (value !== undefined) assert.ok(choices.includes(value), `不可选: ${value}`);
        return value;
      },
      async input(title, _placeholder, opts) {
        calls.push({ method: "input", title, timeout: opts?.timeout });
        return values.shift();
      },
    },
  };
  return { ctx, calls };
}

test("多题统一返回带 id 的答案, 最后仅补充一次", async () => {
  const f = fixture(["A", "否, 不同意", "要求", "统一说明"]);
  assert.deepEqual(await createAskService().ask("s", request, f.ctx), {
    status: "answered",
    answers: [{ id: "plan", selection: "A" }, { id: "approve", confirmed: false }, { id: "details", text: "要求" }],
    comment: "统一说明",
  });
  assert.equal(f.calls.filter(call => call.title.includes("补充说明")).length, 1);
  assert.ok(f.calls[0].title.startsWith("[1/3]"));
  assert.ok(!f.calls[0].choices!.includes("上一题"));
  assert.ok(!f.calls[0].choices!.includes("下一题"));
});

test("可回到上一题修改, 保留其他答案并允许沿用旧答案", async () => {
  const f = fixture(["A", "是, 确认", "上一题", "上一题", "B", "下一题", "否, 不同意", undefined]);
  const result = await createAskService().ask("s", {
    ...request, questions: [...request.questions!.slice(0, 2), { id: "details", question: "确认要求?", mode: "confirm" }],
  }, f.ctx);
  assert.deepEqual(result, {
    status: "answered",
    answers: [{ id: "plan", selection: "B" }, { id: "approve", confirmed: true }, { id: "details", confirmed: false }],
  });
  assert.ok(f.calls.some(call => call.title.includes("已填写: A")));
  assert.ok(f.calls.some(call => call.title.includes("已填写: 是, 确认")));
});

test("多题自定义正文和空字符串有效", async () => {
  const f = fixture(["其他, 自定义输入", "", "B"]);
  assert.deepEqual(await createAskService().ask("s", {
    questions: [
      { id: "a", question: "自定义", mode: "select", options: ["A"], allowCustom: true },
      { id: "b", question: "选择", mode: "select", options: ["B"] },
    ],
  }, f.ctx), { status: "answered", answers: [{ id: "a", text: "" }, { id: "b", selection: "B" }] });
});

test("后续正文或导航取消不返回部分答案", async () => {
  for (const values of [["A", undefined], ["A", "是, 确认", undefined], ["A", "是, 确认", undefined]]) {
    const f = fixture(values);
    assert.deepEqual(await createAskService().ask("s", request, f.ctx), { status: "cancelled" });
  }
});

test("多题和返回修改共享总预算", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const f = fixture([]);
  const budgets: (number | undefined)[] = [];
  const values = ["A", "上一题", "下一题", "是, 确认"];
  f.ctx.ui.select = async (_title, _choices, opts) => {
    budgets.push(opts?.timeout);
    now += 100;
    return values.shift();
  };
  assert.equal((await createAskService().ask("s", { questions: request.questions!.slice(0, 2), timeoutMs: 1000 }, f.ctx)).status, "answered");
  assert.deepEqual(budgets, [1000, 900, 800, 700]);
});

test("后续题超时不提交前面的答案, 不打开补充说明", async t => {
  let now = 0;
  let calls = 0;
  t.mock.method(performance, "now", () => now);
  const f = fixture([]);
  f.ctx.ui.select = async () => {
    calls++;
    now += 300;
    return calls === 1 ? "A" : "是, 确认";
  };
  assert.deepEqual(await createAskService().ask("s", { ...request, timeoutMs: 500 }, f.ctx), { status: "timed_out" });
  assert.equal(calls, 2);
  assert.equal(f.calls.length, 0);
});

test("文本题提交后直接下一题, 最后直接补充说明且 Esc 保留正文", async () => {
  const f = fixture(["第一段", "第二段", undefined]);
  assert.deepEqual(await createAskService().ask("s", {
    questions: [
      { id: "a", question: "文本一", mode: "input" },
      { id: "b", question: "文本二", mode: "input" },
    ], askComment: true,
  }, f.ctx), { status: "answered", answers: [{ id: "a", text: "第一段" }, { id: "b", text: "第二段" }] });
  assert.deepEqual(f.calls.map(call => call.method), ["input", "input", "input"]);
});

test("选项题不足 3 秒跳过补充, 边界 3 秒仍显示, 超时不提交", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  for (const batch of [false, true]) {
    for (const remaining of [2999, 3000, 0]) {
      now = 0;
      const f = fixture([undefined]);
      f.ctx.ui.select = async () => { now = 10000 - remaining; return "A"; };
      const single = { question: "选择", mode: "select" as const, options: ["A"] };
      const result = await createAskService().ask("s", {
        ...(batch ? { questions: [{ ...single, id: "a" }] } : single),
        askComment: true, timeoutMs: 10000,
      }, f.ctx);
      assert.deepEqual(result, remaining === 0 ? { status: "timed_out" } : {
        status: "answered", ...(batch ? { answers: [{ id: "a", selection: "A" }] } : { selection: "A" }),
      });
      assert.equal(f.calls.length, remaining === 3000 ? 1 : 0);
    }
  }
});

test("文本题不足 3 秒仍可补充, 未开启补充则直接提交", async () => {
  for (const askComment of [true, false]) {
    const f = fixture(["正文", undefined]);
    assert.deepEqual(await createAskService().ask("s", {
      questions: [{ id: "a", question: "文本", mode: "input" }], askComment, timeoutMs: 2000,
    }, f.ctx), { status: "answered", answers: [{ id: "a", text: "正文" }] });
    assert.equal(f.calls.length, askComment ? 2 : 1);
  }
});

test("多题校验在显示界面前完成", async () => {
  const item = request.questions![0];
  const invalid: AskRequest[] = [
    { questions: [] },
    { questions: Array.from({ length: 21 }, (_, i) => ({ ...item, id: String(i) })) },
    { questions: [item, item] },
    { questions: [{ ...item, id: " " }] },
    { questions: [{ ...item, options: ["上一题"] }] },
    { questions: [item], question: "混用" },
    { questions: [item], placeholder: "混用" },
    { questions: [item, { id: "bad", question: "", mode: "input" }] },
  ];
  for (const value of invalid) {
    const f = fixture([]);
    assert.equal((await createAskService().ask("s", value, f.ctx)).status, "invalid");
    assert.deepEqual(f.calls, []);
  }
});
