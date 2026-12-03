import axios from "axios";
import type { AxiosError } from "axios";
import { Readable } from "node:stream";
import { AI_CONFIG } from "./config";
import type { ChatParams } from "./type";
import { throwAIError } from "../../utils/throwError";
import { ApiCode } from "../../utils/types/response";

const aiClient = axios.create({
  baseURL: AI_CONFIG.API_URL,
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${AI_CONFIG.API_KEY}`,
  },
});

const MAX_RETRIES = 2;
const RETRYABLE_CODES = new Set([
  "Throttling",
  "Throttling.RateQuota",
  "Throttling.BurstRate",
  "Throttling.Concurrency",
  "Throttling.ServiceOverloaded",
  "rate_limit_exceeded",
]);

// 流式请求即使返回 HTTP 错误，Axios 的 response.data 也仍然是流。
async function readErrorData(data: unknown): Promise<any> {
  if (!(data instanceof Readable)) return data;

  try {
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of data) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      length += bytes.length;
      if (length > 16_384) return undefined;
      chunks.push(bytes);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

function retryDelay(error: AxiosError, attempt: number): number {
  const retryAfter = error.response?.headers["retry-after"];
  if (retryAfter !== undefined) {
    const seconds = Number(retryAfter);
    const delay = Number.isFinite(seconds)
      ? seconds * 1000
      : Date.parse(String(retryAfter)) - Date.now();
    if (Number.isFinite(delay) && delay >= 0) return delay;
  }
  return 500 * 2 ** attempt + Math.floor(Math.random() * 250);
}

function rethrowAIClientError(error: AxiosError, providerCode?: string): never {
  const status = error.response?.status ?? 502;
  if (status === 429) {
    const message = providerCode === "Throttling.AllocationQuota" || providerCode === "insufficient_quota"
      ? "AI模型的Token用量已达上限，请稍后重试或检查模型限额"
      : "AI模型调用频率已达上限，请稍后重试";
    return throwAIError(message, 429, ApiCode.AIRateLimited);
  }
  if (providerCode === "AllocationQuota.FreeTierOnly") {
    return throwAIError("AI模型免费额度已耗尽或到期，请在百炼控制台检查额度", status);
  }
  if (providerCode === "Arrearage") {
    return throwAIError("AI服务账户欠费，请在百炼控制台检查账户状态", status);
  }
  if (status === 401) return throwAIError("AI服务API Key错误或无效", 502);
  if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
    return throwAIError("AI接口请求超时，请稍后重试", 504);
  }
  return throwAIError("AI服务异常，请稍后重试", status);
}

async function request(params: ChatParams, stream: boolean) {
  const startedAt = Date.now();

  for (let attempt = 0; ; attempt += 1) {
    // 重试共享总超时，避免每次重试都重新等待完整的 30 秒。
    const remaining = AI_CONFIG.TIMEOUT - (Date.now() - startedAt);
    if (remaining <= 0) throwAIError("AI接口请求超时，请稍后重试", 504);

    try {
      const response = await aiClient.post("", { ...params, stream,
        max_tokens: Math.max(1, Math.min(4096, Number(process.env.AI_MAX_OUTPUT_TOKENS) || 1024)),
      }, {
        responseType: stream ? "stream" : "json",
        timeout: remaining,
      });
      return response.data;
    } catch (error) {
      if (!axios.isAxiosError(error)) throw error;

      const data = await readErrorData(error.response?.data);
      const providerCode: string | undefined = data?.error?.code ?? data?.code;
      const retryable = error.response?.status === 429 &&
        (!providerCode || RETRYABLE_CODES.has(providerCode));

      if (retryable && attempt < MAX_RETRIES) {
        const delay = retryDelay(error, attempt);
        if (Date.now() - startedAt + delay < AI_CONFIG.TIMEOUT) {
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }
      }

      // 仅记录排障信息，不能打印 Axios 错误对象中的 API Key 和文档正文。
      console.warn("AI上游请求失败", {
        model: params.model,
        status: error.response?.status,
        code: providerCode ?? error.code,
        requestId: data?.request_id ?? error.response?.headers["x-request-id"],
      });
      return rethrowAIClientError(error, providerCode);
    }
  }
}

// 只重试尚未建立成功的限流请求；开始输出文字后不重新生成。
export const requestAI = (params: ChatParams): Promise<Readable> => request(params, true);
export const requestAIOnce = (params: ChatParams) => request(params, false);
