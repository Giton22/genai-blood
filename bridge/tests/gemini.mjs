import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText } from 'ai';

const detail=(modality,tokenCount)=>({modality,tokenCount});
function hop(text,finishReason,continuationToken,usageMetadata) {
  return {candidates:[{index:0,finishReason,continuationToken,
    content:{role:'model',parts:[{text}]}}],usageMetadata};
}
const first=hop('A','CONTINUATION','middle',{
  promptTokenCount:8,candidatesTokenCount:2,totalTokenCount:10,cachedContentTokenCount:3,
  promptTokensDetails:[detail('TEXT',4),detail('IMAGE',4)],trafficType:'ON_DEMAND',
  candidatesTokensDetails:[detail('TEXT',2)],cacheTokensDetails:[detail('TEXT',3)],
});
const middle=hop(' 🌍','CONTINUATION','last',{
  promptTokenCount:12,candidatesTokenCount:3,totalTokenCount:17,thoughtsTokenCount:2,
  promptTokensDetails:[detail('IMAGE',5),detail('TEXT',7)],trafficType:'OTHER',
  candidatesTokensDetails:[detail('TEXT',3)],toolUsePromptTokensDetails:[detail('TEXT',1)],
});
const last=hop('!','STOP',undefined,{
  promptTokenCount:19,candidatesTokenCount:1,totalTokenCount:22,toolUsePromptTokenCount:2,
  promptTokensDetails:[detail('TEXT',19)],toolUsePromptTokensDetails:[detail('IMAGE',2)],
});
const cases=[
  [{first,middle,last}],
  [{first:hop('','CONTINUATION','last'),last}],
  [{first,middle:hop('B','MAX_TOKENS','manual')}],
  [{first:hop('partial','MAX_TOKENS','manual')}],
  [{first:hop('no token','CONTINUATION')}],
  [{middle,last},{continuationToken:'middle'}],
  [{first,middle:hop('B','CONTINUATION','last'),last:hop('C','STOP')}],
  [{first:hop('A','CONTINUATION','last'),last:hop('B','STOP')}],
];

export async function compareGemini(cwd,runner) {
  let count=0;
  for(const [tape,settings={}] of cases) for(const mode of ['native','chat']) {
    const requests=[];
    const provider=createGoogleGenerativeAI({apiKey:'synthetic',fetch:async(url,init)=>{
      const body=JSON.parse(init.body);
      const reply=tape[body.continuationToken??'first'];
      assert.ok(reply);
      requests.push({url,body});
      assert.ok(requests.length<=Object.keys(tape).length);
      return Response.json(reply);
    }});
    const result=await generateText({model:provider.languageModel('gemini-4-flash'),prompt:'Hi',
      maxOutputTokens:111,maxRetries:0,providerOptions:{google:settings}});
    const {text,finishReason,totalUsage:usage,providerMetadata:{google}}=result;
    const expected=mode==='native'?{text,finishReason,usage}:{text,finishReason,
      input:usage.inputTokens,output:usage.outputTokens,initial:google.initialPromptTokenCount,
      resume:google.continuationToken,raw:usage.raw};
    const lines=execFileSync(runner,['gemini-chain',mode,JSON.stringify(tape),JSON.stringify(settings)],
      {cwd,encoding:'utf8',timeout:10000}).trim().split(/\r?\n/).map(line=>JSON.parse(line));
    const actual=lines.pop();
    if(actual.raw) actual.raw=JSON.parse(actual.raw);
    assert.deepEqual(lines.map(({url,body})=>({url,body:JSON.parse(body)})),requests,mode+' requests');
    assert.deepEqual(actual,JSON.parse(JSON.stringify(expected)),mode+' reply');
    count++;
  }
  console.log('Matched',count,'Gemini continuation fixtures');
}
