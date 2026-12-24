import {run, project} from './replay-agent.mjs';
import {compareRequests} from './provider-options.mjs';

const use=(city='Rome',extra={})=>({recipient_name:'functions.lookup',parameters:{city,...extra}});
const settings=[undefined,{previousResponseId:'r'},{conversation:'c'},{store:false}];

/** Function calls that OpenAI wraps in an undeclared call to `parallel`. */
export async function testParallelCalls(compare){
  const cases=[],usage={input_tokens:3,output_tokens:2,total_tokens:5};
  const wrap=uses=>JSON.stringify({tool_uses:uses});
  const inputs=[wrap([use()]),wrap([use(),use(),use()]),`{ "tool_uses" : [ {"recipient_name":"functions.lookup","parameters":{"city":"Rome","n":1.0,"2":true,"1":null}} ] }`,
    wrap([]),wrap([use(),{recipient_name:'functions.other',parameters:{}}]),wrap([{...use(),recipient_name:'lookup'}]),wrap([{...use(),recipient_name:'functions.'}]),
    wrap([{recipient_name:'functions.lookup'}]),wrap([{...use(),parameters:[]}]),wrap([null]),wrap({a:1}),'[]','{','','{"tool_uses":[{"recipient_name":"functions.lookup","parameters":{"city":"Rome","__proto__":1}}]}'];
  const item=(value,extra)=>({type:'function_call',status:'completed',id:'fc_p',call_id:'p',name:'parallel',arguments:value,...extra});
  const local={type:'function_call',status:'completed',id:'fc_a',call_id:'a',name:'lookup',arguments:'{"city":"Rome"}'};
  const say={type:'message',id:'msg_1',role:'assistant',content:[{type:'output_text',text:'ok',annotations:[]}]};
  const json=output=>({status:200,headers:{'content-type':'application/json'},body:JSON.stringify({id:'r',created_at:1700000000,model:'gpt-5',output,usage})});
  const sse=(items,{split,skip,end=true,bad})=>{
    const frames=[];
    for(const [output_index,done] of items.entries()){
      if(done.type==='message'){
        frames.push({type:'response.output_item.added',output_index,item:{type:'message',id:done.id}},{type:'response.output_text.delta',output_index,item_id:done.id,delta:'ok'},{type:'response.output_item.done',output_index,item:done});
        continue;
      }
      if(!skip)frames.push({type:'response.output_item.added',output_index,item:{...done,arguments:''}});
      if(split)for(const delta of [done.arguments.slice(0,5),'',done.arguments.slice(5)])frames.push({type:'response.function_call_arguments.delta',output_index,item_id:done.id,delta});
      if(end)frames.push({type:'response.output_item.done',output_index,item:bad?{...done,status:undefined}:done});
    }
    frames.push({type:'response.completed',response:{usage}});
    return {status:200,headers:{'content-type':'text/event-stream'},body:frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')};
  };
  for(const input of inputs)for(const openai of settings)for(const extra of [{},{namespace:'n',async:true}])for(const around of [false,true]){
    const items=around?[say,local,item(input,extra),{...local,id:'fc_b',call_id:'b'}]:[item(input,extra)];
    const base={provider:'responses',id:'gpt-5',wide:!input.includes('"parameters":[]'),providerOptions:openai&&{openai}};
    cases.push({...base,buffered:true,first:{attempts:[json(items)]},second:{attempts:[json([say]),json([say])]}});
    for(const shape of [{split:true},{},{split:true,skip:true},{split:true,end:false},{split:true,bad:true}])for(const noReplay of [true,undefined])
      cases.push({...base,noReplay,first:{attempts:[sse(items,shape),sse(items,shape)]},second:{attempts:[sse([say],{}),sse([say],{})]}});
  }
  for(let start=0;start<cases.length;start+=480)await compare('replay-agent',cases.slice(start,start+480),run,project);
}

/** Chained requests send the results of wrapped calls back as one output. */
export async function testParallelHistory(compare){
  const rows=[],origin=(index,count=2,extra={})=>({itemId:'fc_p',toolCallId:'p',toolName:'parallel',...(index===0&&{input:'{"x":1}'}),index,count,...extra});
  const text=value=>({type:'text',value}),mark={promptCacheBreakpoint:{mode:'explicit'}};
  const outputs=[[text('a'),text('b')],[{type:'json',value:{a:1}},{type:'json',value:'x'}],[{type:'error-text',value:'a'},{type:'error-json',value:{b:1}}],[{type:'execution-denied'},{type:'execution-denied',reason:'No'}],
    [{type:'execution-denied',providerOptions:{openai:{approvalId:'ap'}}},text('b')],[{type:'content',value:[{type:'text',text:'a'}]},{type:'content',value:[{type:'text',text:'a',providerOptions:{openai:mark}},{type:'file',mediaType:'image/png',data:{type:'data',data:'iVBO'}}]}],
    [{type:'content',value:[]},text('')]];
  const add=(metadata,{options=[{previousResponseId:'r'},{conversation:'c'},{},{previousResponseId:'r',store:false}],output=outputs[0],results=metadata,order=metadata.map((_,i)=>i),split=false,extra=()=>({}),names=[]}={})=>{
    const own=(value,more)=>value||more?{providerOptions:{openai:{...(value&&{parallelToolCall:value}),...more}}}:{};
    const parts=order.map(i=>({type:'tool-result',toolCallId:'p_'+i,toolName:names[i]??'lookup',output:output[i]??text('c'),...own(results[i],extra(i))}));
    for(const openai of options)for(const id of ['gpt-5.5','gpt-4.1-mini'])rows.push({provider:'responses',id,tools:true,providerOptions:{openai},messages:[{role:'user',content:'Hi'},
      {role:'assistant',content:[{type:'text',text:'x'},...metadata.map((value,i)=>({type:'tool-call',toolCallId:'p_'+i,toolName:names[i]??'lookup',input:{city:'Rome'},...own(value,{itemId:'fc_'+i})}))]},
      ...(split?parts.map(part=>({role:'tool',content:[part]})):[{role:'tool',content:parts}]),{role:'user',content:'More'}]});
  };
  for(const output of outputs){
    add([origin(0),origin(1)],{output});add([origin(0),origin(1)],{output,order:[1,0],split:true});
    add([origin(0),origin(1)],{output,extra:()=>mark});add([origin(0),origin(1)],{output,extra:i=>i?mark:undefined});
  }
  add([origin(0,1)]);add([origin(0,3),origin(1,3),origin(2,3)]);add([origin(0),origin(1),undefined]);add([origin(0,3),origin(1,3)]);
  // A second wrapper, and wrappers that do not agree.
  const other={toolCallId:'q',input:'{"y":1}'};
  add([origin(0),origin(0,2,other),origin(1),origin(1,2,{...other,input:undefined})]);
  for(const bad of [{itemId:'z'},{toolCallId:'z'},{toolName:'z'},{input:'z'},{count:3},{index:0},{index:-1},{index:0.5},{index:'1'},{index:1.0},{count:1},{count:null},{itemId:1},{input:null},{input:'{"x":1}'}]){
    add([origin(0),origin(1,2,bad)]);add([origin(0),origin(1,2,bad)],{results:[origin(0),origin(1)]});add([origin(0),origin(1)],{results:[origin(0),origin(1,2,bad)]});
  }
  add([origin(0,2,{input:undefined}),origin(1)]);add([origin(0),origin(1,2,{input:'{"x":1}'})]);
  add([origin(0),origin(1)],{results:[]});add([undefined,undefined],{results:[origin(0),origin(1)]});add([origin(0),origin(0)]);
  add([origin(0),origin(1)],{names:['other','lookup']});
  add([origin(0),origin(1)],{extra:()=>({caller:{type:'program',callerId:'x'}})});
  await compareRequests(compare,rows);
}
