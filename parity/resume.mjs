import * as ai from 'ai';
import * as ui from 'ai/ui';

export async function testResume(compareAsync) {
  const toolCallId='c';
  const id='id';
  const step={type:'start-step'};
  const done={type:'finish-step'};
  const reset={type:'reset-step'};
  const delta={type:'tool-input-delta',toolCallId,inputTextDelta:'abc'};
  const input={type:'tool-input-available',toolCallId,toolName:'run',input:{}};
  const text={type:'text-start',id};
  const start={type:'tool-input-start',toolCallId,toolName:'run'};
  const result={type:'tool-output-available',toolCallId,output:1};
  const running={type:'tool-result',toolCallId,toolName:'run',output:{type:'text',value:'running'}};
  const cases=[
    [text,{type:'text-end',id,citations:[{source:{type:'source',sourceType:'url',id:'s',url:'https://example.invalid'}}]}],
    [input,{type:'tool-approval-request',toolCallId,approvalId:'approval',reason:'why',approvalDescriptor:{ok:false},
      inputSchemaInput:null,signature:'signed',isAutomatic:true},
      {type:'tool-approval-response',approvalId:'approval',approved:true,reason:'yes',providerExecuted:true},result],
    [step,reset],[step,input,step,{...done,runningToolResults:[running],lateToolCallIds:['next']}],
    [step,input,{...done,runningToolResults:[running]},{...done,runningToolResults:[running]}],
    [step,input,done,result],[{type:'error',errorText:'oops'},text],
    [input,delta],[start,reset,delta],[input,reset,result],
    [text,{type:'start',messageId:'b'}],
    ...['text','reasoning'].flatMap(kind=>[
      [{type:kind+'-start',id},step,done,{type:kind+'-delta',id,delta:'hi'},{type:kind+'-end',id}],
      [{type:kind+'-delta',id,delta:'hi'}],[{type:kind+'-end',id}],
      [{type:kind+'-start',id},reset,{type:kind+'-end',id}],
    ]),
    ...[delta,result,{type:'tool-approval-request',toolCallId,approvalId:'approval'},
      {type:'tool-approval-response',approvalId:'approval',approved:true},
      {type:'tool-output-error',toolCallId,errorText:'oops'},
      {type:'tool-output-denied',toolCallId}].map(event=>[event,text]),
  ].map(events=>[undefined,events]);
  for(const dynamic of [true,false]) for(const inputEncoding of ['json','text']) {
    const tool=dynamic?{type:'dynamic-tool',toolName:'run'}:{type:'tool-run'};
    const part={...tool,state:'input-streaming',toolCallId,inputEncoding,rawInput:'"x'};
    const message={role:'assistant',id:'m',metadata:{a:1},parts:[part]};
    const append={...delta,inputTextDelta:'yz"'};
    cases.push([message,[append,{...input,dynamic},result]],
      [{...message,parts:[part,{type:'step-start'}]},[delta]],
      [message,[{type:'start',messageId:'m'},append]],
      [message,[{type:'start',messageId:'other'},append]],
      [undefined,[{...start,dynamic,inputEncoding},delta,{...input,dynamic},delta]]);
  }
  const meta={providerMetadata:{vendor:{key:'value'}},toolMetadata:{a:42},providerExecuted:true,title:'job'};
  const rejected={type:'tool-input-error',toolCallId,toolName:'fail',input:'bad',errorText:'oops',...meta};
  const err={type:'tool-output-error',toolCallId,errorText:'oops',providerMetadata:meta.providerMetadata};
  const denied={type:'tool-output-denied',toolCallId};
  const approval={type:'tool-approval-request',toolCallId,approvalId:'approval'};
  const response={type:'tool-approval-response',approvalId:'approval',approved:false};
  for(const dynamic of [true,false]) for(const nextDynamic of [true,false]) {
    const open={...start,...meta,dynamic,inputEncoding:'text'};
    const ready={...input,dynamic,...meta};
    const next={...input,dynamic:nextDynamic,toolName:'new',input:42};
    for(const prefix of [[open,delta],[ready],[step,open,delta,step],[step,ready,done,step],[step,ready,step,next,step]]) {
      for(const tail of [[result],[err],[denied],[approval,response,denied],[{...done,runningToolResults:[running]}],
        [next,result],[next,err],[next,{...start,dynamic:nextDynamic},delta],[next,delta],[delta],
        [{...rejected,dynamic:nextDynamic}],[next,{...rejected,dynamic}],[next,step,next,step,result],
        [next,approval,step,ready,response],[next,reset,result]]) {
        cases.push([undefined,[...prefix,...tail]]);
      }
    }
  }
  for(const item of [{type:'file',mediaType:'image/png',url:'file',filename:'f'},
    {type:'reasoning-file',mediaType:'image/png',url:'file',filename:'f'},{type:'custom',kind:'x'},
    {type:'source-url',sourceId:'s',url:'u'},{type:'source-document',sourceId:'s',title:'t',mediaType:'text/plain'},
    {type:'steering-message',id:'s',parts:[{type:'text',text:'Hi',extra:42}]}]) {
    cases.push([undefined,[{...item,...meta,extra:'ignored'}]]);
  }
  const a={type:'data-x',data:1,extra:true};
  for(const first of [a,{...a,id:''},{...a,id:'foo'}]) for(const second of [a,{...a,id:''},{...a,id:'foo'}]) {
    cases.push([undefined,[first,{...second,data:2,extra:false,transient:false}]]);
  }
  cases.push([{id:'m',role:'assistant',extension:{a:1},parts:[]},[text,step,input]]);
  for(const sdk of [ai,ui]) await compareAsync('resume-reader',cases,async ([message,events])=>{
    const errors=[];
    const stream=ReadableStream.from(structuredClone(events));
    const snapshots=await Array.fromAsync(sdk.readUIMessageStream({message:structuredClone(message),stream,
      onError:error=>errors.push({...error,name:error.name,message:error.message})}));
    return [snapshots,errors];
  });
}
