import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createOpenAI } from '@ai-sdk/openai';
import { createCohere } from '@ai-sdk/cohere';
import { createMistral } from '@ai-sdk/mistral';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { execute } from '../sdk.mjs';

import { createXai } from '@ai-sdk/xai';

const factories = {xai:createXai,openai:createOpenAI, cohere:createCohere, mistral:createMistral,
  google:createGoogleGenerativeAI};
const values = ['one','二'];
const rows = [[1,-0.5],[0.12,3]];
const embeddings = rows.map(values=>({values}));
const data = rows.map(embedding=>({embedding}));
const pngHeader = 'iVBORw0KGgo=';
const image = {created:123,data:[{b64_json:pngHeader}],output_format:'png'};
const fixtures = [
  ['openai','gpt-image-1','image',{prompt:'demo'},image,{quality:'high',outputFormat:'png'}],
  ['openai','dall-e-3','image',{prompt:'demo'},image,{}],
  ['xai','grok-imagine-image','image',{prompt:'demo'},image,{}],
  ['google','gemini-2.5-flash-image','image',{prompt:'demo'},
    {candidates:[{index:0,finishReason:'STOP',content:{role:'model',
      parts:[{inlineData:{mimeType:'image/png',data:pngHeader}}]}}]},{}],
  ['openai','text-embedding-3-small','embed',{values},{data},{dimensions:2,user:'demo'}],
  ['mistral','mistral-embed','embed',{values},{data},{}],
  ['google','gemini-embedding-001','embed',{values},{embeddings},
    {taskType:'RETRIEVAL_QUERY',outputDimensionality:2}],
  ['google','gemini-embedding-001','embed',{values:['one']},{embedding:embeddings[0]},{}],
  ['cohere','embed-v4.0','embed',{values},
    {embeddings:{float:rows},meta:{billed_units:{input_tokens:2}}},{inputType:'search_document'}],
  ['cohere','rerank-v3.5','rerank',{documents:values,query:'two',topN:1},
    {results:[{index:1,relevance_score:0.9}]},{maxTokensPerDoc:512,priority:1}],
];

function trace(url,headers,body) {
  const h = new Headers(headers);
  return {url, auth:h.get('authorization'), google:h.get('x-goog-api-key'),
    type:h.get('content-type'), body:JSON.parse(body)};
}

export async function compareNative(cwd,runner) {
  for (const [provider,model,operation,input,response,settings] of fixtures) {
    const requests = [];
    const api = factories[provider]({apiKey:'synthetic',fetch:async(url,init)=>{
      assert.equal(init.method,'POST');
      requests.push(trace(url,init.headers,init.body));
      return Response.json(response);
    }});
    const providerOptions = {[provider]:settings};
    const expected = await execute({provider,model,operation,input,providerOptions},new Map([[provider,api]]));
    const actual = execFileSync(runner,['backend',provider,'200',JSON.stringify(response),model,
      JSON.stringify(providerOptions),operation,JSON.stringify(input)],{cwd,encoding:'utf8',timeout:10000});
    const lines = actual.trim().split(/\r?\n/).map(line=>JSON.parse(line));
    const result = lines.pop();
    const recorded = lines.map(({url,headers,body})=>trace(url,headers.map(header=>{
      const i = header.indexOf(':');
      return [header.slice(0,i),header.slice(i+1).trim()];
    }),body));
    assert.deepEqual(recorded,requests,provider+' '+operation+' request');
    assert.deepEqual(result,expected,provider+' '+operation+' result');
  }
  console.log('Matched',fixtures.length,'native provider fixtures');
}
