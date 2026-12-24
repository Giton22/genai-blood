import { readFileSync } from 'node:fs';
import { generateText } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createAnthropic } from '@ai-sdk/anthropic';

const sampled = {
  topP:0.7, topK:5, frequencyPenalty:0.1, presencePenalty:0.2, seed:42,
  stopSequences:['a','b'], system:'Useful', maxOutputTokens:22,
};
const adapters = {chat:'openai',responses:'openai',gemini:'google',anthropic:'anthropic'};

// Catalog names drive offline serializer checks. They say nothing about account access.
function modelNames(provider) {
  const name = adapters[provider];
  const source = './node_modules/@ai-sdk/'+name+'/src/'+name+'-model-catalog.ts';
  const catalog = readFileSync(new URL(source,import.meta.url),'utf8');
  const ids = [...catalog.matchAll(/^  '((?:gpt-|o[134]|gemini-|claude-)[^']*)': \{/gm)].map(m=>m[1]);
  return [...new Set(ids)].filter(id=>!/realtime|audio|tts|image|transcrib|whisper|embed|computer-use/.test(id));
}

async function capture(provider,id,temperature) {
  let request;
  const config = {apiKey:'synthetic',fetch:async (_url,init)=>{
    request = JSON.parse(init.body);
    return Response.json({}, {status:400});
  }};
  const openai = createOpenAI(config);
  const providers = {chat:openai.chat,responses:openai,gemini:createGoogleGenerativeAI(config),
    anthropic:createAnthropic(config)};
  try {
    await generateText({...sampled,temperature,model:providers[provider](id),prompt:'Hi',maxRetries:0});
  } catch (error) {
    if (!request || error.statusCode !== 400) throw error;
  }
  return request;
}

export async function testSampling(compare) {
  const cases = [];
  const expected = new Map();
  for (const provider of Object.keys(adapters)) {
    const ids = modelNames(provider);
    if (!ids.length) throw Error('Empty model catalog for '+provider);
    for (const model of [...ids,'unknown']) for (const temperature of [true,false]) {
      const row = [provider,model,temperature];
      cases.push(row);
      expected.set(row,await capture(provider,model,temperature ? 0.3 : undefined));
    }
  }
  compare('sampling',cases,row=>expected.get(row));
}
