import assert from 'node:assert/strict';
import * as ai from 'ai';

const metadata = {demo:{key:'value'}};
const response = {id:'r',modelId:'fixture',headers:{a:'x'},timestamp:'2026-01-01T00:00:00Z'};
const request = {body:{input:'hello'}};
const finishReason = {unified:'stop',raw:'stop'};
const usage = {inputTokens:{total:1},outputTokens:{total:5}};
const passthrough = [
  {type:'tool-call',toolName:'run',toolCallId:'c',input:'{}'},
  {type:'tool-result',toolName:'run',toolCallId:'c',result:{ok:true}},
  {type:'source',sourceType:'url',id:'s',url:'https://example.invalid/'},
  {type:'file',mediaType:'image/png',data:'AA=='},
  {type:'custom',kind:'fixture.event',providerMetadata:metadata},
];

export async function testSimulation(compareAsync) {
  const cases = [];
  for (const envelope of [{},{request},{response},{request,response,providerMetadata:metadata}]) {
    const base = {...envelope,usage,finishReason,warnings:[{type:'other',message:'fixture'}]};
    cases.push({...base,content:[]},{...base,content:passthrough});
    for (const text of ['','hello','🌺']) for (const providerMetadata of [undefined,null,metadata]) {
      for (const citations of [undefined,null,[],[{id:'source-1'}]]) {
        const part = {type:'text',text,providerMetadata,citations};
        cases.push({...base,content:[part,...passthrough,{type:'reasoning',text,providerMetadata},part,
          {type:'text',text:'final'}]});
      }
    }
  }
  await compareAsync('simulation',cases,async result=>{
    let calls=0;
    const simulated = await ai.simulateStreamingMiddleware().wrapStream({
      doGenerate:async()=>{calls++;return result;},
      doStream:async()=>assert.fail('native streaming is not required'),
    });
    const stream = await Array.fromAsync(simulated.stream);
    assert.equal(calls,1);
    return {...simulated,stream};
  });
}
