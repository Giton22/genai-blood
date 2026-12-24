import {generateText,tool,jsonSchema} from 'ai';
import {MockLanguageModelV4} from 'ai/test';

const call=toolCallId=>({type:'tool-call',toolName:'work',toolCallId,input:{}});
const request=toolCallId=>({type:'tool-approval-request',toolCallId,approvalId:'req-'+toolCallId});
const answer=(id,approved=true)=>({type:'tool-approval-response',approvalId:'req-'+id,approved,reason:'user'});
const user={role:'user',content:'hi'};
const source=(parts,responses)=>({messages:[user,{role:'assistant',content:parts},{role:'tool',content:responses}]});
const parts=ids=>[...ids.map(call),...ids.map(request)];
let signature;
async function signedRequest(){
  if(signature)return signature;
  const model=new MockLanguageModelV4({doGenerate:async()=>({content:[
    {type:'tool-call',toolName:'work',toolCallId:'a',input:'{}'}],
    usage:{inputTokens:{},outputTokens:{}},finishReason:{unified:'tool-calls'},warnings:[]})});
  const tools={work:tool({inputSchema:jsonSchema({type:'object'}),needsApproval:true,execute:async()=>({})})};
  const result=await generateText({model,tools,prompt:'Hi',_internal:{generateId:()=> 'req-a'},
    experimental_toolApprovalSecret:'fixture'});
  signature=result.response.messages[0].content[1].signature;
  return signature;
}

export async function localApprovalCases(mode){
  const rows=[];
  const ids=['a','b','c'];
  for(const order of [ids,['c','a','b'],['b','c','a']]){
    for(let mask=1;mask<8;mask++){
      const answers=order.map((id,i)=>answer(id,!!(mask&(1<<i))));
      for(const veto of [true,false])rows.push({source:source(parts(ids),answers),veto});
    }
  }
  for(const inputSchemaInput of [{operation:'normalize'},{operation:'changed'},{operation:'reject'},null,[],{}]){
    for(const dynamic of [true,false]){
      rows.push({source:source([call('a'),call('b'),{...request('a'),inputSchemaInput},request('b')],
        [answer('b'),answer('a')]),dynamic,metadata:dynamic?{origin:'host'}:undefined});
    }
  }
  const existing={type:'tool-result',toolCallId:'a',toolName:'work',output:{type:'text',value:'cached'}};
  for(const responses of [[answer('b'),answer('a'),existing],[answer('b'),answer('b',false),answer('a')],
      [answer('b',false),answer('b'),answer('a')],[answer('a')]]){
    rows.push({source:source(parts(['a','b']),responses)});
  }
  const signature=await signedRequest();
  for(const variant of ['ok','missing','changed','wrong']){
    const input=variant==='changed'?{changed:true}:{};
    const approval={...request('a'),signature:variant==='missing'?undefined:variant==='wrong'?signature+'a':signature};
    rows.push({source:source([{...call('a'),input},approval],[answer('a')]),signed:true});
  }
  return rows;
}
