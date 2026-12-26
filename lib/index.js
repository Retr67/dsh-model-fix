/**
 * dsh-model-fix — 模型流式缺陷修复。
 *
 * A host-plane plugin that hooks the `llm/stream` waterfall and converts the
 * missing-terminal-event defect (opencode aggregator's `muse-spark-1.2` /
 * `gpt-5.6-luna` stream content but never send `finish_reason` / `[DONE]`,
 * so pi-ai ends every turn with "Stream ended without finish_reason" →
 * TRANSPORT) into a clean `stop` finish — but only for matching models, and
 * only when content was actually delivered. Real transport failures still
 * fail as before.
 *
 * Installation (bundle): `dsh plugin --profile <name> add dsh-model-fix`
 * (or a local path). The bundle patch mounts this plugin row into the host
 * composition; no realm, no client half.
 *
 * @module dsh-model-fix
 */
import z from '@deepseek-ai/schemastery';
import { fixTruncatedStream } from "./fix.js";
export const name = 'model-fix';
export const inject = ['llm'];
export const Config = z.object({
    modelPattern: z.string().default('^(muse-spark|gpt-5\\.6-luna)'),
    providers: z.array(z.string()).default([]),
});
/**
 * Fix truncated-stream finishes for matching model requests.
 * @param ctx - plugin context; provides the typed `llm/stream` waterfall.
 * @param config - resolved plugin configuration.
 */
export function apply(ctx, config) {
    // Disable only this optional fix if a local expression is malformed.
    let modelPattern;
    try {
        const pattern = config?.modelPattern ?? '^(muse-spark|gpt-5\\.6-luna)';
        if (typeof pattern !== 'string' || pattern.length > 256 || !pattern.trim())
            throw new Error();
        modelPattern = new RegExp(pattern);
    }
    catch {
        ctx.logger?.warn?.('[model-fix] 模型匹配规则无效，已跳过修复。请检查 modelPattern。');
        return;
    }
    const providers = new Set(config?.providers ?? []);
    ctx.on('llm/stream', (options, next) => {
        if (providers.size > 0 && !providers.has(options.provider))
            return next();
        if (options.model.length > 256 || !modelPattern.test(options.model))
            return next();
        return fixTruncatedStream(next(), options.signal);
    });
}
