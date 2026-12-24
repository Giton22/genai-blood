import assert from 'node:assert/strict';
import {generateText,tool,jsonSchema,stepCountIs} from 'ai';
import {createAnthropic} from '@ai-sdk/anthropic';

const usage={input_tokens:1,output_tokens:1};
const final=[{type:'text',text:'done'}];
const message=(model,content=final,id='msg-1')=>({type:'message',role:'assistant',id,model,content,
  stop_reason:content.some(part=>part.type==='tool_use')?'tool_use':'end_turn',usage});

function declarations(provider,input,execute) {
  const work=tool({inputSchema:jsonSchema({type:'object'}),execute,
    providerOptions:input.async?{anthropic:{async:true}}:undefined});
  return input.omit?{work}:{work,wait:provider.tools.wait_20261101({maxWaitSeconds:input.maxWaitSeconds})};
}

async function wire(input) {
  const {model='claude-new',status,output}=input;
  let sent;
  const provider=createAnthropic({apiKey:'fixture',fetch:async(url,init)=>{
    sent={body:JSON.parse(init.body),beta:new Headers(init.headers).get('anthropic-beta')??undefined};
    return Response.json(message(model));
  }});
  const messages=[{role:'user',content:'Hi'}];
  if(output){
    const part={toolName:'work',toolCallId:'a'};
    messages.push({role:'assistant',content:[{type:'tool-call',...part,input:{}}]},
      {role:'tool',content:[{type:'tool-result',...part,output,providerOptions:status?{anthropic:{status}}:undefined}]});
  }
  try{
    await generateText({model:provider(model),tools:declarations(provider,input,async()=>42),
      messages,maxOutputTokens:1024,maxRetries:0,stopWhen:stepCountIs(1)});
  }catch(error){
    assert.equal(sent,undefined);
    assert.match(error.name,/InvalidArgumentError|TypeValidationError|UnsupportedFunctionalityError/);
    return false;
  }
  return sent;
}

export async function testBackground(compare) {
  const cases=[];
  for(const model of ['claude-new','claude-opus-4-7','claude-opus-4-8','claude-sonnet-4-6','claude-sonnet-4-5-20250929'])
    for(const maxWaitSeconds of [undefined,0,1,3,86400,86401]) for(const async of [true,false])
      cases.push({model,maxWaitSeconds,async});
  for(const output of [{type:'text',value:'text'},{type:'json',value:{n:2}},
      {type:'error-json',value:{error:3}},{type:'error-text',value:'failed'},
      {type:'content',value:[{type:'text',text:'answer'}]}])
    for(const status of [undefined,'running','completed','failed'])
      for(const async of [true,false]) for(const omit of [true,false])
        cases.push({output,status,async,omit});
  await compare('wait-wire',cases,wire);
}
