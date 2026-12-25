import * as mocks from 'ai/test';
import { testSampling } from './sampling.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ai from 'ai';
import * as ui from 'ai/ui';
import { pathOf, programOf } from './programs.mjs';

const cwd = fileURLToPath(new URL('../',import.meta.url));
const runner = pathOf('trace');
const scratch = mkdtempSync(join(tmpdir(),'parity-'));
process.on('exit',() => rmSync(scratch,{recursive:true,force:true}));
let started = 0;
function compare(operation, cases, reference, project = value => value) {
  const output = execFileSync(programOf(operation),['native',operation],{
    cwd,encoding:'utf8',input:JSON.stringify(cases),timeout:15000,maxBuffer:8*1024*1024,
  });
  check(operation, cases, output, reference, project);
}
function check(operation, cases, output, reference, project = value => value) {
  const results = output.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(results.length,cases.length);
  cases.forEach((value,i) => {
    assert.deepEqual(project(results[i]),project(reference(value)),operation + ' ' + JSON.stringify(value));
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
  const equalPairs = data.flatMap(a=>data.map(b=>[a,b]));
  const ctorRaw = ['{"constructor":{}}','{"constructor":[]}','{"constructor":null}','{"constructor":1}',
    '{"constructor":"x"}','{"constructor":{},"a":1}','{"constructor":null,"a":1}','{"constructor":1,"a":1}',
    '{"constructor":{"prototype":2}}','{"a":{"constructor":{}}}','{"__proto__":1}','{"__proto__":{}}',
    '{"0":1,"1":2,"length":2}','[1,2]','{"a":1}'];
  for(const a of ctorRaw) for(const b of ctorRaw) equalPairs.push([JSON.parse(a),JSON.parse(b)]);
  compare('equal',equalPairs,([a,b])=>sdk.isDeepEqualData(a,b));
  const rawNumbers=['0','-0','1.0','1e400','1e401','-1e400','1e-400','9007199254740992',
    '9007199254740993','123456789012345678901234567890','[0,1e400]','[-0]','null','true','"0"'];
  compare('equal-raw',rawNumbers.flatMap(a=>rawNumbers.map(b=>[a,b])),
    ([a,b])=>sdk.isDeepEqualData(JSON.parse(a),JSON.parse(b)));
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
  [user,assistant({type:'text',text:'one'}),user,assistant(call),outputs(result),{role:'user',content:[{type:'text',text:'more'}]},
    assistant({type:'text',text:'two'}),user,assistant({...call,toolCallId:'b'}),outputs({...result,toolCallId:'b'}),user,
    assistant({type:'text',text:'end'})],
  [assistant(call,approval),outputs(response)], [user,assistant(),{role:'assistant',content:''}],
  [{summary:false,role:'user',content:'later'},{content:[{output:{type:'text',value:'old'},type:'tool-result',...tool,
    providerOptions:{test:{a:1}}}],role:'tool',providerOptions:{test:{b:2}}},answer],
  [{content:[{type:'reasoning',text:'r'},{type:'text',text:'t'}],role:'assistant',providerOptions:{test:{}}},user],
];
// The SDK copies messages with spreads, so replaced fields keep their place.
const inOrder = value=>({...value,ordered:JSON.stringify([value.summary,value.messages,value.created,value.marked,
  value.mapped,value.pruned,value.windows.map(w=>[w.system,w.custom,w.older,w.recent])])});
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
},inOrder);

const initial = ai.tokenUsage();
initial.record({inputTokens:2,outputTokens:4,inputTokenDetails:{cacheWriteTokens:1},
  outputTokenDetails:{reasoningTokens:3}},{stepNumber:0,label:'first'});
const row = {inputTokens:7,outputTokens:9,totalTokens:20};
compare('usage',[initial.toJSON(),{records:[]},{records:[{...row,cachedInputTokens:5,cacheWriteTokens:2,reasoningTokens:3,stepNumber:4,label:'all'}]},
  {records:[row,{...row,cachedInputTokens:0},{...row,reasoningTokens:1},{...row,stepNumber:0},{...row,label:''}]}],snapshot=>{
  const ledger = ai.tokenUsage({snapshot});
  ledger.onStepEnd({usage:{inputTokens:8,inputTokenDetails:{cacheReadTokens:4}},stepNumber:1});
  const record = ledger.record({outputTokens:3,totalTokens:5},{label:'end'});
  const result = {record,totals:ledger.totals,snapshot:ledger.toJSON()};
  ledger.reset();
  return {...result,reset:ledger.totals};
});

const prefixes = [null,'','invalid','{"a":-','{}extra','[1,2}','[1,2.','{foo'];
for (const value of [{a:[true,false,null,'hé🌏"\\\n',-3.1],b:{x:1}},'abc',-15.321,[],[1,2],true]) {
  const text = [...JSON.stringify(value)];
  for (let n=1;n<=text.length;n++) prefixes.push(text.slice(0,n).join(''));
}
for(const sdk of [ai,ui]){
  const expected = new Map(await Promise.all(prefixes.map(async s=>
    [s,JSON.parse(JSON.stringify(await sdk.parsePartialJson(s??undefined)))])));
  compare('partial',prefixes,s=>expected.get(s));
}

const streamCases = [
  [{type:'start',messageId:'a',messageMetadata:{model:{name:'demo'}}},{type:'start-step'},
   {type:'reasoning-start',id:'r'},{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'🌎'},
   {type:'reasoning-delta',id:'r',delta:'hmm'},{type:'reasoning-end',id:'r'},
   {type:'text-end',id:'t'},{type:'finish-step'},
   {type:'message-metadata',messageMetadata:{model:{id:42}}},{type:'finish',finishReason:'stop'},
   {type:'start',messageId:'b'}],
  [{type:'start-step'},{type:'data-x',id:'key',data:1},{type:'data-x',id:'key',data:2},
   {type:'data-x',transient:true,data:3},{type:'reset-step'},{type:'abort'}],
  [{type:'file',mediaType:'image/png',url:'https://example.com/image'},
   {type:'source-url',sourceId:'src',title:'source',url:'https://example.com'},
   {type:'source-document',sourceId:'doc',mediaType:'text/plain',title:'Doc'}],
];
for (const dynamic of [true,false]) {
  const toolCallId = 'c', toolName = 'get-data';
  const base = [{type:'tool-input-start',toolCallId,toolName,dynamic},
    {type:'tool-input-delta',toolCallId,inputTextDelta:'{"name":'},
    {type:'tool-input-delta',toolCallId,inputTextDelta:'"abc"}'},
    {type:'tool-input-available',toolCallId,toolName,dynamic,input:{name:'abc'}}];
  const request = {type:'tool-approval-request',toolCallId,approvalId:'approval'};
  streamCases.push([...base,request,{...response,approved:true},
      {type:'tool-output-available',toolCallId,output:1,preliminary:true},
      {type:'tool-output-available',toolCallId,output:2}],
    [...base,request,{type:'tool-output-denied',toolCallId}],
    [...base,{type:'tool-output-error',toolCallId,errorText:'bad'}]);
}
for(const sdk of [ai,ui]){
  const expected = new Map();
  for(const chunks of streamCases){
    const snapshots = [];
    for await(const message of sdk.readUIMessageStream({stream:ReadableStream.from(structuredClone(chunks)),terminateOnError:true}))
      snapshots.push(JSON.parse(JSON.stringify(message)));
    expected.set(chunks,snapshots);
  }
  compare('reader',streamCases,c=>expected.get(c));
}

await testSampling(compare);
await (await import('./tool-wire.mjs')).testToolWire(compareAsync);

compare('timeouts',[null,0,500,{}, {totalMs:50,stepMs:15,firstChunkMs:10,chunkMs:8,toolMs:5},
  {toolMs:200,tools:{lookupMs:0,otherMs:30}},{tools:{otherMs:2}}],value=>[
  ai.getTotalTimeoutMs(value),ai.getStepTimeoutMs(value),ai.getChunkTimeoutMs(value),
  ai.getFirstChunkTimeoutMs(value),ai.getToolTimeoutMs(value,'lookup'),ai.getToolTimeoutMs(value,'other'),
].map(ms=>ms??null));
compare('conditions',[[],[[]],[['lookup'],[]],[['a'],['b','other']],[[],[],['lookup']]],batches=>{
  const steps = batches.map(names=>({toolCalls:names.map(toolName=>({toolName}))}));
  return [ai.isStepCount(1),ai.stepCountIs(2),ai.hasToolCall('lookup','other'),ai.isLoopFinished()]
    .map(condition=>condition({steps}));
});
compare('active',[null,[],['other'],['third','lookup'],['missing','other','other']],activeTools=>{
  const tools = {lookup:{},other:{},third:{}};
  const selected = ai.filterActiveTools({tools,activeTools});
  assert.deepEqual(selected,ai.experimental_filterActiveTools({tools,activeTools}));
  return Object.keys(selected);
});

const frames = execFileSync(runner,['agent-ui'],{cwd,encoding:'utf8'}).trim().split(/\r?\n\r?\n/);
assert.equal(frames.pop(),'data: [DONE]');
const agentChunks = frames.map(line=>JSON.parse(line.slice(6)));
assert.equal(agentChunks.filter(c=>c.type==='start-step').length,2);
assert.equal(agentChunks.filter(c=>c.type==='finish-step').length,2);
assert.equal(agentChunks.filter(c=>c.type==='finish').length,1);
const agentSnapshots = [];
for await (const message of ai.readUIMessageStream({
  stream:ReadableStream.from(agentChunks),terminateOnError:true,
})) agentSnapshots.push(JSON.parse(JSON.stringify(message)));
const final = agentSnapshots.at(-1);
assert.equal(final.id,'agent-1');
assert.equal(final.parts.find(p=>p.type==='tool-lookup').output.weather,'sunny');
assert.equal(final.parts.filter(p=>p.type==='text').map(p=>p.text).join(''),'Nice day');
assert.ok(agentSnapshots.some(m=>m.parts.some(p=>p.text==='Nice ')));
compare('reader',[agentChunks],()=>agentSnapshots);

// Blood works while the SDK does. It uses files, because a busy event loop leaves pipes full.
// The time limit covers the SDK as well.
function start(op,body) {
  const name = join(scratch,String(started++)), files = [name+'.in',name+'.out',name+'.err'];
  writeFileSync(files[0],body);
  const stdio = files.map((file,i) => openSync(file,i ? 'w' : 'r'));
  const child = spawn(programOf(op),['native',op],{cwd,stdio,timeout:60000});
  stdio.forEach(file => closeSync(file));
  return new Promise((resolve,reject) => {
    child.on('error',reject);
    child.on('close',(code,signal) => {
      const [output,errors] = files.slice(1).map(file => readFileSync(file,'utf8'));
      files.forEach(file => rmSync(file,{force:true}));
      if (code === 0) resolve(output);
      else reject(new Error(`${op} ended with ${signal ?? code}\n${errors}`));
    });
  });
}
async function compareAsync(op,inputs,fn,project) {
  const values = new Map(), body = JSON.stringify(inputs);
  const running = start(op,body);
  running.catch(() => {});
  for (const input of inputs) values.set(input, JSON.parse(JSON.stringify(await fn(input))));
  // Some reference runs record replies in their case. Then the early run does not count, even if it failed.
  if (JSON.stringify(inputs) !== body) {
    await running.catch(() => {});
    return compare(op,inputs,i=>values.get(i),project);
  }
  check(op,inputs,await running,i=>values.get(i),project);
}
const defaults = {providerOptions:{a:{width:42,compress:false}},headers:{x:'default'},values:['abc']};
for(const factory of [ai.defaultSettingsMiddleware,ai.defaultEmbeddingSettingsMiddleware]) {
  await compareAsync('defaults',[[defaults,{}],[defaults,{providerOptions:{a:{width:2}},values:['abc','two']}],
    [defaults,{headers:{x:'override',other:'header'},providerOptions:null}]],
    ([settings,params])=>factory({settings}).transformParams({params}));
}
await compareAsync('instructions',[[{prompt:[user]},'Be clear'],[{prompt:[system,user]},'Ignore'],
  [{prompt:[user]},[system,{...system,providerOptions:{a:{cache:true}}}]], [{prompt:[]},[]]],
  ([params,instructions])=>ai.defaultInstructionsMiddleware({instructions}).transformParams({params}));
const exampleTools = {tools:[{type:'function',name:'a',description:'demo',
  inputExamples:[{input:{value:1}},{input:{value:2}}]},
  {type:'provider',name:'b'},{type:'function',name:'c',inputExamples:[]}]};
await (await import('./tool-wire.mjs')).testExamples(compareAsync,exampleTools);
await (await import('./text-middleware.mjs')).testSimulation(compareAsync);
await (await import('./text-middleware.mjs')).testJsonExtraction(compareAsync);
await (await import('./text-middleware.mjs')).testReasoningExtraction(compareAsync);
await (await import('./text-middleware.mjs')).testTransformStream(compareAsync);
await (await import('./text-middleware.mjs')).testTextStream(compareAsync);
await (await import('./json-events.mjs')).testJsonEvents(compareAsync);
const buffered = {content:[{type:'reasoning',text:'r'},{type:'text',text:'result'},
  {type:'text',text:''},call],response:{id:'demo'},warnings:[],finishReason:{unified:'stop'},usage:{}};
await compareAsync('simulate',[buffered,{...buffered,content:[{type:'text',text:'',citations:[{id:'one'}]}]}],
  async result=>{
    const stream = await ai.simulateStreamingMiddleware().wrapStream({doGenerate:async()=>result});
    return Array.fromAsync(stream.stream);
  });
await compareAsync('extract',['plain','```json\n{}\n```','```\n[1]\n```','<think>one</think>hello',
  '<think>a</think>x<think>b</think>y','a<think>b</think><think>c</think>d',
  'r</think>ok','<think>unterminated'].flatMap(text=>[[text,true],[text,false]]),
  async ([text,startWithReasoning])=>{
    const doGenerate = async()=>({content:[{type:'text',text}]});
    const result = await ai.extractReasoningMiddleware({tagName:'think',startWithReasoning}).wrapGenerate({doGenerate});
    const json = await ai.extractJsonMiddleware().wrapGenerate({doGenerate});
    return {text:result.content.at(-1).text,reasoning:result.content.find(p=>p.type==='reasoning')?.text,
      clean:json.content.at(-1).text};
  });

const mockCases = [];
for(const [name,Model] of Object.entries(mocks)) {
  if (!name.includes('ModelV')) continue;
  const family = name.replace('Experimental_','').replace('Mock','').replace(/ModelV[34]$/,'');
  const version = name.endsWith('V3') ? 'v3' : 'v4';
  const methods = Object.keys(new Model({})).filter(key=>key.startsWith('do')&&!key.endsWith('Calls'));
  for(const method of methods) mockCases.push([name,family,version,method]);
}
await compareAsync('mocks',mockCases,async input=>{
  const [name,family,version,method] = input;
  const nextId = mocks.mockId({prefix:name});
  const next = mocks.mockValues(false,null,'end');
  const calls = [];
  let model = new mocks[name]({[method]:params=>{calls.push(params);return 'mock result';}});
  const Provider = version==='v3' ? mocks.MockProviderV3 : mocks.MockProviderV4;
  const key = family[0].toLowerCase()+family.slice(1)+'Model';
  const provider = new Provider({[key+'s']:{[model.modelId]:model}});
  if (provider[key]) model = provider[key](model.modelId);
  const result = await model[method](input);
  return {version:model.specificationVersion,modelId:model.modelId,provider:model.provider,result,
    calls:model[method+'Calls']??calls,ids:Array.from({length:5},nextId),sequence:Array.from({length:5},next)};
});

(await import('./generated-files.mjs')).testGeneratedFiles(compare);
(await import('./data-urls.mjs')).testDataUrls(compare);
compare('files',['','YWJj','AP8=','8J+Mjg==','77u/YWJj'],data=>{
  const file = new ai.DefaultGeneratedFile({data,mediaType:'text/plain'});
  return {encoded:ai.convertDataContentToBase64String(file.uint8Array),
    base64:file.base64,text:file.text,bytes:Array.from(file.uint8Array)};
});
compare('data-url',['invalid','data:text/plain;base64,YQ','data:text/plain;base64,8J+Mjg==',
  'data:text/plain;charset=UTF-8;base64,8J+Mjg==','data:text/plain;base64,###'],url=>{
  try { return ai.getTextFromDataUrl(url); } catch { return null; }
});
const idCases = [
  [null,'-'],['run','-'],['','_'],['run','z'],
  {alphabet:'z',size:5}, {prefix:null,alphabet:'z',size:5,separator:'-'},
  {prefix:'',alphabet:'z',size:5,separator:'_'},
  {prefix:'run',alphabet:'z',size:5,separator:'z'},
  {prefix:'run',alphabet:'',size:5,separator:'-'},
  {prefix:'run',alphabet:'',size:0,separator:'-'},
  {prefix:'run',alphabet:'',size:5,separator:''},
  {alphabet:'z',size:0,separator:'z'}, {alphabet:'z',size:0,separator:'-'},
  {prefix:'run',alphabet:'z',size:0,separator:'-'},
  {prefix:'run',alphabet:'z',size:1,separator:'-'},
  {prefix:'run',alphabet:'\u00e9',size:2,separator:'-'},
  {prefix:'run',alphabet:'z',size:5,separator:'--'},
  {prefix:'run',alphabet:'z',size:5,separator:''},
  {prefix:'run',alphabet:'z',size:5,separator:null},
  {prefix:null,alphabet:'z',size:5,separator:'z'},
  {prefix:'run-z',alphabet:'z',size:2,separator:'-'},
];
for(const sdk of [ai,ui]){
  compare('ids',idCases,input=>{
    const options=Array.isArray(input)?{prefix:input[0],alphabet:'z',size:5,separator:input[1]}:input;
    try{return sdk.createIdGenerator(options)();}catch{return null;}
  });
  assert.match(sdk.generateId(),/^[a-zA-Z0-9]{16}$/);
}

const uiUser = {id:'u',role:'user',parts:[{type:'text',text:'Hi'}]};
const uiMessages = [[],null,[user],[uiUser],[{...uiUser,id:''}],[{...uiUser,parts:[]}],
  [{...uiUser,role:'tool'}],...[{type:'text'},{type:'text',text:'Hi',state:'streaming'},
  {type:'reasoning',text:'demo'},{type:'unknown'},{type:'step-start'},
  {type:'file',url:'data:abc',mediaType:'text/plain'},{type:'data-info',data:true},
  {type:'tool-test',state:'input-available',toolCallId:'a'},
  {type:'tool-test',state:'output-available',toolCallId:'a',input:{}},
  {type:'tool-test',state:'output-error',toolCallId:'a',errorText:'oops'},
  {type:'dynamic-tool',state:'input-available',toolCallId:'a'},
  {type:'data-',data:1},{type:'steering-message',id:'s',parts:[]},
  {type:'text',text:'Hi',citations:[{source:{type:'source',sourceType:'url',id:'s',url:'u'}}]},
  {type:'file',url:'u',mediaType:'m',providerReference:{a:'b'}}].map(part=>[{...uiUser,parts:[part]}])];
const baseFrame = {type:'send',requestId:'r',id:'chat',trigger:'submit-message',headers:{},body:{},messages:[uiUser]};
const resume = {type:'resume',requestId:'r',id:'chat',headers:{x:'a'},body:{}};
for (const sdk of [ai,ui]) {
  await compareAsync('ui-valid',uiMessages,async messages=>(await sdk.safeValidateUIMessages({messages})).success);
  await compareAsync('ws-valid',[...uiMessages.map(messages=>({...baseFrame,messages})),
    {...baseFrame,trigger:'invalid'},{...baseFrame,messageId:0},{...baseFrame,headers:{bad:1}},
    {...baseFrame,headers:[]},{...baseFrame,headers:JSON.parse('{"__proto__":"x"}')},
    {...baseFrame,body:[]},{...baseFrame,body:JSON.parse('{"__proto__":1}')},
    {...baseFrame,trigger:'regenerate-message'},{...baseFrame,messages:null},
    {...baseFrame,messages:[{role:'user',id:'u',parts:[{type:'text',text:'Hi'}]}],extra:1},
    {type:'abort',requestId:'r',extra:1},{type:'abort',requestId:null},
    {type:'abort'},resume,...[-1,0,-0,1.5,4,'5',null,9007199254740991,9007199254740992]
      .map(lastSequence=>({...resume,lastSequence}))],
    async value=>(await sdk.safeValidateWebSocketChatTransportRequest({value})).success);
  await compareAsync('chunk-valid',[...streamCases.flat(),...agentChunks,{type:'fake'},{type:'error'},
    {type:'finish',finishReason:'unsupported'},{type:'text-delta',id:'x'},{type:'data-a',transient:1}],
    async value=>(await sdk.uiMessageChunkSchema().validate(value)).success);
}

const malformed = [null,{},[{}],[null],[{role:'unrecognized'}],[{role:'system',content:[]}],
  [assistant(call,call)],[assistant(call,approval),outputs(response,response,result,result)],
  [assistant(call),user],[assistant(call),system],[assistant(call,result)],[assistant(approval)],
  [assistant(call),outputs({...result,toolName:'other'})],[outputs(response)],[outputs({...response,providerExecuted:true})],
  [assistant({type:'file',data:'x'})],[outputs({type:'text',text:'Hi'})],[assistant({type:'image',image:'x'})],
  [assistant({...call,toolCallId:''})],[assistant({...call,input:{x:1}})],[assistant({...call,providerExecuted:true},result)],
  [{role:'user',content:[{type:'file',mediaType:'image/png',data:'example'}]}]];
const validation = [];
for(const messages of [...histories,...malformed]) {
  validation.push([messages,true,true],[messages,false,false]);
  if(Array.isArray(messages)) validation.push([messages,true,false,[assistant(call)]]);
}
compare('validate',validation,([messages,allowSystemMessages,allowTrailingPendingToolCalls,previousMessages])=>
  ai.validateModelMessages({messages,allowSystemMessages,allowTrailingPendingToolCalls,previousMessages}).issues);

const delta = (text,id='a',type='text-delta')=>({type,id,text});
const smoothInputs = [
  [delta('he'),delta('llo  wo'),delta('rld!'),{type:'finish'}],
  [delta('  hi\n\n'),delta('🌎\u3000yes'),delta('!','b'),{type:'finish'}],
  [delta('reason','a','reasoning-delta'),delta('then'),{type:'ping'},delta(' now '),{type:'finish'}],
  [delta('one'),{...delta('two three '),providerMetadata:{x:{v:true}}},delta('four'),{type:'finish'}],
  [delta('one'),{...delta(''),providerMetadata:{x:{v:true}}},delta('end'),{type:'finish'}],
];
await compareAsync('smooth',smoothInputs.flatMap(parts=>[['word',parts],['line',parts]]),
  async ([chunking,parts])=>Array.fromAsync(ReadableStream.from(parts)
    .pipeThrough(ai.smoothStream({chunking,delayInMs:null})({tools:{}}))));

await (await import('./tool-catalog.mjs')).testCatalog(compare, compareAsync);
await (await import('./discovery.mjs')).testDiscovery(compareAsync);
await (await import('./context-tools.mjs')).testContextTools(compareAsync);
await (await import('./webhook.mjs')).testWebhook(compareAsync);
(await import('./messages.mjs')).testSchemas(compare);
const sequences = [[],[null],[{},'a',true,1,['x'],null]];
for(const factory of [ai.simulateReadableStream,mocks.simulateReadableStream]){
  await compareAsync('replay',sequences.flatMap(items=>[[items,0,0],[items,10,5],[items,null,2]]),
    async ([chunks,initialDelayInMs,chunkDelayInMs])=>{
      const delays = [];
      const stream = factory({chunks,initialDelayInMs,chunkDelayInMs,_internal:{delay:async ms=>delays.push(ms)}});
      return [delays,await mocks.convertReadableStreamToArray(stream),
        await Array.fromAsync(mocks.convertArrayToAsyncIterable(chunks)),
        await mocks.convertReadableStreamToArray(mocks.convertArrayToReadableStream(chunks))];
    });
}
await (await import('./serial-jobs.mjs')).testSerialJobs(compareAsync);
await compareAsync('jobs',[[],['a'],['fail'],['a','b','fail','c','fail','d']],async jobs=>{
  const queue=new ai.SerialJobExecutor();
  const order=[];
  const results=jobs.map(job=>queue.run(async ()=>{
    await Promise.resolve();
    order.push(job);
    if(job==='fail') throw Error(job);
  }).then(()=>job,()=>null));
  await queue.waitForIdle();
  assert.deepEqual(order,jobs);
  return Promise.all(results);
});
const samples = [[],[0],[1],[-1],[1.5,-1.5],[-0.001,0.1,0.8,0.25,-0.5],[-1,0,1]];
compare('pcm',samples.flatMap(values=>[[1,1],[2,1],[1,2],[44100,24000],[8000,44100],[48000,16000]]
  .map(([from,to])=>[values,from,to])),([values,from,to])=>{
    const input=Float32Array.from(values);
    const encoded=ai.experimental_encodeRealtimeAudio(input);
    return [encoded,Array.from(ai.experimental_decodeRealtimeAudio(encoded)),
      Array.from(ai.experimental_resampleAudio(input,from,to))];
  });
await (await import('./media.mjs')).testMedia(compareAsync);
await (await import('./steering.mjs')).testSteering(compareAsync);
await (await import('./empty-replies.mjs')).testEmptyReplies(compareAsync);
(await import('./registry.mjs')).testRegistry(compare);
(await import('./provider-resolve.mjs')).testProviders(compare);
(await import('./provider-gaps.mjs')).testProviderGaps(compare,compareAsync);
await (await import('./registry.mjs')).testWrappers(compareAsync);
await (await import('./registry-middleware.mjs')).testRegistryMiddleware(compareAsync);
await (await import('./around.mjs')).testAround(compareAsync);
await (await import('./versions.mjs')).testVersions(compareAsync);
await (await import('./model-stream.mjs')).testModelStreaming(compareAsync);
await (await import('./model-reader.mjs')).testReaders(compareAsync);
await (await import('./chat-http.mjs')).testHttp(compareAsync);
await (await import('./chat-decoder.mjs')).testChatDecoder(compareAsync);
await (await import('./chat-fetch.mjs')).testChatFetch(compareAsync);
await (await import('./completion.mjs')).testCompletion(compareAsync);
await (await import('./chat-resume.mjs')).testChatResume(compareAsync);
await (await import('./chat-tools.mjs')).testChatTools(compareAsync);
await (await import('./chat-queue.mjs')).testChatQueue(compareAsync);
await (await import('./chat-http.mjs')).testChatState(compareAsync,()=>
  execFileSync(runner,['direct-chat'],{cwd,encoding:'utf8',timeout:10000}).trim().split(/\r?\n/)
    .filter(line=>line.startsWith('data: {')).map(line=>JSON.parse(line.slice(6))));
await (await import('./chat-gaps.mjs')).testChatGaps(compareAsync);
await (await import('./answers.mjs')).testAnswers(compareAsync);
await (await import('./inputs.mjs')).testInputs(compareAsync);
await (await import('./approval.mjs')).testApprovals(compareAsync);
await (await import('./shapes.mjs')).testShapes(compareAsync);
await (await import('./output.mjs')).testOutput(compareAsync);
await (await import('./output-wire.mjs')).testOutputWire(compareAsync);
await (await import('./output-results.mjs')).testOutputResults(compareAsync);
await (await import('./output-stream.mjs')).testOutputStream(compareAsync);
await (await import('./objects.mjs')).testObjects(compareAsync);
await (await import('./object-stream.mjs')).testObjectStreams(compareAsync);
await (await import('./model-prompt.mjs')).testModelPrompts(compareAsync);
await (await import('./prompt-file.mjs')).testPromptFiles(compareAsync);
await (await import('./realtime.mjs')).testRealtime(compare,compareAsync);
await (await import('./errors.mjs')).testErrors(compareAsync);
await (await import('./caller.mjs')).testCaller(compareAsync);
await (await import('./mock-contracts.mjs')).testMocks(compareAsync,mockCases);
await (await import('./responses.mjs')).testResponses(compareAsync);
await (await import('./partial.mjs')).testPrefixes(compare);
await (await import('./resume.mjs')).testResume(compareAsync);
await (await import('./chunks.mjs')).testChunks(compareAsync);
await (await import('./ui-parse.mjs')).testMessages(compareAsync);
await (await import('./convert-ui.mjs')).testConversion(compareAsync);
await (await import('./active-catalog.mjs')).testActiveCatalog(compare);
(await import('./ui-chunk.mjs')).testUIChunks(compare);
await (await import('./ui-chunk.mjs')).testUIStreams(compareAsync);
await (await import('./tool-inputs.mjs')).testToolInputs(compareAsync);
await (await import('./agent-context.mjs')).testAgentContext(compareAsync);
await (await import('./agent-resume.mjs')).testAgentResume(compareAsync);
await (await import('./agent-resume.mjs')).testResumeStream(compareAsync);
await (await import('./agent-resume.mjs')).testResumeUI(cwd,runner);
(await import('./agent-resume.mjs')).testApprovalErrors(compare);
await (await import('./tool-execution.mjs')).testExecution(compareAsync,cwd,runner);
await (await import('./background.mjs')).testBackground(compareAsync);
await (await import('./tool-errors.mjs')).testToolErrors(compare,compareAsync);
(await import('./response-errors.mjs')).testResponseErrors(compare);
const providerErrors = await import('./provider-errors.mjs');
providerErrors.testProviderErrors(compare);
await providerErrors.testPromptChecks(compareAsync);
const liveStreams = await import('./live-streams.mjs');
await liveStreams.testConsumeStream(compareAsync);
await liveStreams.testLiveUI(compareAsync);
await (await import('./pipe-live.mjs')).testPipe(compareAsync);
await (await import('./smooth-live.mjs')).testPacing(compareAsync);
await (await import('./retry.mjs')).testRetries(compareAsync);
await (await import('./provider-http.mjs')).testProviderHTTP(compareAsync);
await (await import('./provider-http.mjs')).testProviderResponses(compareAsync);
await (await import('./retry-stream.mjs')).testStreamRetry(compareAsync);
await (await import('./retry-stream.mjs')).testErrorObjects(compareAsync);
await (await import('./retry-stream.mjs')).testStreamReplay(compareAsync);
await (await import('./replay-agent.mjs')).testReplayAgent(compareAsync);
await (await import('./tool-order.mjs')).testToolOrder(compareAsync);
await (await import('./agent-parts.mjs')).testAgentParts(compareAsync);
await (await import('./agent-parts.mjs')).testAgentPartErrors(compareAsync);
await (await import('./agent-parts.mjs')).testRecoveredStreams(compareAsync);
await (await import('./agent-parts.mjs')).testExhaustedStreams(compareAsync);
await (await import('./agent-parts.mjs')).testAgentMetadata(compareAsync);
await (await import('./agent-parts.mjs')).testAgentTimings(compareAsync);
await (await import('./agent-parts.mjs')).testBufferedPerformance(compareAsync);
await (await import('./agent-parts.mjs')).testBufferedMetadata(compareAsync);
await (await import('./agent-parts.mjs')).testAgentInclude(compareAsync);
await (await import('./agent-parts.mjs')).testAgentMessages(compareAsync);
await (await import('./agent-parts.mjs')).testAgentRawChunks(compareAsync);
await (await import('./agent-parts.mjs')).testRawBoundary(compareAsync);
await (await import('./agent-parts.mjs')).testChatPrefix(compareAsync);
await (await import('./agent-parts.mjs')).testResponsesGrace(compareAsync);
await (await import('./agent-parts.mjs')).testMalformedEvents(compareAsync);
await (await import('./agent-parts.mjs')).testEventShapes(compareAsync);
await (await import('./agent-parts.mjs')).testResponsesFailures(compareAsync);
await (await import('./agent-parts.mjs')).testResponsesMetadata(compareAsync);
await (await import('./agent-parts.mjs')).testMixedEvents(compareAsync);
await (await import('./agent-parts.mjs')).testChatContent(compareAsync);
await (await import('./agent-parts.mjs')).testChatToolDeltas(compareAsync);
await (await import('./agent-parts.mjs')).testBufferedChatTools(compareAsync);
await (await import('./agent-parts.mjs')).testChatToolTypes(compareAsync);
await (await import('./agent-parts.mjs')).testChatUsage(compareAsync);
await (await import('./provider-options.mjs')).testProviderOptions(compareAsync);
await (await import('./provider-options.mjs')).testEmptyMessages(compareAsync);
await (await import('./anthropic-options.mjs')).testAnthropicModels(compareAsync);
await (await import('./anthropic-options.mjs')).testAnthropicOptions(compareAsync);
await (await import('./openai-options.mjs')).testOpenAIChatModels(compareAsync);
await (await import('./openai-options.mjs')).testOpenAIChatOptions(compareAsync);
await (await import('./openai-options.mjs')).testOpenAIResponsesModels(compareAsync);
await (await import('./openai-options.mjs')).testOpenAIResponsesOptions(compareAsync);
await (await import('./openai-options.mjs')).testOpenAIStoredHistory(compareAsync);
await (await import('./openai-options.mjs')).testOpenAILogprobs(compareAsync);
await (await import('./compatible-options.mjs')).testCompatibleOptions(compareAsync);
await (await import('./compatible-options.mjs')).testCompatibleMetadata(compareAsync);
await (await import('./compatible-hooks.mjs')).testCompatibleTransforms(compareAsync);
await (await import('./compatible-hooks.mjs')).testCompatibleHooks(compareAsync);
await (await import('./parallel-calls.mjs')).testParallelCalls(compareAsync);
await (await import('./parallel-calls.mjs')).testParallelHistory(compareAsync);
await (await import('./google-options.mjs')).testGoogleModels(compareAsync);
await (await import('./google-options.mjs')).testGoogleOptions(compareAsync);
await (await import('./google-options.mjs')).testGoogleHistory(compareAsync);
await (await import('./message-options.mjs')).testClaudeCache(compareAsync);
await (await import('./message-options.mjs')).testSystemMessages(compareAsync);
await (await import('./message-options.mjs')).testClaudeHistory(compareAsync);
await (await import('./message-options.mjs')).testOpenAIMessageOptions(compareAsync);
await (await import('./message-options.mjs')).testOpenAIUpdates(compareAsync);
await (await import('./message-options.mjs')).testOpenAILoadedTools(compareAsync);
await (await import('./message-options.mjs')).testCompatibleMessageOptions(compareAsync);
await (await import('./message-options.mjs')).testReasoningHistory(compareAsync);
await (await import('./provider-tools.mjs')).testClaudeProviderTools(compareAsync);
await (await import('./provider-tools.mjs')).testOpenAIProviderTools(compareAsync);
await (await import('./provider-tools.mjs')).testGoogleProviderTools(compareAsync);
await (await import('./provider-tools.mjs')).testChatProviderTools(compareAsync);
await (await import('./provider-tools.mjs')).testClaudeToolChanges(compareAsync);
await (await import('./provider-tools.mjs')).testLoadedCustomTools(compareAsync);
await (await import('./provider-tools.mjs')).testOpenAIClientHistory(compareAsync);
await (await import('./provider-tools.mjs')).testClaudeClientHistory(compareAsync);
await (await import('./provider-tools.mjs')).testClaudeServerHistory(compareAsync);
await (await import('./provider-tools.mjs')).testResponsesServerHistory(compareAsync);
await (await import('./provider-tools.mjs')).testGoogleServerHistory(compareAsync);
await (await import('./provider-tools.mjs')).testSeparateServerResults(compareAsync);
await (await import('./source-parts.mjs')).testSources(compareAsync);
await (await import('./anthropic-sources.mjs')).testAnthropicSources(compareAsync);
await (await import('./anthropic-tools.mjs')).testAnthropicTools(compareAsync);
await (await import('./anthropic-tools.mjs')).testHostedNames(compareAsync);
await (await import('./anthropic-tools.mjs')).testLateResults(compareAsync);
await (await import('./anthropic-tools.mjs')).testPartOrder(compareAsync);
await (await import('./anthropic-tools.mjs')).testClaudeClientTools(compareAsync);
await (await import('./anthropic-tools.mjs')).testAnswerTool(compareAsync);
await (await import('./anthropic-tools.mjs')).testOutputLimit(compareAsync);
await (await import('./anthropic-tools.mjs')).testStrictStreams(compareAsync);
await (await import('./anthropic-tools.mjs')).testPings(compareAsync);
await (await import('./search-parts.mjs')).testSearch(compareAsync);
await (await import('./search-parts.mjs')).testItems(compareAsync);
await (await import('./search-parts.mjs')).testHostedItems(compareAsync);
await (await import('./search-parts.mjs')).testClientTools(compareAsync);
await (await import('./agent-parts.mjs')).testHeldTools(compareAsync);
await (await import('./search-parts.mjs')).testLatePrograms(compareAsync);
await (await import('./search-parts.mjs')).testItemOrder(compareAsync);
await (await import('./google-parts.mjs')).testGoogleParts(compareAsync);
await (await import('./google-parts.mjs')).testGoogleHosted(compareAsync);
await (await import('./google-parts.mjs')).testGoogleContinuations(compareAsync);
await (await import('./google-parts.mjs')).testGoogleCuts(compareAsync);
await (await import('./google-parts.mjs')).testGoogleAnswers(compareAsync);
await (await import('./google-parts.mjs')).testAssistantFiles(compareAsync);
await (await import('./replay-agent.mjs')).testProviderAgents(compareAsync);
await (await import('./replay-agent.mjs')).testResponsesAgents(compareAsync);
await (await import('./replay-agent.mjs')).testFinishGuards(compareAsync);
await (await import('./replay-agent.mjs')).testBufferedAgents(compareAsync);
await (await import('./replay-agent.mjs')).testGeminiAgents(compareAsync);
await (await import('./reasoning-agent.mjs')).testReasoningAgents(compareAsync);
await (await import('./reasoning-agent.mjs')).testResponsesReasoning(compareAsync);
await (await import('./replay-agent.mjs')).testReplayUI(compareAsync);
await (await import('./images.mjs')).testImages(compareAsync);
await (await import('./native-images.mjs')).testNativeImages(compareAsync);
await (await import('./embedding.mjs')).testEmbeddings(compareAsync);
await (await import('./rerank.mjs')).testRerank(compareAsync);
await (await import('./decide.mjs')).testDecide(compareAsync);
await (await import('./telemetry-events.mjs')).testTelemetryMedia(compareAsync);
await (await import('./telemetry-events.mjs')).testTelemetryObjects(compareAsync);
await (await import('./telemetry-events.mjs')).testTelemetryText(compareAsync);
await (await import('./telemetry-events.mjs')).testTelemetryChanges(compareAsync);
await (await import('./scope-gaps.mjs')).testScopeGaps(compare, compareAsync);
await (await import('./experimental-gaps.mjs')).testExperimentalGaps(compare, compareAsync);
await (await import('./agent-ui-gaps.mjs')).testAgentUIGaps(compare, compareAsync);
await (await import('./ui-gaps.mjs')).testUIGaps(compare, compareAsync);
await (await import('./ui-stream-options.mjs')).testUIStreamOptions(compareAsync);
await (await import('./ui-agent-call.mjs')).testUIAgentCall(compareAsync);
await (await import('./ui-agent-call.mjs')).testUIPreparedStep(compareAsync);
await (await import('./ui-audit.mjs')).testUIAudit(compare, compareAsync);
await (await import('./ui-history-audit.mjs')).testUIHistoryAudit(compareAsync);
await (await import('./ui-chat-audit.mjs')).testUIChatAudit(compareAsync);
await (await import('./ui-overlap-audit.mjs')).testUIOverlapAudit(compareAsync);
await (await import('./ui-transport-audit.mjs')).testUITransportAudit(compareAsync);
await (await import('./ui-socket-audit.mjs')).testUISocketAudit(compareAsync);
await (await import('./structured-gaps.mjs')).testStructuredGaps(compare, compareAsync);
await (await import('./schema-audit.mjs')).testSchemaAudit(compareAsync);
await (await import('./tool-schemas.mjs')).testToolSchemas(compareAsync);
(await import('./url-hosts.mjs')).testURLHosts(compare);
await (await import('./gateway-gaps.mjs')).testGatewayGaps(compare, compareAsync);
await (await import('./model-gaps.mjs')).testModelGaps(compare, compareAsync);
await (await import('./wire-gaps.mjs')).testWireGaps(compareAsync);
await (await import('./service-gaps.mjs')).testServiceGaps(compare, compareAsync);
await (await import('./gateway-streams.mjs')).testGatewayMediaStreams(compareAsync);
await (await import('./core-audit.mjs')).testCoreAudit(compare, compareAsync);
await (await import('./core-audit.mjs')).testToolAborts(compareAsync);
await (await import('./core-audit.mjs')).testRepeatedCalls(compareAsync);
await (await import('./core-audit.mjs')).testMendedCalls(compareAsync);
await (await import('./text-result.mjs')).testTextResults(compareAsync);
await (await import('./text-result.mjs')).testGatewayText(compareAsync);
await (await import('./gateway-model.mjs')).testGatewayModel(compareAsync);
await (await import('./text-result.mjs')).testTextTimeouts(compareAsync);
await (await import('./agent-loop.mjs')).testAgentCalls(compareAsync);
await (await import('./agent-loop.mjs')).testGatewayAgents(compareAsync);
await (await import('./agent-loop.mjs')).testAgentLimits(compareAsync);
await (await import('./agent-loop.mjs')).testAgentTimeouts(compareAsync);
await (await import('./stream-run.mjs')).testStreamRuns(compareAsync);
await (await import('./stream-run.mjs')).testStreamAborts(compareAsync);
await (await import('./stream-run.mjs')).testStreamTimeouts(compareAsync);
await (await import('./stream-run.mjs')).testStreamRetries(compareAsync);
await (await import('./stream-run.mjs')).testGatewayStreams(compareAsync);
await (await import('./gateway-stream.mjs')).testGatewayParts(compareAsync);
await (await import('./agent-loop.mjs')).testGatewayAgentStreams(compareAsync);
await (await import('./stream-views.mjs')).testStreamViews(compareAsync);
await (await import('./stream-views.mjs')).testLowMemory(compareAsync);
await (await import('./stream-views.mjs')).testLowMemoryTransforms(compareAsync);
await (await import('./stream-views.mjs')).testLowMemoryAborts(compareAsync);
await (await import('./stream-run.mjs')).testRefusedRetries(compareAsync);
await (await import('./stream-run.mjs')).testSilentReplies(compareAsync);
await (await import('./agent-loop.mjs')).testAgentStreams(compareAsync);
await (await import('./agent-loop.mjs')).testAgentStreamLimits(compareAsync);
await (await import('./agent-loop.mjs')).testAgentStreamAborts(compareAsync);
await (await import('./agent-loop.mjs')).testAgentStreamTimeouts(compareAsync);
await (await import('./stream-transform.mjs')).testStreamTransforms(compareAsync);
await (await import('./stream-transform.mjs')).testTransformAborts(compareAsync);
await (await import('./claude-blocks.mjs')).testClaudeBlocks(compareAsync);
await (await import('./provider-blocks.mjs')).testProviderBlocks(compareAsync);
await (await import('./object-blocks.mjs')).testObjectBlocks(compareAsync);
