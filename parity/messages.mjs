import * as ai from 'ai';

export function testSchemas(compare) {
  const cases = [null, {}, false, {role:'invalid',content:'hi'}];
  const roles = ['system','user','assistant','tool'];
  const file = {type:'file',data:'AA==',mediaType:'image/png',filename:'f'};
  const ref = {openai:'f'};
  const call = {type:'tool-call',toolCallId:'a',toolName:'b',input:{n:1},providerExecuted:false};
  const text = {type:'text',text:'Hi'};
  const result = output=>({...call,type:'tool-result',output});
  const data = ['foo',null,ref,{type:'data',data:'abc',extra:42},{type:'text',text:'a',extra:42},
    {type:'reference',reference:ref},{type:'url',url:'str'},[1]];
  const parts = [text,{...text,type:'reasoning'}, {...text,type:'custom',kind:'x'},
    ...data.flatMap(data=>[{...file,data},{...file,data,type:'reasoning-file'},{type:'image',image:data}]),
    call, {type:'tool-approval-request',approvalId:'p',toolCallId:'a',signature:'s',reason:'r',isAutomatic:true},
    {type:'tool-approval-response',approvalId:'p',approved:true,reason:'r'},
    ...['text','json','error-text','error-json','execution-denied','content','other'].flatMap(type=>
      ['hi',false,null,{},[],[text]].map(value=>result({type,value}))),
    ...['text','json','error-text','error-json','execution-denied','content'].flatMap(type=>
      [{a:{b:1}},{a:1},null,'x'].map(providerOptions=>result({type,value:type === 'content' ? [text] : 'v',reason:'r',providerOptions,extra:1}))),
    ...['text','file','file-data','file-url','file-id','image-data','image-url','image-file-id',
      'image-file-reference','file-reference','custom','unrecognized'].flatMap(type=>
      [file.data,{type:'text',text:'xyz'}].map(data=>result({type:'content',value:[{...file,data,type,
        url:'https://example.invalid',fileId:ref,providerReference:ref,text:'file'}]})))];
  for (const role of roles) {
    for (const content of ['', 0,[],[null],null,{},'ok',[text],[call]]) {
      for (const extra of [{summary:false},{summary:'no'},{providerOptions:{a:null}},{providerOptions:{a:{}}}]) {
        cases.push({role,content,...extra,extra:true});
      }
    }
    for (const part of parts) {
      cases.push({role,content:[{...part,extra:'ignored',providerOptions:{a:{b:1}}}]});
      cases.push({role,content:[{...part,providerOptions:false}]});
      for (const key of Object.keys(part)) {
        const copy = {...part};
        delete copy[key];
        cases.push({role,content:[copy]});
        for (const wrong of [null,1,'other',true,{},[]]) cases.push({role,content:[{...part,[key]:wrong}]});
      }
    }
  }
  const schemas = [ai.modelMessageSchema,...roles.map(role=>ai[role+'ModelMessageSchema'])];
  compare('message-schema',cases,value=>schemas.map(schema=>schema.safeParse(value).data ?? null));
}
