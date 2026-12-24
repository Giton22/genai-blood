import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText, streamText } from 'ai';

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
const attribution = (reply,metadata) => ({...reply,candidates:[{...reply.candidates[0],...metadata}]});
const grounding = {groundingChunks:[{web:{uri:'https://example.test/a',title:'A'}}],
  webSearchQueries:['test'],groundingSupports:[{segment:{startIndex:0,endIndex:1,text:'A'},groundingChunkIndices:[0]}]};
const annotated = {...attribution(first,{groundingMetadata:grounding,
  safetyRatings:[{category:'HARM_CATEGORY_HARASSMENT',probability:'NEGLIGIBLE',blocked:false}],
  urlContextMetadata:{urlMetadata:[{retrievedUrl:'https://example.test/a',urlRetrievalStatus:'URL_RETRIEVAL_STATUS_SUCCESS'}]}}),
  promptFeedback:{safetyRatings:[]},usageMetadata:{...first.usageMetadata,serviceTier:'priority'}};
const cited=attribution(last,{finishMessage:'complete',groundingMetadata:{webSearchQueries:['later']}});
const cases=[
  [{first:annotated,middle,last:cited}],
  [{first:annotated,middle:hop('B','STOP')}],
  [{first:cited}],
  [{first,middle,last}],
  [{first:hop('','CONTINUATION','last'),last}],
  [{first,middle:hop('B','MAX_TOKENS','manual')}],
  [{first:hop('partial','MAX_TOKENS','manual')}],
  [{first:hop('no token','CONTINUATION')}],
  [{first:hop('no token','CONTINUATION',undefined,first.usageMetadata)}],
  [{first,middle:hop('B','STOP',undefined,{promptTokenCount:2,candidatesTokenCount:4})}],
  [{middle,last},{continuationToken:'middle'}],
  [{first,middle:hop('B','CONTINUATION','last'),last:hop('C','STOP')}],
  [{first:hop('A','CONTINUATION','last'),last:hop('B','STOP')}],
];

export async function compareGemini(cwd,runner) {
  let count=0;
  const streamingCases=[
    [{first,middle:{http:503}}],
    [{first:annotated,middle:{http:503}}],
    [{first:[attribution(hop('earlier'),{groundingMetadata:grounding}),first],middle,last:cited}],
    [{first,middle,last:{http:403}}],
    [{first,middle:[]}],
    [{first,middle:[hop('partial',undefined,undefined,middle.usageMetadata)]}],
    [{first,middle:'broken'}],
    [{first:[hop('short',undefined,undefined,first.usageMetadata)]}],
    [{first:[hop('first ',undefined,'checkpoint',{promptTokenCount:3}),first],middle:[middle],last:[last]}],
    [{first:[hop('X',undefined,'saved'),hop('Y','MAX_TOKENS')]}],
    [{first:[first],middle:[hop('C',undefined,'checkpoint'),hop('D','STOP')]}],
  ];
  for(const mode of ['native','chat','stream','low']) {
    const streaming=mode==='stream'||mode==='low';
    for(const [tape,settings={}] of streaming?[...cases,...streamingCases]:cases) {
      const requests=[];
      const provider=createGoogleGenerativeAI({apiKey:'synthetic',fetch:async(url,init)=>{
        const body=JSON.parse(init.body);
        const reply=tape[body.continuationToken??'first'];
        assert.ok(reply);
        requests.push({url,body});
        assert.ok(requests.length<=Object.keys(tape).length);
        if(reply.http) return Response.json({error:{code:reply.http,message:'fixture',status:'UNAVAILABLE'}},
          {status:reply.http});
        if(reply==='broken') return new Response('data: broken\n\n',{headers:{'content-type':'text/event-stream'}});
        if(streaming) return new Response([reply].flat().map(x=>'data: '+JSON.stringify(x)+'\n\n').join(''),
          {headers:{'content-type':'text/event-stream'}});
        return Response.json(reply);
      }});
      const result=await (streaming?streamText:generateText)({model:provider.languageModel('gemini-4-flash'),prompt:'Hi',
        maxOutputTokens:111,maxRetries:0,onError:()=>{},providerOptions:{google:settings}});
      const events=[];
      if(streaming) for await(const part of result.fullStream) {
        if(part.type==='text-delta') events.push(['text',part.text]);
        if(part.type==='start'||part.type==='finish') events.push([part.type]);
        if(part.type==='error') events.push(['error',part.error.name]);
      }
      const text=mode==='low'?'':await result.text,finishReason=await result.finishReason;
      const usage=await result.totalUsage,google=(await result.providerMetadata).google;
      const expected=mode==='native'?{text,finishReason,usage}:{text,finishReason,
        input:usage.inputTokens,output:usage.outputTokens,initial:google.initialPromptTokenCount,
        resume:google.continuationToken,metadata:{google},raw:usage.raw,error:events.find(([event])=>event==='error')?.[1]};
      const lines=execFileSync(runner,['gemini-chain',mode,JSON.stringify(tape),JSON.stringify(settings)],
        {cwd,encoding:'utf8',timeout:10000}).trim().split(/\r?\n/).map(line=>JSON.parse(line));
      const actual=lines.pop();
      if(actual.raw) actual.raw=JSON.parse(actual.raw);
      if(actual.metadata) actual.metadata=JSON.parse(actual.metadata);
      assert.deepEqual(lines.filter(Array.isArray),events,mode+' events');
      assert.deepEqual(lines.filter(x=>!Array.isArray(x)).map(({url,body})=>({url,body:JSON.parse(body)})),requests,mode+' requests');
      assert.deepEqual(actual,JSON.parse(JSON.stringify(expected)),mode+' reply');
      count++;
    }
  }
  console.log('Matched',count,'Gemini continuation fixtures');
}
