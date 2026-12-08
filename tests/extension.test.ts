import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { ExtensionContext, ExtensionToolContext } from "@earendil-works/pi-coding-agent";

// 仅测试使用宿主内部加载器, 生产扩展只依赖公开 API
const loaderUrl = new URL("./core/extensions/loader.js", import.meta.resolve("@earendil-works/pi-coding-agent"));
const { loadExtensions } = await import(loaderUrl.href);
const root = fileURLToPath(new URL("../", import.meta.url));

async function load() {
  const result = await loadExtensions([fileURLToPath(new URL("../src/index.ts", import.meta.url))], root);
  assert.deepEqual(result.errors, []);
  assert.equal(result.extensions.length, 1);
  return result.extensions[0];
}

test("Pi 真实加载器注册工具和演示命令", async () => {
  const extension = await load();
  assert.ok(extension.tools.has("ask_user"));
  assert.ok(extension.commands.has("ask-user-demo"));
  assert.ok(extension.handlers.has("session_shutdown"));
  assert.equal(extension.commands.has("notify-demo"), false);
  for (const event of ["before_agent_start", "message_end", "agent_settled"]) {
    assert.equal(extension.handlers.has(event), false, `问答扩展不应注册 ${event}`);
  }
  assert.equal(extension.tools.get("ask_user").definition.exposure, "model-only");
});

test("注册后的工具等待 UI 回答, 返回可供模型使用的内容", async () => {
  const extension = await load();
  const tool = extension.tools.get("ask_user").definition;
  const ctx = {
    hasUI: true,
    sessionManager: { getSessionId: () => "test-session" },
    ui: { select: async () => "A" },
  } as unknown as ExtensionToolContext;
  const result = await tool.execute("call-1", { question: "选哪个?", mode: "select", options: ["A", "B"] }, undefined, undefined, ctx);
  assert.deepEqual(result.details, { status: "answered", selection: "A" });
  assert.deepEqual(JSON.parse(result.content[0].text), result.details);
});

test("注册后的工具支持一次调用多题, 单题格式仍兼容", async () => {
  const extension = await load();
  const tool = extension.tools.get("ask_user").definition;
  const values = ["A", "否, 不同意"];
  const ctx = {
    hasUI: true,
    sessionManager: { getSessionId: () => "multi-session" },
    ui: { select: async () => values.shift() },
  } as unknown as ExtensionToolContext;
  const result = await tool.execute("call-multi", { questions: [
    { id: "plan", question: "选哪个?", mode: "select", options: ["A", "B"] },
    { id: "approve", question: "同意吗?", mode: "confirm" },
  ] }, undefined, undefined, ctx);
  assert.deepEqual(result.details, { status: "answered", answers: [
    { id: "plan", selection: "A" }, { id: "approve", confirmed: false },
  ] });
  assert.deepEqual(JSON.parse(result.content[0].text), result.details);
});

test("注册后的工具支持模型传入 multiselect, 返回 selections 数组", async () => {
  const extension = await load();
  const tool = extension.tools.get("ask_user").definition;
  const values = ["[ ] A", "[ ] B", "完成选择"];
  const ctx = {
    hasUI: true,
    sessionManager: { getSessionId: () => "multiselect-session" },
    ui: { select: async () => values.shift() },
  } as unknown as ExtensionToolContext;
  const result = await tool.execute("call-multiselect", {
    question: "选择功能", mode: "multiselect", options: ["A", "B"],
  }, undefined, undefined, ctx);
  assert.deepEqual(result.details, { status: "answered", selections: ["A", "B"] });
  assert.deepEqual(JSON.parse(result.content[0].text), result.details);
});

test("演示命令不调用模型, 输出交互结果", async () => {
  const extension = await load();
  const notices: string[] = [];
  const ctx = {
    hasUI: true,
    sessionManager: { getSessionId: () => "demo-session" },
    ui: {
      select: async () => "选项 A",
      input: async () => "测试说明",
      notify: (text: string) => notices.push(text),
    },
  } as unknown as ExtensionContext;
  await extension.commands.get("ask-user-demo").handler("", ctx);
  assert.deepEqual(JSON.parse(notices[0]), { status: "answered", selection: "选项 A", comment: "测试说明" });
});
