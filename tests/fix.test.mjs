/**
 * Unit tests for the stream-termination fix (dsh-model-fix).
 *
 * Run against the built output: `pnpm build && pnpm test`.
 * @module dsh-model-fix/tests
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixTruncatedStream, isMissingTerminalEvent } from '../lib/fix.js'

const content = [
  { type: 'block-start', index: 0, blockType: 'text' },
  { type: 'text-delta', index: 0, text: '你好' },
  { type: 'block-end', index: 0, block: { type: 'text', text: '你好' } },
]

const transportTruncation = {
  type: 'finish',
  reason: {
    kind: 'error',
    failure: { message: 'Stream ended without finish_reason', code: 'TRANSPORT' },
  },
}

async function collect(stream) {
  const out = []
  for await (const chunk of stream) out.push(chunk)
  return out
}

test('isMissingTerminalEvent: recognizes the muse-spark defect finish', () => {
  assert.equal(isMissingTerminalEvent(transportTruncation), true)
  assert.equal(isMissingTerminalEvent({
    type: 'finish',
    reason: { kind: 'error', failure: { message: 'pi-ai event stream ended without done/error', code: 'STREAM_CLOSED' } },
  }), true)
})

test('isMissingTerminalEvent: rejects non-error, non-truncation, real-transport finishes', () => {
  assert.equal(isMissingTerminalEvent({ type: 'finish', reason: { kind: 'stop' } }), false)
  assert.equal(isMissingTerminalEvent({
    type: 'finish',
    reason: { kind: 'error', failure: { message: 'SocketError: other side closed', code: 'TRANSPORT' } },
  }), false)
  assert.equal(isMissingTerminalEvent({
    type: 'finish',
    reason: { kind: 'error', failure: { message: 'unauthorized', code: 'AUTH' } },
  }), false)
})

test('fixTruncatedStream: content + truncation error becomes clean stop', async () => {
  const out = await collect(fixTruncatedStream([...content, transportTruncation]))
  assert.deepEqual(out.slice(0, -1), content)
  assert.deepEqual(out.at(-1), { type: 'finish', reason: { kind: 'stop' } })
})

test('fixTruncatedStream: STREAM_CLOSED truncation after content also becomes stop', async () => {
  const out = await collect(fixTruncatedStream([...content, {
    type: 'finish',
    reason: { kind: 'error', failure: { message: 'stream ended without a terminal event', code: 'STREAM_CLOSED' } },
  }]))
  assert.deepEqual(out.at(-1), { type: 'finish', reason: { kind: 'stop' } })
})

test('fixTruncatedStream: truncation error WITHOUT content passes through', async () => {
  const out = await collect(fixTruncatedStream([transportTruncation]))
  assert.equal(out.length, 1)
  assert.deepEqual(out[0], transportTruncation)
})

test('fixTruncatedStream: real transport failure after content passes through', async () => {
  const real = {
    type: 'finish',
    reason: { kind: 'error', failure: { message: 'SocketError: other side closed', code: 'TRANSPORT' } },
  }
  const out = await collect(fixTruncatedStream([...content, real]))
  assert.equal(out.length, content.length + 1)
  assert.deepEqual(out.at(-1), real)
})

test('fixTruncatedStream: AUTH error after content passes through', async () => {
  const auth = { type: 'finish', reason: { kind: 'error', failure: { message: '401 unauthorized', code: 'AUTH' } } }
  const out = await collect(fixTruncatedStream([...content, auth]))
  assert.deepEqual(out.at(-1), auth)
})

test('fixTruncatedStream: normal stop finish passes through untouched', async () => {
  const stop = { type: 'finish', reason: { kind: 'stop' } }
  const out = await collect(fixTruncatedStream([...content, stop]))
  assert.deepEqual(out, [...content, stop])
})

test('fixTruncatedStream: reasoning-only content preserves the failure', async () => {
  const reasoning = [
    { type: 'block-start', index: 0, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 0, text: 'think…' },
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'think…' } },
  ]
  const out = await collect(fixTruncatedStream([...reasoning, transportTruncation]))
  assert.deepEqual(out.at(-1), transportTruncation)
})

test('fixTruncatedStream: usage chunk before the finish passes through', async () => {
  const usage = { type: 'usage', usage: { inputTokens: 5, outputTokens: 3 } }
  const out = await collect(fixTruncatedStream([...content, usage, transportTruncation]))
  assert.equal(out.at(-2).type, 'usage')
  assert.deepEqual(out.at(-1), { type: 'finish', reason: { kind: 'stop' } })
})

test('pending text, blank text and tool calls retain errors', async () => {
  for (const rows of [
    content.slice(0,2),
    [{type:'block-end',index:0,block:{type:'text',text:'   '}}],
    [...content,{type:'tool-call-delta',index:1,argumentsDelta:'{}'}],
    [...content,{type:'block-end',index:1,block:{type:'tool-call'}}],
    [...content,{type:'block-start',index:1,blockType:'reasoning'}],
  ]) {
    const chunks=[...rows,transportTruncation]
    assert.deepEqual(await collect(fixTruncatedStream(chunks)), chunks)
  }
})
test('unrelated messages and cancellations pass through', async () => {
  const abort = AbortSignal.abort()
  assert.equal((await collect(fixTruncatedStream([...content,transportTruncation], abort))).at(-1),transportTruncation)
  const other=structuredClone(transportTruncation)
  other.reason.failure.message='stream ended before response headers'
  assert.equal(isMissingTerminalEvent(other),false)
})
test('preserves replay metadata and closes upstream on repair',async()=>{
  let closed=false
  const replayState={sample:true}
  async function* source() {
    try {yield* content; yield {...transportTruncation,replayState}}
    finally {closed=true}
  }
  assert.deepEqual((await collect(fixTruncatedStream(source()))).at(-1),{type:'finish',reason:{kind:'stop'},replayState})
  assert.ok(closed)
})
test('Cordis entry respects provider and model selection',async()=>{
  const {apply}=await import('../lib/index.js')
  let hook, warning
  const host={on(event,fn){assert.equal(event,'llm/stream');hook=fn},logger:{warn(s){warning=s}}}
  apply(host,{modelPattern:'[',providers:[]})
  assert.ok(warning)
  assert.equal(hook,undefined)
  apply(host,{modelPattern:'^muse-spark',providers:['test']})
  for (const [provider,model,expected] of [['test','muse-spark-1','stop'],['other','muse-spark-1','error'],['test','different','error']]) {
    const out=await collect(hook({provider,model},()=>[...content,transportTruncation]))
    assert.equal(out.at(-1).reason.kind,expected)
  }
})

test('DSH pi-ai thrown STREAM_CLOSED is repaired only after a complete text block',async()=>{
  const error=Object.assign(Error('pi-ai event stream ended without done/error'),{code:'STREAM_CLOSED'})
  async function* stream(rows) { yield* rows; throw error }
  assert.equal((await collect(fixTruncatedStream(stream(content)))).at(-1).reason.kind,'stop')
  await assert.rejects(collect(fixTruncatedStream(stream(content.slice(0,2)))),e=>e===error)
  await assert.rejects(collect(fixTruncatedStream(stream(content),AbortSignal.abort())),e=>e===error)
})
