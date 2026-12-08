export type AskQuestion = {
  question: string;
  mode: "select" | "multiselect" | "confirm" | "input";
  options?: string[];
  allowCustom?: boolean;
  placeholder?: string;
};

export type AskRequest = {
  question?: string;
  mode?: AskQuestion["mode"];
  options?: string[];
  allowCustom?: boolean;
  placeholder?: string;
  questions?: (AskQuestion & { id: string })[];
  askComment?: boolean;
  timeoutMs?: number;
};

export type AskAnswer = {
  selection?: string;
  selections?: string[];
  confirmed?: boolean;
  text?: string;
};

export type AskResult = AskAnswer & {
  status: "answered" | "cancelled" | "timed_out" | "aborted" | "unavailable" | "busy" | "invalid" | "error";
  answers?: (AskAnswer & { id: string })[];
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
const PREVIOUS = "上一题";
const NEXT = "下一题";
const EDIT = "修改本题";
const SUBMIT = "完成答题";
const NAVIGATION = [PREVIOUS, NEXT, EDIT, SUBMIT];
const COMPLETE = "完成选择";

function validateQuestion(request: Partial<AskQuestion>, batch: boolean): string | undefined {
  if (typeof request.question !== "string" || !request.question.trim() || request.question.length > 2000) {
    return "问题不能为空, 且不能超过 2000 个字符";
  }
  if (!["select", "multiselect", "confirm", "input"].includes(request.mode ?? "")) return "不支持的提问类型";
  if (request.mode === "select" || request.mode === "multiselect") {
    if (request.mode === "multiselect" && request.allowCustom) return "多选题暂不支持自定义输入";
    const options = request.options;
    if (!Array.isArray(options) || options.length < 1 || options.length > 20) return "选择题需要 1 到 20 个选项";
    if (options.some(option => typeof option !== "string" || !option.trim() || option.length > 200)) return "选项不能为空, 且不能超过 200 个字符";
    if (new Set(options.map(option => option.trim())).size !== options.length) return "选项不能重复";
    if (request.allowCustom && options.includes(CUSTOM)) return "选项与自定义入口重名";
    if (batch && options.some(option => NAVIGATION.includes(option.trim()))) return "选项与多题导航入口重名";
  } else if (request.options !== undefined || request.allowCustom) {
    return "只有选择题可以设置选项, 只有单选题支持自定义入口";
  }
  return undefined;
}

function validate(request: AskRequest): string | undefined {
  if (request.timeoutMs !== undefined && (!Number.isInteger(request.timeoutMs) || request.timeoutMs < 1 || request.timeoutMs > 1800000)) {
    return "超时必须为 1 到 1800000 毫秒的整数";
  }
  if (request.questions === undefined) return validateQuestion(request, false);
  if ([request.question, request.mode, request.options, request.allowCustom, request.placeholder].some(value => value !== undefined)) {
    return "questions 不能与单题字段混用";
  }
  if (!Array.isArray(request.questions) || request.questions.length < 1 || request.questions.length > 20) return "多题需要 1 到 20 个问题";
  const ids = new Set<string>();
  for (const item of request.questions) {
    if (!item || typeof item !== "object") return "问题格式无效";
    if (typeof item.id !== "string" || !item.id.trim() || item.id.length > 100 || ids.has(item.id.trim())) return "问题 id 必须非空且唯一, 最多 100 个字符";
    ids.add(item.id.trim());
    const invalid = validateQuestion(item, true);
    if (invalid) return invalid;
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
      const timeoutMs = request.timeoutMs ?? 300000;
      const deadline = performance.now() + timeoutMs;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      let removeAbortListener = () => {};
      const stopped = new Promise<AskResult>(resolve => {
        const listener = () => resolve({ status: timedOut ? "timed_out" : "aborted" });
        controller.signal.addEventListener("abort", listener, { once: true });
        removeAbortListener = () => controller.signal.removeEventListener("abort", listener);
      });
      const opts = () => ({ signal: controller.signal, timeout: Math.max(1, Math.ceil(deadline - performance.now())) });
      const interruption = (): AskResult | undefined => {
        if (timedOut || performance.now() >= deadline) return { status: "timed_out" };
        if (controller.signal.aborted) return { status: "aborted" };
      };
      const cancelled = (): AskResult => interruption() ?? { status: "cancelled" };
      const unknown = (): AskResult => ({ status: "error", message: "客户端返回了未知选项, 未采纳回答" });

      const run = async (): Promise<AskResult> => {
        const batch = request.questions !== undefined;
        const questions: AskQuestion[] = request.questions ?? [request as AskQuestion];
        const answers: (AskAnswer | undefined)[] = new Array(questions.length);
        const multiple = new Map<number, Set<string>>();
        let index = 0;
        while (index < questions.length) {
          const stopped = interruption();
          if (stopped) return stopped;
          const item = questions[index];
          const title = batch ? `[${index + 1}/${questions.length}] ${item.question}` : item.question;
          const forward = index === questions.length - 1 ? SUBMIT : NEXT;
          let answer: AskAnswer;
          if (item.mode === "input") {
            const text = await ctx.ui.input(title, item.placeholder, opts());
            if (interruption() || text === undefined) return cancelled();
            answers[index] = { text };
            index++;
            continue;
          }
          if (item.mode === "multiselect") {
            const selected = multiple.get(index) ?? new Set<string>();
            multiple.set(index, selected);
            while (true) {
              const labels = item.options!.map(option => `[${selected.has(option) ? "✓" : " "}] ${option}`);
              const choices = [...labels, ...(selected.size ? [COMPLETE] : []), ...(batch && index > 0 ? [PREVIOUS] : [])];
              const value = await ctx.ui.select(`${title}\n可多选, 已选 ${selected.size} 项, 至少选择一项后完成选择`, choices, opts());
              if (interruption() || value === undefined) return cancelled();
              if (!choices.includes(value)) return unknown();
              if (value === PREVIOUS) { index--; break; }
              if (value === COMPLETE) {
                // 按原始选项顺序返回, 不受勾选顺序影响
                answers[index] = { selections: item.options!.filter(option => selected.has(option)) };
                index++;
                break;
              }
              const option = item.options![labels.indexOf(value)];
              if (selected.has(option)) selected.delete(option);
              else selected.add(option);
            }
            continue;
          }
          // 使用选择题确认, 避免把原生 confirm 的取消和明确拒绝都记录成 false
          const choices = item.mode === "confirm" ? [YES, NO] : [...item.options!, ...(item.allowCustom ? [CUSTOM] : [])];
          if (batch) {
            if (index > 0) choices.push(PREVIOUS);
            if (answers[index]) choices.push(forward);
          }
          const previous = answers[index];
          const current = previous ? `\n已填写: ${previous.selection ?? previous.text ?? (previous.confirmed ? YES : NO)}` : "";
          const value = await ctx.ui.select(title + (batch ? current : ""), choices, opts());
          if (interruption() || value === undefined) return cancelled();
          if (!choices.includes(value)) return unknown();
          if (batch && value === PREVIOUS) { index--; continue; }
          if (batch && value === forward) { index++; continue; }
          if (item.mode === "confirm") answer = { confirmed: value === YES };
          else if (item.allowCustom && value === CUSTOM) {
            const text = await ctx.ui.input(title + " (自定义回答)", item.placeholder, opts());
            if (interruption() || text === undefined) return cancelled();
            answer = { text };
          } else answer = { selection: value };
          answers[index] = answer;
          index++;
        }
        const result: AskResult = batch
          ? { status: "answered", answers: request.questions!.map((item, i) => ({ id: item.id, ...answers[i]! })) }
          : { status: "answered", ...answers[0]! };
        if (request.askComment) {
          const stopped = interruption();
          if (stopped) return stopped;
          // 最后一题为选项题且不足 3 秒时, 跳过可选补充以保留已完成的答案
          if (questions[questions.length - 1].mode !== "input" && deadline - performance.now() < 3000) return result;
          const title = batch ? "全部问题已回答" : request.question!;
          const comment = await ctx.ui.input(title + " (补充说明, 可留空, Esc 提交已有答案)", batch ? undefined : request.placeholder, opts());
          const interrupted = interruption();
          if (interrupted) return interrupted;
          // 补充说明可跳过, 但超时或外部中断不提交已有答案
          if (comment !== undefined) result.comment = comment;
        }
        return result;
      };

      try {
        return await Promise.race([run(), stopped]);
      } catch {
        // 不把客户端异常原文放进模型上下文, 避免泄露内部信息
        return interruption() ?? { status: "error", message: "交互客户端执行失败或不支持该操作, 未采纳回答" };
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
