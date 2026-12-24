import * as ai from 'ai';
import {MockLanguageModelV4} from 'ai/test';

export async function testApprovals(compareAsync) {
  const cases=['approve','a-世界','a\n1'].flatMap(id=>[{}, {a:1}, {b:false,a:[1,{},null]}]
    .flatMap(value=>['ok','missing','orphan','invalid'].map(change=>[id,value,change])));
  await compareAsync('approval',cases,async ([approvalId,input,change])=>{
    const model=new MockLanguageModelV4({doGenerate:async()=>({content:[
      {type:'tool-call',toolName:'run',toolCallId:'c',input:JSON.stringify(input)}],
      usage:{inputTokens:{},outputTokens:{}},finishReason:{unified:'tool-calls'},warnings:[]})});
    const tools={run:ai.tool({inputSchema:ai.jsonSchema({type:'object'}),needsApproval:true,execute:async()=>({ok:true})})};
    const options={model,tools,_internal:{generateId:()=>approvalId},experimental_toolApprovalSecret:'fixture'};
    const result=await ai.generateText({...options,prompt:'Hi'});
    const messages=structuredClone(result.response.messages);
    const [call,approval]=messages[0].content;
    if(change==='ok') return approval.signature;
    if(change==='orphan') messages[0].content.shift();
    if(change==='missing') delete approval.signature;
    if(change==='invalid') call.input={changed:true};
    messages.push({role:'tool',content:[{type:'tool-approval-response',approvalId,approved:true}]});
    try { await ai.generateText({...options,messages}); }
    catch(error) { return {...error,message:error.message}; }
    throw Error('Expected approval failure');
  });
}
