/**
 * Stream-termination fix for models whose provider never emits a terminal
 * event.
 *
 * The opencode aggregator's `muse-spark-1.2` / `gpt-5.6-luna`
 * implementations stream content chunks but neither send a chunk carrying
 * `finish_reason` nor a `[DONE]` marker; the wire simply closes. pi-ai's
 * openai-completions provider turns that into an `error` event ("Stream
 * ended without finish_reason"), which llm-pi-ai maps to a TRANSPORT finish
 * — so every turn produced content and then failed, and the agent-level
 * retry policy (TRANSPORT is in the default retryable set) re-ran the whole
 * step up to `maxRetries` times.
 *
 * This module converts exactly that failure into a clean `stop` finish, but
 * only when the stream already delivered content. A genuine mid-stream
 * network drop is also classified TRANSPORT, so the fix additionally requires
 * the failure message to name a missing terminal event; real transport
 * failures keep failing as before.
 *
 * @module dsh-model-fix/fix
 */
/** Failure codes a missing-terminal-event defect surfaces as. */
const TRUNCATION_CODES = new Set(['TRANSPORT', 'STREAM_CLOSED']);
/**
 * Message patterns the failing providers share: the wire ended before a
 * terminal event arrived. Matched deliberately narrowly so a genuine network
 * drop (also TRANSPORT) is never mistaken for this defect.
 */
const TRUNCATION_MESSAGE = /^(?:(?:pi-ai )?event )?stream ended (?:without (?:finish_reason|done\/error|a terminal event|\[DONE\])|before (?:a |the )?terminal event)[.!]?$/i;
/**
 * True when a finish chunk is the missing-terminal-event defect: an error
 * finish with a truncation code whose message names the absent terminal
 * event.
 * @param chunk - one stream chunk.
 * @returns whether the chunk is the target defect's terminal failure.
 */
export function isMissingTerminalEvent(chunk) {
    if (chunk.type !== 'finish' || chunk.reason.kind !== 'error')
        return false;
    const { code, message } = chunk.reason.failure;
    return TRUNCATION_CODES.has(code) && typeof message === 'string' && TRUNCATION_MESSAGE.test(message.trim());
}
/**
 * Wrap a model stream so the missing-terminal-event defect becomes a clean
 * stop. Chunks pass through unchanged until the stream either ends normally
 * or ends with the defect; in the defect case a stop finish is emitted
 * instead of the error. Streams that produced no content keep their error —
 * an empty turn is a real failure, not a truncation artifact.
 * @param upstream - the adapter chunk stream.
 * @param signal - a cancelled request must keep its original outcome.
 * @returns the corrected chunk stream.
 */
export async function* fixTruncatedStream(upstream, signal) {
    // block-end contains the authoritative text. Never infer completion from
    // reasoning alone, pending tool arguments, or an unfinished text block.
    const pending = new Set();
    let visible = false;
    let hasTool = false;
    const canRepair = () => visible && !hasTool && !signal?.aborted && pending.size === 0;
    let finished = false;
    try {
        for await (const chunk of upstream) {
            switch (chunk.type) {
                case 'block-start':
                    if (chunk.blockType === 'tool-call')
                        hasTool = true;
                    pending.add(chunk.index);
                    break;
                case 'tool-call-delta':
                    hasTool = true;
                    break;
                case 'text-delta':
                case 'reasoning-delta':
                    pending.add(chunk.index);
                    break;
                case 'block-end':
                    pending.delete(chunk.index);
                    if (chunk.block.type === 'tool-call')
                        hasTool = true;
                    if (chunk.block.type === 'text' && chunk.block.text.trim())
                        visible = true;
                    break;
                case 'finish':
                    finished = true;
                    if (canRepair() && isMissingTerminalEvent(chunk)) {
                        yield { ...chunk, reason: { kind: 'stop' } };
                        return;
                    }
                    break;
            }
            yield chunk;
        }
    }
    catch (error) {
        // pi-ai can throw STREAM_CLOSED rather than yielding an error finish.
        if (!finished && canRepair() && error instanceof Error && 'code' in error &&
            error.code === 'STREAM_CLOSED' && error.message === 'pi-ai event stream ended without done/error') {
            yield { type: 'finish', reason: { kind: 'stop' } };
            return;
        }
        throw error;
    }
}
