import {generateText,tool,jsonSchema} from 'ai';
import {MockLanguageModelV4} from 'ai/test';

const call=toolCallId=>({type:'tool-call',toolName:'work',toolCallId,input:{}});
const request=toolCallId=>({type:'tool-approval-request',toolCallId,approvalId:'req-'+toolCallId});
const answer=(id,approved=true)=>({type:'tool-approval-response',approvalId:'req-'+id,approved,reason:'user'});
const effects=['yield-values','yield-empty','yield-failed','failed','mapped'];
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

// Hold one worker until every other executable call finishes. With two
// slots the same free worker has to take any queued calls.
export function concurrentApprovals(mode){
  const rows=[];
  for(const ids of [['slow','fast'],['slow','fast','third'],['fast','slow','third'],
      ['slow','failed','third'],['slow','b','third'],['slow','fast','denied','third']]){
    const veto=ids.includes('b');
    const count=ids.filter(id=>!['slow','b','denied'].includes(id)).length;
    const history=mode==='direct'?[{id:'u',role:'user',parts:[{type:'text',text:'Hi'}]},
      {id:'prev',role:'assistant',parts:ids.map(toolCallId=>({type:'tool-work',toolCallId,
        state:'approval-responded',input:{},approval:{id:'req-'+toolCallId,approved:toolCallId!=='denied',reason:'user'}}))}]:
      source(parts(ids),[...ids].reverse().map(id=>answer(id,id!=='denied')));
    for(const dynamic of [true,false]){
      rows.push({source:history,veto,dynamic,releaseAfter:count,metadata:dynamic?{origin:'host'}:undefined});
    }
  }
  return rows;
}

export async function localApprovalCases(mode){
  if(mode==='direct')return directCases();
  const rows=[];
  for(const effect of effects)for(const dynamic of [true,false]){
    rows.push({source:source(parts([effect]),[answer(effect)]),effect,dynamic,metadata:dynamic?{origin:'host'}:undefined});
  }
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

async function directCases(){
  const rows=[];
  const decision=(toolCallId,approved=true,fields={})=>({type:'tool-work',toolCallId,state:'approval-responded',input:{},
    approval:{id:'req-'+toolCallId,approved,reason:'user',...fields}});
  const direct=(...parts)=>[{id:'u',role:'user',parts:[{type:'text',text:'Hi'}]},{id:'prev',role:'assistant',parts}];
  for(const effect of effects)for(const dynamic of [true,false]){
    rows.push({source:direct(decision(effect)),effect,dynamic,metadata:dynamic?{origin:'host'}:undefined});
  }
  for(let mask=1;mask<8;mask++){
    const source=direct(...['a','b','c'].map((id,i)=>decision(id,!!(mask&(1<<i)))));
    for(const veto of [true,false])rows.push({source,veto});
  }
  for(const inputSchemaInput of [{},{operation:'changed'},{operation:'normalize'}]){
    rows.push({source:direct(decision('a',true,{inputSchemaInput}))});
  }
  const signature=await signedRequest();
  for(const value of [signature,signature+'a',undefined]){
    rows.push({source:direct(decision('a',true,{signature:value})),signed:true});
  }
  rows.push({source:direct(decision('a'),{type:'tool-work',toolCallId:'b',state:'input-available',input:{}})});
  rows.push({source:direct(decision('a')),dynamic:true,metadata:{origin:'host'}});
  return rows;
}
