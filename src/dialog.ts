export type AskRequest = {
  question: string;
  mode: "select" | "confirm" | "input";
  options?: string[];
  allowCustom?: boolean;
  placeholder?: string;
  askComment?: boolean;
  timeoutMs?: number;
};

export type AskResult = {
  status: "answered" | "cancelled" | "timed_out" | "aborted" | "unavailable" | "busy" | "invalid" | "error";
  selection?: string;
  confirmed?: boolean;
  text?: string;
  comment?: string;
  message?: string;
};

type DialogOptions = { signal?: AbortSignal; timeout?: number };
export interface AskContext {
  hasUI: boolean;
  ui: {
    select(title: string, options: string[], opts?: DialogOptions): Promise<string | undefined>;
    input(title: string, placeholder?: string, opts?: DialogOptions): Promise<string | undefined>;
  };
}

const CUSTOM = "其他, 自定义输入";
const YES = "是, 确认";
const NO = "否, 不同意";

function validate(request: AskRequest): string | undefined {
  if (typeof request.question !== "string" || !request.question.trim() || request.question.length > 2000) {
    return "问题不能为空, 且不能超过 2000 个字符";
  }
  if (!["select", "confirm", "input"].includes(request.mode)) return "不支持的提问类型";
  if (request.timeoutMs !== undefined && (!Number.isInteger(request.timeoutMs) || request.timeoutMs < 1 || request.timeoutMs > 1800000)) {
    return "超时必须为 1 到 1800000 毫秒的整数";
  }
  if (request.mode === "select") {
    const options = request.options;
    if (!Array.isArray(options) || options.length < 1 || options.length > 20) return "选择题需要 1 到 20 个选项";
    if (options.some(option => typeof option !== "string" || !option.trim() || option.length > 200)) return "选项不能为空, 且不能超过 200 个字符";
    if (new Set(options.map(option => option.trim())).size !== options.length) return "选项不能重复";
    if (request.allowCustom && options.includes(CUSTOM)) return "选项与自定义入口重名";
  } else if (request.options !== undefined || request.allowCustom) {
    return "只有选择题可以设置选项或自定义入口";
  }
  return undefined;
}

/** 每个扩展实例独立管理会话, 不使用全局待回答状态 */
export function createAskService() {
  const pending = new Map<string, AbortController>();

  return {
    shutdown() {
      for (const controller of pending.values()) controller.abort();
    },

    async ask(key: string, request: AskRequest, ctx: AskContext, signal?: AbortSignal): Promise<AskResult> {
      const invalid = validate(request);
      if (invalid) return { status: "invalid", message: invalid };
      if (signal?.aborted) return { status: "aborted" };
      if (!ctx.hasUI) return { status: "unavailable", message: "当前客户端没有交互界面, 请用普通消息提问并等待用户回复, 不要替用户选择" };
      if (pending.has(key)) return { status: "busy", message: "当前会话已有待回答问题, 请勿并行提问" };

      const controller = new AbortController();
      pending.set(key, controller);
      let timedOut = false;
      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, request.timeoutMs ?? 300000);
      let removeAbortListener = () => {};
      const stopped = new Promise<AskResult>(resolve => {
        const listener = () => resolve({ status: timedOut ? "timed_out" : "aborted" });
        controller.signal.addEventListener("abort", listener, { once: true });
        removeAbortListener = () => controller.signal.removeEventListener("abort", listener);
      });
      const opts = { signal: controller.signal, timeout: request.timeoutMs ?? 300000 };
      const cancelled = (): AskResult => ({ status: controller.signal.aborted ? (timedOut ? "timed_out" : "aborted") : "cancelled" });

      const run = async (): Promise<AskResult> => {
        let result: AskResult;
        if (request.mode === "input") {
          const value = await ctx.ui.input(request.question, request.placeholder, opts);
          if (controller.signal.aborted || value === undefined) return cancelled();
          result = { status: "answered", text: value };
        } else {
          // 使用选择题确认, 避免把原生 confirm 的取消和明确拒绝都记录成 false
          const choices = request.mode === "confirm" ? [YES, NO] : [...request.options!, ...(request.allowCustom ? [CUSTOM] : [])];
          const value = await ctx.ui.select(request.question, choices, opts);
          if (controller.signal.aborted || value === undefined) return cancelled();
          if (!choices.includes(value)) return { status: "error", message: "客户端返回了未知选项, 未采纳回答" };
          if (request.mode === "confirm") {
            result = { status: "answered", confirmed: value === YES };
          } else if (request.allowCustom && value === CUSTOM) {
            const text = await ctx.ui.input(request.question + " (自定义回答)", request.placeholder, opts);
            if (controller.signal.aborted || text === undefined) return cancelled();
            result = { status: "answered", text };
          } else {
            result = { status: "answered", selection: value };
          }
        }
        if (request.askComment) {
          if (controller.signal.aborted) return cancelled();
          const comment = await ctx.ui.input(request.question + " (补充说明, 可留空)", request.placeholder, opts);
          // 取消后不返回前一步答案, 避免部分填写被误认为最终授权
          if (controller.signal.aborted || comment === undefined) return cancelled();
          result.comment = comment;
        }
        return result;
      };

      try {
        return await Promise.race([run(), stopped]);
      } catch {
        // 不把客户端异常原文放进模型上下文, 避免泄露内部信息
        return controller.signal.aborted ? cancelled() : { status: "error", message: "交互客户端执行失败或不支持该操作, 未采纳回答" };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        removeAbortListener();
        controller.abort();
        if (pending.get(key) === controller) pending.delete(key);
      }
    },
  };
}
