import * as ai from 'ai';
import * as ui from 'ai/ui';

const source={type:'source',sourceType:'url',id:'s',url:'https://example.invalid'};
const document={type:'source',sourceType:'document',id:'d',mediaType:'text/plain',title:'Doc'};
const running={type:'tool-result',toolCallId:'c',toolName:'run',output:{type:'text',value:'ready'}};
const bases=[
  ...['start','start-step','finish-step','reset-step','finish','abort','message-metadata','data-a'].map(type=>({type})),
  ...['reasoning-start','reasoning-end','text-start','text-end'].map(type=>({type,id:'a'})),
  ...['reasoning-delta','text-delta'].map(type=>({type,id:'a',delta:'abc'})),
  ...['file','reasoning-file'].map(type=>({type,url:'data:,',mediaType:'text/plain'})),
  {type:'custom',kind:'a.b'},{type:'source-url',sourceId:'a',url:'demo'},
  {type:'source-document',sourceId:'b',mediaType:'text/plain',title:'Doc'},
  {type:'error',errorText:'oops'},{type:'steering-message',id:'a',parts:[{type:'text',text:'Hi'}]},
  ...['tool-input-start','tool-input-available','tool-input-error'].map(type=>({type,toolCallId:'c',toolName:'run',errorText:'oops'})),
  {type:'tool-input-delta',toolCallId:'c',inputTextDelta:'abc'},
  {type:'tool-approval-request',toolCallId:'c',approvalId:'a'},
  {type:'tool-approval-response',approvalId:'a',approved:true},
  ...['tool-output-available','tool-output-denied','tool-output-error'].map(type=>({type,toolCallId:'c',errorText:'oops'})),
];

export async function testChunks(compareAsync) {
  const cases=[...bases];
  for(const base of bases) {
    for(const key of Object.keys(base)) {
      const copy={...base};
      delete copy[key];
      cases.push(copy);
    }
    const keys=new Set([...Object.keys(base),'title','providerMetadata','toolMetadata','filename','isAutomatic',
      'inputEncoding','providerExecuted','reason','signature','dynamic','preliminary','transient','providerReference',
      'messageId','finishReason','citations','runningToolResults','lateToolCallIds']);
    for(const key of keys) for(const value of [null,1,false,'abc',{m:1},[]]) cases.push({...base,[key]:value});
  }
  for(const citations of [[{source}],[{source:document}],[{source,startIndex:1,endIndex:2,citedText:'hi'}],
    [{source,startIndex:-1}],[{source,endIndex:0.1}],[{source:{...source,providerMetadata:{m:1}}}],
    [{source:document,citedText:false}],[{},{}]]) cases.push({type:'text-end',id:'a',citations});
  for(const runningToolResults of [[running],[{}],[running,null],[{...running,output:{type:'json',value:1}}]]) {
    cases.push({type:'finish-step',runningToolResults});
  }
  for(const sdk of [ai,ui]) {
    const schema=sdk.uiMessageChunkSchema();
    await compareAsync('chunk-valid',cases,async chunk=>(await schema.validate(chunk)).success);
  }
}
