import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as ai from 'ai';
import * as ui from 'ai/ui';

const cwd = fileURLToPath(new URL('../',import.meta.url));
const runner = process.platform === 'win32' ? 'parity/trace.exe' : 'parity/trace';
function compare(operation, cases, reference) {
  const output = execFileSync(runner,['native',operation],{
    cwd,encoding:'utf8',input:JSON.stringify(cases),timeout:15000,maxBuffer:8*1024*1024,
  });
  const results = output.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(results.length,cases.length);
  cases.forEach((value,i) => {
    assert.deepEqual(results[i],reference(value),operation + ' ' + JSON.stringify(value));
  });
  console.log(operation, cases.length, 'matched');
}

const partTypes = ['text','reasoning','file','custom','reasoning-file','data-progress',
  'tool-multi-word','dynamic-tool','step-start','source-url','data-','tool-','tool'];
const guards = ["Text","CustomContent","File","ReasoningFile","Reasoning","StaticTool","DynamicTool","Data","Tool","ToolOutputError"].map(name=>'is'+name+'UIPart');
for (const sdk of [ai,ui]) {
  compare('parts',partTypes.flatMap(type => ['output-error','output-available'].map(state =>
    ({type,state,toolName:'dynamic-name'}))),part => {
    const expected = Object.fromEntries(guards.map(name=>[name,sdk[name](part)]));
    if (expected.isToolUIPart) {
      expected.getToolName = sdk.getToolName(part);
      assert.equal(sdk.getToolOrDynamicToolName(part),expected.getToolName);
    }
    if (expected.isStaticToolUIPart) expected.getStaticToolName = sdk.getStaticToolName(part);
    return expected;
  });
  const complete = {type:'tool-test',state:'output-available'};
  const responded = {type:'dynamic-tool',state:'approval-responded',toolName:'test'};
  const histories = [[],[{role:'user',parts:[complete]}],[{role:'assistant',parts:[]}]];
  for (const state of ['approval-responded','approval-requested','input-available','input-streaming',
    'output-available','output-error','output-denied']) {
    for (const providerExecuted of [true,false]) for (const preliminary of [true,false]) {
      const part = {...complete,state,providerExecuted,preliminary};
      for (const parts of [[part],[responded,part],[part,complete],[part,{type:'step-start'},complete],
        [part,{type:'text'}],[part,{type:'text',state:'done'}],[{type:'text'},part]]) {
        histories.push([{role:'assistant',parts}]);
      }
    }
  }
  compare('complete',histories,messages=>[
    sdk.lastAssistantMessageIsCompleteWithToolCalls({messages}),
    sdk.lastAssistantMessageIsCompleteWithApprovalResponses({messages}),
  ]);
  const data = [1,'1',true,false,null,{},[],[1,2],[2,1],{a:[],b:1},{b:1,a:[]},{a:[1]}];
  compare('equal',data.flatMap(a=>data.map(b=>[a,b])),([a,b])=>sdk.isDeepEqualData(a,b));
}

compare('cosine',[[[],[]],[[0],[2]],[[1,2],[-1,-2]],[[1,0],[0,2]],[[1,1],[1,2]],[[1],[]]],
  ([a,b])=>{
    try { return ai.cosineSimilarity(a,b); }
    catch (e) { assert.ok(ai.InvalidArgumentError.isInstance(e)); return null; }
  });
