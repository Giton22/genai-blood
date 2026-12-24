import { generateText, jsonSchema, tool } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createAnthropic } from '@ai-sdk/anthropic';

const ids = { chat:'gpt-4.1-mini', responses:'gpt-4.1-mini', compatible:'demo', anthropic:'claude-sonnet-4-5', gemini:'gemini-2.5-flash', google3:'gemini-3-pro-preview' };
const schema = { type:'object', properties:{ city:{ type:'string' } }, required:['city'], additionalProperties:false };
const args = {city:'Rome'};

async function capture([key,choice,description,text,output,id,strict,signature]) {
  let request;
  const config = { apiKey:'synthetic',fetch:async (_url,init)=>{
    request = JSON.parse(init.body);
    return Response.json({}, {status:400});
  }};
  const openai = createOpenAI(config);
  const google = createGoogleGenerativeAI(config);
  const providers = { chat:openai.chat, responses:openai, gemini:google, google3:google, anthropic:createAnthropic(config),
    compatible:createOpenAICompatible({...config,name:'demo',baseURL:'https://example.com/v1'}) };

  const call = { type:'tool-call', toolName:'lookup', toolCallId:'c', input:args };
  if (signature) call.providerOptions = {google:{thoughtSignature:signature}};
  const messages = [{ role:'user', content:'Hello' }];
  if (output) messages.push({ role:'assistant', content:[...(text ? [{ type:'text', text }] : []),call] },
    { role:'tool', content:[{ type:'tool-result', toolCallId:'c',toolName:'lookup',output }] });
  try {
    await generateText({ model:providers[key](id), messages, maxRetries:0, maxOutputTokens:1024,
      tools:{ lookup:tool({ description, strict, inputSchema:jsonSchema(schema) }) },
      toolChoice: choice === 'named' ? { type:'tool', toolName:'lookup' } : choice });
  } catch (error) {
    if (!request || error.statusCode !== 400) throw error;
  }
  return request;
}

export async function testToolWire(compareAsync) {
  const cases = [];
  for (const [key,id] of Object.entries(ids)) for (const choice of ['auto','none','required','named']) {
    cases.push([key,choice,undefined,'',null,id]);
    for (const strict of [false,true]) {
      cases.push([key,choice,'Read weather','',{ type:'json',value:42 },id,strict,
        key==='gemini' || key==='google3' ? 'opaque' : undefined]);
    }
    for (const output of [
      {type:'json',value:{weather:'sunny'}}, {type:'text',value:'sunny'},
      {type:'json',value:'sunny'}, {type:'json',value:null}, {type:'json',value:[{schema:{$ref:'#/$defs/x'}}]},
      {type:'error-json',value:{code:42}}, {type:'error-text',value:'failed'},
      {type:'execution-denied'}, {type:'execution-denied',reason:'No “lookup” today.'},
      {type:'execution-denied',reason:''},
    ]) cases.push([key,choice,'Weather','Check',output,id],[key,choice,undefined,'',output,id]);
  }
  await compareAsync('tool-wire',cases,capture);
}
