import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { createAskService } from "../src/dialog.ts";

const telepiRoot = process.env.TELEPI_SOURCE_DIR;

test("通过真实 Telepi 适配器往返按钮、自定义输入和补充文字, 不联网", { skip: !telepiRoot }, async () => {
  const { createExtensionDialogManager } = await import(pathToFileURL(resolve(telepiRoot!, "dist/bot/extension-dialogs.js")).href);
  const { createTelegramUIContext } = await import(pathToFileURL(resolve(telepiRoot!, "dist/telegram-ui-context.js")).href);
  const target = { testSession: "one" };
  const messages: { id: number; options: { replyMarkup?: { inline_keyboard: { text: string; callback_data?: string }[][] } } }[] = [];
  let nextId = 0;
  const manager = createExtensionDialogManager({
    getContextKey: (value: unknown) => JSON.stringify(value),
    sendTextMessage: async (_target: unknown, _text: string, options: typeof messages[number]["options"]) => {
      const id = ++nextId;
      messages.push({ id, options });
      return { message_id: id };
    },
    editMessage: async () => {},
    defaultTimeoutMs: 1000,
  });
  const ui = createTelegramUIContext({
    notify: () => {},
    select: (title: string, choices: string[], options: unknown) => manager.openSelect(target, title, choices, options),
    input: (title: string, placeholder: string | undefined, options: unknown) => manager.openInput(target, title, placeholder, options),
  });
  const service = createAskService();
  try {
    const resultPromise = service.ask("one", {
      question: "测试组合", mode: "select", options: ["A", "B"], allowCustom: true, askComment: true, timeoutMs: 10000,
    }, { hasUI: true, ui });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(manager.getPendingKind(target), "select");
    const button = messages[0].options.replyMarkup!.inline_keyboard.flat().find(button => button.text.includes("自定义"))!;
    const match = /^ui_sel_(.+)_(\d+)$/.exec(button.callback_data!)!;
    assert.ok(match);
    const callback = await manager.resolveSelect(target, match[1], messages[0].id, Number(match[2]));
    await callback.afterAnswer();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(manager.getPendingKind(target), "input");
    assert.equal(await manager.consumeInput(target, "自定义方案"), true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(manager.getPendingKind(target), "input");
    assert.equal(await manager.consumeInput(target, "补充文字"), true);
    assert.deepEqual(await resultPromise, { status: "answered", text: "自定义方案", comment: "补充文字" });
    assert.equal(manager.hasPending(target), false);
  } finally {
    service.shutdown();
    await manager.cancelPending(target);
  }
});
