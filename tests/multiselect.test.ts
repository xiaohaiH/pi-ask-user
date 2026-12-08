import assert from "node:assert/strict";
import { test } from "node:test";
import { createAskService, type AskContext, type AskRequest } from "../src/dialog.ts";

const question: AskRequest = { question: "选择功能", mode: "multiselect", options: ["A", "B", "C"] };

function fixture(values: (string | undefined)[]) {
  const calls: { title: string; choices: string[]; timeout?: number }[] = [];
  const ctx: AskContext = {
    hasUI: true,
    ui: {
      async select(title, choices, opts) {
        calls.push({ title, choices: [...choices], timeout: opts?.timeout });
        const value = values.shift();
        if (value !== undefined) assert.ok(choices.includes(value), `不可选: ${value}`);
        return value;
      },
      async input() { return values.shift(); },
    },
  };
  return { ctx, calls };
}

test("多选支持勾选、取消勾选, 完成后按原始顺序返回", async () => {
  const f = fixture(["[ ] C", "[ ] A", "[✓] C", "[ ] B", "完成选择"]);
  assert.deepEqual(await createAskService().ask("s", question, f.ctx), { status: "answered", selections: ["A", "B"] });
  assert.ok(!f.calls[0].choices.includes("完成选择"));
  assert.ok(f.calls[1].choices.includes("[✓] C"));
  assert.ok(f.calls[3].choices.includes("[ ] C"));
});

test("取消多选不提交已勾选内容", async () => {
  const f = fixture(["[ ] A", undefined]);
  assert.deepEqual(await createAskService().ask("s", question, f.ctx), { status: "cancelled" });
});

test("清空勾选后不可完成, 防止空答案被提交", async () => {
  const f = fixture(["[ ] A", "[✓] A", undefined]);
  assert.equal((await createAskService().ask("s", question, f.ctx)).status, "cancelled");
  assert.ok(!f.calls[2].choices.includes("完成选择"));
});

test("多题返回后保留多选草稿, 最后统一返回答案", async () => {
  const f = fixture(["A", "[ ] C", "上一题", "B", "[ ] A", "完成选择", undefined]);
  const request: AskRequest = {
    questions: [
      { id: "single", question: "单选", mode: "select", options: ["A", "B"] },
      { id: "multi", question: "多选", mode: "multiselect", options: ["A", "C"] },
    ], askComment: true,
  };
  assert.deepEqual(await createAskService().ask("s", request, f.ctx), {
    status: "answered", answers: [{ id: "single", selection: "B" }, { id: "multi", selections: ["A", "C"] }],
  });
  assert.ok(f.calls[4].choices.includes("[✓] C"));
});

test("返回已完成的多选题可修改旧答案", async () => {
  const f = fixture(["[ ] A", "完成选择", "上一题", "[✓] A", "[ ] B", "完成选择", "否, 不同意"]);
  assert.deepEqual(await createAskService().ask("s", { questions: [
    { id: "multi", question: "多选", mode: "multiselect", options: ["A", "B"] },
    { id: "confirm", question: "确认", mode: "confirm" },
  ] }, f.ctx), { status: "answered", answers: [{ id: "multi", selections: ["B"] }, { id: "confirm", confirmed: false }] });
});

test("多选勾选和补充说明共用总预算, 少于 3 秒跳过补充", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const budgets: (number | undefined)[] = [];
  const f = fixture([]);
  const values = ["[ ] A", "[ ] B", "完成选择"];
  f.ctx.ui.select = async (_title, _choices, opts) => {
    budgets.push(opts?.timeout);
    now += 1000;
    return values.shift();
  };
  f.ctx.ui.input = async () => { assert.fail("不足 3 秒不应打开补充说明"); };
  assert.deepEqual(await createAskService().ask("s", { ...question, askComment: true, timeoutMs: 5000 }, f.ctx), {
    status: "answered", selections: ["A", "B"],
  });
  assert.deepEqual(budgets, [5000, 4000, 3000]);
});

test("多选超时和中断不提交勾选内容", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  for (const abort of [true, false]) {
    now = 0;
    const controller = new AbortController();
    const f = fixture([]);
    let calls = 0;
    f.ctx.ui.select = async () => {
      if (++calls === 1) return "[ ] A";
      if (abort) controller.abort();
      else now = 1000;
      return "完成选择";
    };
    assert.deepEqual(await createAskService().ask("s", { ...question, timeoutMs: 1000 }, f.ctx, controller.signal), {
      status: abort ? "aborted" : "timed_out",
    });
  }
});

test("多选非法参数在展示前拒绝, 未知选项不被采纳", async () => {
  for (const request of [
    { ...question, options: undefined }, { ...question, options: [] },
    { ...question, options: ["A", "A"] }, { ...question, allowCustom: true },
  ]) {
    const f = fixture([]);
    assert.equal((await createAskService().ask("s", request, f.ctx)).status, "invalid");
    assert.deepEqual(f.calls, []);
  }
  const f = fixture([]);
  f.ctx.ui.select = async () => "伪造选项";
  assert.equal((await createAskService().ask("s", question, f.ctx)).status, "error");
});
