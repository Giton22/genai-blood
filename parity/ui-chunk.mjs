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
