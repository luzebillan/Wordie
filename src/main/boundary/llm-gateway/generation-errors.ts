import { z } from 'zod';
import type { GenerationFailure, GenerationStage } from '../../../shared/contracts/errors';
import { err, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger';

const logger = createLogger('llm-gateway');
const labels: Record<GenerationStage, string> = {
  'rewrite-pass-a': 'AI 纠错',
  'rewrite-pass-b': 'AI 润色',
  'generate-revision-exercise': '复习题生成',
};
export type GenerationContext = Readonly<{
  stage: GenerationStage;
  model: string;
  timeoutMs: number;
  started: number;
}>;

const quotaCode = z.enum([
  'insufficient_quota',
  'billing_hard_limit_reached',
  'insufficient_balance',
  'quota_exceeded',
]);
const quotaResponse = z.object({
  error: z.union([z.object({ code: quotaCode }), z.object({ type: quotaCode })]),
});

export function httpFailure(status: number, body: string): GenerationFailure {
  if (status === 402) return 'quota';
  if (status === 408 || status === 504) return 'timeout';
  if ([400, 403, 429].includes(status)) {
    // Providers can return a plain-text error page. Only trust explicit quota codes.
    try {
      if (quotaResponse.safeParse(JSON.parse(body)).success) return 'quota';
    } catch (cause) {
      if (!(cause instanceof SyntaxError)) throw cause;
    }
  }
  if (status === 429) return 'rate_limit';
  if (status === 401 || status === 403) return 'auth';
  return 'provider';
}

export function generationTiming({ stage, model, timeoutMs, started }: GenerationContext) {
  return { stage, model, timeoutMs, elapsedMs: Math.round(performance.now() - started) };
}

export function generationError(
  ctx: GenerationContext,
  endpoint: string,
  failure: GenerationFailure,
  statusCode?: number,
  cause?: unknown,
): Result<never> {
  const stage = ctx.stage;
  const phase = labels[stage];
  const http = statusCode === undefined ? '' : '（HTTP ' + String(statusCode) + '）';
  const messages: Record<GenerationFailure, string> = {
    timeout:
      statusCode === undefined
        ? phase +
          '超时（单次请求限时 ' +
          String(ctx.timeoutMs / 1000) +
          ' 秒），请重试或切换响应更快的模型。'
        : phase + '请求超时' + http + '，请稍后重试。',
    network: phase + '失败，无法连接 AI 服务。请检查网络和 API 地址。',
    quota: phase + '失败，AI 服务额度不足或需要付款' + http + '。请检查余额和配额。',
    rate_limit: phase + '请求过于频繁' + http + '，请稍后重试。',
    auth: phase + '未获授权' + http + '，请检查 API 密钥和模型访问权限。',
    provider: phase + '失败，AI 服务返回错误' + http + '。请检查服务状态和模型配置。',
    response_format:
      phase + '失败，AI 服务返回的数据格式不正确' + http + '。请检查 API 地址和模型兼容性。',
  };
  const event =
    failure === 'timeout' && stage !== 'generate-revision-exercise'
      ? 'Rewrite request timed out'
      : 'AI generation request failed';
  logger.error(event, { ...generationTiming(ctx), failure, statusCode, cause });
  return err({
    code: 'LLM_UNREACHABLE',
    stage,
    endpoint,
    failure,
    ...(statusCode === undefined ? {} : { statusCode }),
    message: messages[failure],
  });
}

export function invalidOutputMessage(stage: GenerationStage, repeated: boolean): string {
  return repeated
    ? '复习题重写后仍与近期题目重复，请重新生成。'
    : labels[stage] + '失败，模型重试后输出格式仍不符合要求。请重试或切换模型。';
}
