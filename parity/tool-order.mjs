import assert from 'node:assert/strict';
import {ids} from './provider-http.mjs';
import {buffered,claude,events,google,project,responses,run} from './replay-agent.mjs';

export function stream(provider,blocks) {
  if(provider==='anthropic')return events(claude(blocks));
  if(provider==='responses')return events(responses(blocks));
  if(provider==='gemini')return events(google(blocks.map(block=>typeof block==='string'?{text:block}:
    {functionCall:{id:block.id,name:'lookup',args:{city:'Rome'}}})));
  const chunk=(delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
  const frames=blocks.map((block,index)=>typeof block==='string'?chunk({content:block}):
    chunk({tool_calls:[{index,id:block.id,type:'function',function:{name:'lookup',arguments:block.args[0]}}]}));
  return events([...frames,chunk({},typeof blocks[0]==='string'?'stop':'tool_calls')]);
}

export async function testToolOrder(compare) {
  const cases=[];
  for(const [provider,id] of Object.entries(ids))for(const format of [buffered,stream]){
    for(const order of [['slow','fast'],['slow','fast','third'],['fast','slow','third'],['slow','failed','third']]){
      const calls=order.map(id=>({id,args:['{"city":"Rome"}']}));
      cases.push({provider,id,noReplay:true,buffered:format===buffered,releaseAfter:calls.length-1,
        first:{attempts:[format(provider,calls)]},second:{attempts:[format(provider,['ok'])]}});
    }
  }
  await compare('replay-agent',cases,async input=>{
    const trace=await run(input);
    assert.equal(trace.filter(([kind])=>kind==='post').length,2);
    assert.equal(trace.filter(([kind])=>kind==='output').length,input.releaseAfter+1);
    return trace;
  },project);
}
