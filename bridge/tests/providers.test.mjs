import { capabilities } from '../sdk.mjs';
import { providers } from '../providers.mjs';
import catalog from '../catalog.json' with {type:'json'};
import assert from 'node:assert/strict';
import test from 'node:test';
import { execute } from '../sdk.mjs';
import {createGroq} from '@ai-sdk/groq';
import {createMistral} from '@ai-sdk/mistral';
import {createXai} from '@ai-sdk/xai';
import {createCohere} from '@ai-sdk/cohere';
const chat = {id:'chat',object:'chat.completion',created:1700000000,model:'demo',
  choices:[{index:0,message:{role:"assistant",content:"hello"},finish_reason:"stop"}],
  usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3}};
const response = {id:"resp_demo",created_at:1700000000,model:"demo",object:"response",
  status:"completed",output:[{id:"msg_demo",status:"completed",type:"message",role:"assistant",content:[
    {type:"output_text",text:"hello",annotations:[]}]}],
  usage:{input_tokens:2,output_tokens:1,total_tokens:3}};
const cohere = {id:"msg",finish_reason:"COMPLETE",message:{role:'assistant',
  content:[{type:'text',text:'hello'}]},usage:{tokens:{input_tokens:2,output_tokens:1}}};
const samples = [
  ['groq',createGroq,'https://api.groq.com/openai/v1/chat/completions',chat],
  ['mistral',createMistral,'https://api.mistral.ai/v1/chat/completions',chat],
  ['xai',createXai,'https://api.x.ai/v1/responses',response],
  ['cohere',createCohere,'https://api.cohere.com/v2/chat',cohere],
];
for (const [provider,create,endpoint,body] of samples) {
  test(provider + ' text codec',async () => {
    const api = create({apiKey:'synthetic',fetch:async (url,init) => {
      assert.equal(url,endpoint);
      assert.equal(JSON.parse(init.body).model,'demo');
      return Response.json(body);
    }});
    const result = await execute({provider,model:'demo',operation:'text',
      input:{messages:[{role:'user',content:'Hi'}]}},new Map([[provider,api]]));
    assert.equal(result.text,'hello');
  });
}

test('pinned providers construct the catalogued local factories', () => {
  for (const [name,operations] of Object.entries(catalog)) {
    assert.deepEqual(capabilities(providers.get(name),'demo'),operations,name);
  }
});
