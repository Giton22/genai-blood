import * as ai from 'ai';

const providerMetadata = { vendor: { id: 'm' } };
const call = { toolCallId: 'c', toolName: 'sum', input: { a: 2 }, type: 'tool-call' };
const file = { base64: 'AA==', mediaType: 'image/png' };
const parts = [
  ...['start','start-step','reset-step','ping','raw','tool-input-end','finish-step','finish'].map(type => ({type})),
  { type: 'abort', reason: 'cancelled' },
  { type: 'finish', finishReason: 'tool-calls', totalUsage: {} },
  { type: 'finish-step', runningToolResults: [], lateToolCallIds: ['a'] },
  { type: 'custom', kind: 'app.note', providerMetadata },
  { type: 'source', sourceType: 'url', id: 'a', title: 'Link', url: 'https://example.com/', providerMetadata },
  { type: 'source', sourceType: 'document', id: 'b', mediaType: 'text/plain', filename: 'f', title: 'File' },
  ...['text','reasoning'].flatMap(prefix=>['start','delta','end'].map(suffix=>({
    type: prefix+'-'+suffix, id: 'a', text: '🚀', providerMetadata, citations: [{ sourceId:'a', startIndex:0, endIndex:1 }],
  }))),
  { type: 'file', file, providerMetadata }, { type: 'reasoning-file', file },
  { type: 'tool-input-delta', id: 'c', delta: '{"a":' },
  { type: 'tool-approval-request', approvalId: 'a', toolCall: call },
  { type: 'tool-approval-request', approvalId: 'b', toolCall: call, reason: 'why', signature: 'sig', isAutomatic: false },
  { type: 'tool-approval-response', approvalId: 'a', approved: false, reason: 'no', providerExecuted: false },
  { type: 'tool-output-denied', toolCallId: 'c' },
  { type: 'error', error: 'private' },
  { type: 'steering-message', id: 'n', message: { role:'user', content:'go' } },
  { type: 'steering-message', id: 's', message: { role:'user', content:[
    { type:'text', text:'hello', providerOptions:providerMetadata },
    { type:'image', image:'data:image/png;base64,QQ==', mediaType:'image/jpeg' },
    { type:'image', image:'QQ==' },
    { type:'image', image:'https://example.com/a.png' },
    { type:'file', mediaType:'text/plain', data:{type:'text',text:'Hi 🌙'}, filename:'hello' },
    { type:'file', mediaType:'text/plain', data:{type:'data',data:'AA=='} },
    { type:'file', mediaType:'text/plain', data:{type:'reference',reference:{openai:'file-123'}} },
    { type:'file', mediaType:'text/plain', data:{openai:'file-456'}, providerOptions:providerMetadata },
  ] } },
];
for (const providerExecuted of [undefined,true,false]) {
  const full = { ...call, providerExecuted, dynamic:false, title:'Sum', providerMetadata, toolMetadata:{ key:1 } };
  parts.push(full, { ...full, input:null, dynamic:true }, { ...full, type:'tool-input-start', id:'c', inputEncoding:'json' },
    { ...full, type:'tool-result', output: { value:2 }, preliminary:false }, { ...full, type:'tool-result' });
  for (const error of ['invalid', { code:'bad', retry:false }, 42, false, null]) {
    parts.push({ ...full, invalid:true, error }, { ...full, type:'tool-error', error });
  }
}
parts.push(
  { type:'text-start', id:null }, { type:'text-delta', id:null, text:'x' }, { type:'text-delta', id:'a', text:null },
  { type:'text-end', id:null }, { type:'reasoning-start', id:null }, { type:'reasoning-delta', id:null, text:null },
  { type:'reasoning-end', id:null }, { type:'custom', kind:null },
  { type:'tool-input-start', id:null, toolName:null }, { type:'tool-input-delta', id:null, delta:null },
  { type:'tool-call', toolCallId:null, toolName:null, input:null },
  { type:'tool-call', toolCallId:'c', toolName:'sum', input:{}, invalid:1, error:'bad' },
  { type:'tool-call', toolCallId:'c', toolName:'sum', input:{}, invalid:'x', error:'bad' },
  { type:'tool-call', toolCallId:'c', toolName:'sum', input:{}, invalid:{}, error:'bad' },
  { type:'tool-call', toolCallId:'c', toolName:'sum', input:{}, invalid:false, error:'bad' },
  { type:'tool-error', toolCallId:null, error:null }, { type:'tool-error', toolCallId:'c', providerExecuted:true },
  { type:'tool-error', toolCallId:'c', providerExecuted:true, error:null },
  { type:'tool-error', toolCallId:'c', providerExecuted:'yes', error:'x' },
  { type:'tool-error', toolCallId:'c', providerExecuted:1, error:'x' },
  { type:'tool-result', toolCallId:null, output:null },
  { type:'tool-approval-request', approvalId:null, toolCall:{ toolCallId:null, input:null } },
  { type:'tool-approval-request', approvalId:'a', toolCall:{ toolCallId:'c' }, isAutomatic:true, signature:'s', reason:'r' },
  { type:'tool-approval-response', approvalId:null, approved:null },
  { type:'tool-approval-response', approvalId:'a', approved:true, reason:null, providerExecuted:null },
  { type:'tool-output-denied', toolCallId:null }, { type:'finish', finishReason:null },
  { type:'finish-step', runningToolResults:false, lateToolCallIds:false },
  { type:'finish-step', runningToolResults:[], lateToolCallIds:[] },
  { type:'finish-step', runningToolResults:0, lateToolCallIds:'' },
  { type:'steering-message', id:null, message:{ content:'go' } },
  { type:'steering-message', id:'s', message:{ content:[
    { type:'text', text:null, providerOptions:null },
    { type:'text', text:'hi', providerOptions:{ a:1 } },
    { type:'image', image:'https://example.com', mediaType:null },
    { type:'image', image:'https://example.com/a b', mediaType:null },
    { type:'file', data:'not a url', filename:null },
    { type:'file', data:'https://example.com/a/../b', filename:'' },
    { type:'file', data:{ type:'text', text:null }, mediaType:'text/plain' },
    { type:'file', data:{ type:'text' }, mediaType:'text/plain' },
    { type:'file', data:{ type:'reference' }, mediaType:'text/plain' },
    { type:'file', data:{ type:'reference', reference:null }, mediaType:'text/plain' },
    { type:'file', data:{ type:'url', url:'data:text/plain;base64,QQ==' }, mediaType:'text/plain' },
    { type:'file', data:{ type:'url', url:'https://example.com/a/../b' }, mediaType:'text/plain' },
    { type:'file', data:{ type:'data', data:'QQ==' }, mediaType:'text/plain' },
    { type:'file', data:'data:', mediaType:'text/plain' },
    { type:'file', data:'data:image/png;base64,QQ==', mediaType:null },
  ] } },
  { type:'source', sourceType:'url', id:null, url:null, title:null },
  { type:'source', sourceType:'document', id:'d', mediaType:null, title:null, filename:null },
  { type:'file', file:{ mediaType:null, base64:null } }, { type:'file', file:{} },
  { type:'file', file:{ mediaType:'text/plain' } }, { type:'reasoning-file', file:{} },
);

const settings = [
  {}, { sendStart:false, sendFinish:false, sendReasoning:false },
  { sendSources:true, responseMessageId:'reply', messageMetadata:{ id:17 } },
  { tools:{sum:{ type:'dynamic' }}, custom:true }, { tools:{sum:{}}, redactToolErrors:true },
  { custom:true, redactToolErrors:false }, { custom:true, redactToolErrors:true },
];
const mask = () => 'masked';
export function testUIChunks(compare) {
  compare('ui-chunk', parts.flatMap(part => settings.map(s => [part,s])), ([part,s]) =>
    JSON.parse(JSON.stringify(ai.toUIMessageChunk(part, { ...s, onError:s.custom ? mask : undefined }) ?? null)));
}

export async function testUIStreams(compareAsync) {
  const assistant = { role:'assistant', id:'earlier', parts:[{ type:'text', text:'original' }] };
  const user = { role:'user', id:'user', parts:[{ type:'text', text:'go' }] };
  const start = { type:'start' }, step = { type:'start-step' }, done = { type:'finish-step' };
  const finish = { type:'finish', finishReason:'stop' };
  const error = { type:'error', error:'one' };
  const invalid = { ...call, invalid:true, error:'invalid' };
  const failure = { ...call, type:'tool-error', error:'invalid' };
  const text = [{ type:'text-start', id:'x' }, { type:'text-delta', id:'x', text:'ok' }, { type:'text-end', id:'x' }];
  const reasoning = [{ type:'reasoning-start', id:'r' }, { type:'reasoning-end', id:'r' }];
  const examples = [
    [start,step,...text,done,finish],
    [start,step,invalid,failure,done,step,...reasoning,done,finish],
    [start,step,call,{ ...call,type:'tool-result', output:3 },done,step,...text,done,finish],
    [start,step,call,failure,{ type:'reset-step' },done,step,...reasoning,done,finish],
    [start,step,call,{ type:'tool-approval-request', toolCall:call, approvalId:'req' },done,finish],
    [start,{ type:'ping' },{ type:'raw' },{ type:'source', sourceType:'url', id:'a', url:'https://example.com/' },finish],
    [start,step,...text,{ type:'abort', reason:'stopped' }],
    [start,error,{ ...error,error:'two' }], [start,error,finish], [start,step,...text], [],
  ];
  const cases = [];
  for (const originalMessages of [undefined,[],[user],[user,assistant]]) {
    for (const options of [{}, { metadata:true, custom:true, responseMessageId:'reply', sendSources:true },
      { metadata:true, sendReasoning:false, sendStart:false, sendFinish:false, responseMessageId:'id' }]) {
      for (const track of [false,true]) {
        for (const parts of examples) cases.push([parts,{ ...options, originalMessages, track }]);
      }
      cases.push([[invalid,{ ...failure, providerExecuted:true },failure,failure],{ ...options,originalMessages }]);
    }
  }

  for (const originalMessages of [undefined,[user],[user,assistant]]) {
    cases.push([[start],{ cancel:true, track:true, originalMessages }]);
    for (const part of [text[1],reasoning[1],failure,{ type:'unknown' }]) {
      cases.push([[part],{ fail:true, track:true, originalMessages }]);
    }
  }

  await compareAsync('ui-conversion',cases,async ([parts,s]) => {
    const result = { chunks:[], steps:[], warning:false };
    const previous = globalThis.AI_SDK_LOG_WARNINGS;
    globalThis.AI_SDK_LOG_WARNINGS = ({warnings}) => {
      if (warnings.some(w => w.message?.includes('error text sent to the UI'))) result.warning = true;
    };
    try {
      const converted = ai.toUIMessageStream({
        ...s,
        stream: new ReadableStream({ start(c) { for (const part of parts) c.enqueue(part); if (!s.cancel) c.close(); } }),
        messageMetadata:s.metadata ? ({part})=>({ part:part.type }) : undefined,
        generateMessageId:s.responseMessageId ? ()=>s.responseMessageId : undefined,
        onError:s.custom ? mask : undefined,
        onStepEnd:s.track ? event=>{ result.steps.push(event); } : undefined,
        onEnd:s.track ? event=>{ result.end = event; } : undefined,
      });
      const reader = converted.getReader();
      try {
        while (true) {
          const { value,done } = await reader.read();
          if (done) break;
          result.chunks.push(value);
          if (s.cancel) { await reader.cancel(); break; }
        }
        if (s.fail) throw new Error('SDK accepted invalid part');
      } catch (e) {
        if (!s.fail || result.end?.outcome.error !== e) throw e;
        const { name,message,chunkType,chunkId } = e;
        result.end.outcome.error = { name,message,chunkType,chunkId };
      }
      return result;
    } finally { globalThis.AI_SDK_LOG_WARNINGS = previous; }
  });
}
