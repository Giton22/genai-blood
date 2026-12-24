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

const user = {role:'user',content:'question'};
const answer = {role:'assistant',content:'answer'};
const summary = ai.createSummaryMessage('summary');
const system = {role:'system',content:'instructions'};
const custom = {role:'assistant',content:[{type:'custom',kind:'test.checkpoint'}]};
const tool = {toolCallId:'x',toolName:'weather'};
const call = {type:'tool-call',...tool,input:{}};
const result = {type:'tool-result',...tool,output:{type:'text',value:'sunny'}};
const approval = {type:'tool-approval-request',toolCallId:'x',approvalId:'approval'};
const response = {type:'tool-approval-response',approvalId:'approval',approved:true};
const assistant = (...content)=>({role:'assistant',content});
const outputs = (...content)=>({role:'tool',content});
const histories = [
  [], [summary], [system,custom], [system,system,custom,summary,user,answer],
  [summary,user,answer,user,answer,summary], [user,assistant(call),outputs(result),answer],
  [user,assistant(call,approval),outputs(response),assistant(result),answer],
  [outputs(result),outputs(response),answer], [user,assistant(call),answer,user],
  [user,assistant({...call,providerExecuted:true}),answer,assistant(result),answer],
  [user,assistant({...call,providerExecuted:true},result),answer],
  [user,assistant(approval),answer,outputs(response),answer],
  [user,answer,outputs(result),user,custom,answer],
  [user,assistant({type:'reasoning',text:'r'},{type:'reasoning-file'},call),outputs(result),
    assistant({...call,toolCallId:'b'}),outputs({...result,toolCallId:'b'})],
  [assistant({type:'reasoning',text:'r'},call,{type:'text',text:'hello'},{type:'reasoning',text:'r2'})],
  [assistant(call,approval),outputs(response)], [user,assistant(),{role:'assistant',content:''}],
];
compare('history',histories,messages=>{
  const mapped = ai.mapToolResults(messages,c=>({type:'text',
    value:[c.toolName,c.toolCallId,c.role,c.messageIndex,c.partIndex,c.exchangesFromEnd].join('/')}));
  const pruned = [];
  for(const reasoning of ['none','all','before-last-message']) {
    for(const toolCalls of ['none','all','before-last-message','before-last-2-messages'])
      pruned.push(ai.pruneMessages({messages,reasoning,toolCalls}));
    pruned.push(ai.pruneMessages({messages,reasoning,emptyMessages:'keep',
      toolCalls:[{type:'all',tools:['other']},{type:'before-last-message',tools:['weather']}]}));
  }
  const windows = [];
  for(const keepRecentExchanges of [0,1,3,10]) for(const keepCurrentTurn of [true,false]) {
    const opts = {messages,keepRecentExchanges,keepCurrentTurn};
    windows.push(ai.splitMessages(opts),ai.splitMessages({...opts,maxRecentTokens:5,countTokens:m=>2*m.length}));
  }
  return JSON.parse(JSON.stringify({...ai.extractSummary(messages),created:ai.createSummaryMessage('memo'),
    marked:messages.length?ai.markSummaryMessage(messages[0]):undefined,
    exchanges:ai.groupMessageExchanges(messages),windows,mapped,pruned}));
});

const initial = ai.tokenUsage();
initial.record({inputTokens:2,outputTokens:4,inputTokenDetails:{cacheWriteTokens:1},
  outputTokenDetails:{reasoningTokens:3}},{stepNumber:0,label:'first'});
compare('usage',[initial.toJSON(),{records:[]}],snapshot=>{
  const ledger = ai.tokenUsage({snapshot});
  ledger.onStepEnd({usage:{inputTokens:8,inputTokenDetails:{cacheReadTokens:4}},stepNumber:1});
  const record = ledger.record({outputTokens:3,totalTokens:5},{label:'end'});
  const result = {record,totals:ledger.totals,snapshot:ledger.toJSON()};
  ledger.reset();
  return {...result,reset:ledger.totals};
});
