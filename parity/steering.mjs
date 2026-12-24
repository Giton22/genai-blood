import * as ai from 'ai';
import {MockLanguageModelV4} from 'ai/test';
import assert from 'node:assert/strict';

export async function testSteering(compareAsync) {
  const cases = ['stop','length','content_filter'].flatMap(reason=>[1,2,3,4].flatMap(limit=>
    [true,false].flatMap(remove=>[true,false].map(extra=>[reason,limit,remove,extra]))));
  await compareAsync('steering',cases,async ([reason,limit,remove,extra])=>{
    const steering = ai.experimental_createSteering();
    const first = steering.steer('first',{id:'a'});
    assert.equal(first,steering.steer('ignored',{id:'a'}));
    const promises = [first];
    const queued = [steering.queue('second',{id:'q'}),steering.queue('third',{id:'r'})];
    const model = new MockLanguageModelV4({doGenerate:async ()=>({
      content:[{type:'text',text:'ok'}],warnings:[],usage:{inputTokens:{},outputTokens:{}},
      finishReason:{unified:reason.replace('_','-')},
    })});
    const result = await ai.generateText({model,prompt:'begin',experimental_steering:steering,
      stopWhen:ai.stepCountIs(limit),
      prepareStep:({stepNumber,messages})=>remove && stepNumber===0 ?
        {messages:messages.filter(m=>m.content!=='first')} : {},
      onStepFinish:({stepNumber})=>{ if(extra && stepNumber===0) promises.push(steering.steer('next',{id:'after'})); }
    });
    return [result.steps.length,await Promise.all([...promises,...queued])];
  });
}
