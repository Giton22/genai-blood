// Audit of the UI helper exports: inputs that the other suites leave out.
import assert from 'node:assert/strict';
import * as ai from 'ai';
import {sdkWriter,warningCall} from './ui-gaps.mjs';

const plain = value => JSON.parse(JSON.stringify(value,(key,item)=>item instanceof Error ? {...item,name:item.name,message:item.message} : item) ?? 'null');
// The same sequence on every run (mulberry32).
const random = seed => () => {
  seed = (seed+0x6D2B79F5)|0;
  let t = Math.imul(seed^(seed>>>15),1|seed);
  t = (t+Math.imul(t^(t>>>7),61|t))^t;
  return ((t^(t>>>14))>>>0)/4294967296;
};
const quiet = async run => {
  const previous = globalThis.AI_SDK_LOG_WARNINGS, warnings = [];
  globalThis.AI_SDK_LOG_WARNINGS = event => { warnings.push(...event.warnings.map(item=>item.message)); };
  try { return await run(warnings); } finally { globalThis.AI_SDK_LOG_WARNINGS = previous; }
};

// Leave out inputs that crash the SDK with this message, and count them.
async function usable(cases,sdk,crash,count) {
  const kept = [];
  for (const input of cases) {
    try { await sdk(input); kept.push(input); }
    catch (error) { if (!(error instanceof TypeError) || !crash.test(error.message)) throw error; }
  }
  assert.equal(cases.length-kept.length,count,'SDK crashes left out');
  return kept;
}

const meta = {vendor:{n:1}}, call = {toolCallId:'c',toolName:'run',input:{a:1}};
const parts = [
  {type:'start'},{type:'start-step'},{type:'finish-step'},{type:'finish-step',runningToolResults:[{type:'tool-result',toolCallId:'c',toolName:'run',output:{type:'text',value:'busy'}}]},
  {type:'finish-step',lateToolCallIds:['c']},{type:'reset-step'},{type:'finish',finishReason:'stop'},{type:'finish',finishReason:'tool-calls'},{type:'abort'},{type:'abort',reason:'r'},
  {type:'text-start',id:'t'},{type:'text-start',id:'u',providerMetadata:meta},{type:'text-delta',id:'t',text:'Hi'},{type:'text-delta',id:'u',text:' é🌍',providerMetadata:meta},
  {type:'text-end',id:'t'},{type:'text-end',id:'u',citations:[{source:{type:'source',sourceType:'url',id:'s',url:'u'},startIndex:0,endIndex:1}]},
  {type:'reasoning-start',id:'t'},{type:'reasoning-delta',id:'t',text:'why'},{type:'reasoning-end',id:'t',providerMetadata:meta},
  {type:'tool-input-start',id:'c',toolName:'run'},{type:'tool-input-start',id:'d',toolName:'live',dynamic:true,title:'T'},{type:'tool-input-start',id:'e',toolName:'run',inputEncoding:'text'},
  {type:'tool-input-delta',id:'c',delta:'{"a":'},{type:'tool-input-delta',id:'c',delta:'1}'},{type:'tool-input-delta',id:'d',delta:'{"b":[1,'},{type:'tool-input-delta',id:'e',delta:'raw'},{type:'tool-input-end',id:'c'},
  {type:'tool-call',...call},{type:'tool-call',...call,toolCallId:'d',toolName:'live',dynamic:true},{type:'tool-call',...call,providerExecuted:true,providerMetadata:meta},
  {type:'tool-call',...call,invalid:true,dynamic:true,error:'bad'},{type:'tool-call',...call,invalid:1,error:{e:1}},{type:'tool-call',...call,toolCallId:'e',input:'raw',toolMetadata:{k:1}},
  {type:'tool-result',...call,output:{x:1}},{type:'tool-result',...call,output:1,preliminary:true},{type:'tool-result',...call,toolCallId:'d',toolName:'live',dynamic:true,output:null},{type:'tool-result',...call,providerExecuted:true,output:'x'},
  {type:'tool-error',...call,error:'bad'},{type:'tool-error',...call,error:{e:1}},{type:'tool-error',...call,providerExecuted:true,error:{code:'x'}},{type:'tool-error',...call,toolCallId:'d',toolName:'live',dynamic:true,error:null},
  {type:'tool-approval-request',approvalId:'p',toolCall:call},{type:'tool-approval-request',approvalId:'q',toolCall:{...call,toolCallId:'d'},isAutomatic:true,reason:'r',signature:'s'},
  {type:'tool-approval-response',approvalId:'p',approved:true},{type:'tool-approval-response',approvalId:'q',approved:false,reason:'no'},{type:'tool-output-denied',toolCallId:'c'},
  {type:'file',file:{mediaType:'a/b',base64:'QQ=='}},{type:'reasoning-file',file:{mediaType:'a/b',base64:'QQ=='}},{type:'custom',kind:'a.b'},
  {type:'source',sourceType:'url',id:'s',url:'u',title:'t'},{type:'source',sourceType:'document',id:'s',mediaType:'a/b',title:'t'},
  {type:'steering-message',id:'n',message:{role:'user',content:'go'}},{type:'steering-message',id:'n',message:{role:'user',content:[{type:'file',data:'QQ==',mediaType:'a/b'}]}},
  {type:'error',error:'one'},{type:'error',error:{name:'Two',message:'two'}},{type:'raw',rawValue:1},{type:'ping'},
  {type:'tool-error',...call,providerExecuted:true,error:null},{type:'tool-error',...call,providerExecuted:true,error:{code:null,list:[1.5,'é']}},{type:'future'},
];
const metadataValues = [null,null,0,'',false,'text',{},{a:1},{a:{b:1}},{a:{c:[1]}},{a:null},[1],[]];
const histories = [undefined,undefined,[],[{id:'u',role:'user',parts:[]}],
  [{id:'m',role:'assistant',metadata:{a:{z:1},k:1},parts:[{type:'text',text:'old',state:'done'}]}],
  [{id:'u',role:'user',parts:[]},{id:'m',role:'assistant',parts:[{type:'tool-run',toolCallId:'c',state:'approval-responded',input:{a:1},approval:{id:'p',approved:true}}]}],
  [{id:'m',role:'assistant',parts:[{type:'step-start'},{type:'dynamic-tool',toolName:'live',toolCallId:'d',state:'input-available',input:{}}]},{id:'u',role:'user',parts:[]}]];

// Short runs that are valid on their own. Random mixes reach the later parts.
const runs = [
  [parts[1]],[parts[2]],[parts[3]],[parts[4]],[parts[5]],[parts[10],parts[12],parts[14]],[parts[11],parts[13],parts[15]],[parts[16],parts[17],parts[18]],
  [parts[19],parts[22],parts[23],parts[27]],[parts[20],parts[24],parts[28]],[parts[21],parts[25],parts[32]],[parts[27],parts[33]],[parts[27],parts[34],parts[33]],[parts[29],parts.at(-3)],[parts[29],parts.at(-2)],
  [parts[28],parts[35]],[parts[29],parts[36]],[parts[30],parts[37]],[parts[31],parts[38]],[parts[27],parts[38]],[parts[29],parts[39]],[parts[28],parts[40]],
  [parts[27],parts[41],parts[43],parts[33]],[parts[28],parts[42],parts[44]],[parts[27],parts[41],{...parts[43],approved:false},parts[45]],
  ...parts.slice(46,55).map(part=>[part]),
];

function streamCases() {
  const next = random(11), pick = list => list[Math.floor(next()*list.length)], cases = [];
  for (let n=0;n<6000;n++) {
    // Half of the runs start in order, so that they reach the later parts.
    const list = next() < 0.5 ? [parts[0],parts[1]] : [], length = 1+Math.floor(next()*9);
    if (next() < 0.6) {
      list.splice(0,list.length,parts[0]);
      for (let k=0;k<length;k++) {
        const run = pick(runs), at = next() < 0.2 ? Math.floor(next()*list.length) : list.length;
        list.splice(at,0,...run);
      }
      list.push(next() < 0.8 ? parts[6] : parts[9]);
    }
    while (list.length < length+2) list.push(pick(next() < 0.98 ? parts.slice(0,-1) : parts));
    const settings = {track:next() < 0.8};
    const history = pick(histories);
    if (history) settings.originalMessages = history;
    if (next() < 0.4) settings.responseMessageId = pick(['reply','']);
    for (const key of ['sendReasoning','sendSources','sendStart','sendFinish','redactToolErrors']) if (next() < 0.25) settings[key] = next() < 0.5;
    if (next() < 0.3) settings.custom = true;
    if (next() < 0.3) settings.tools = pick([{},{run:{}},{live:{type:'dynamic'},run:{type:'function'}}]);
    const metas = next() < 0.4 ? list.map(()=>pick(metadataValues)) : [];
    cases.push({what:'audit-stream',parts:list,settings,metas,...(next() < 0.1 ? {sourceError:'lost'} : next() < 0.1 ? {cancel:true} : {})});
  }
  return cases;
}

async function sdkStream(input) {
  return quiet(async warnings => {
    const {track,custom,responseMessageId,...options} = input.settings;
    const result = {ok:true,chunks:[],steps:[],end:null};
    let at = 0;
    if (custom) options.onError = () => 'masked';
    if (responseMessageId !== undefined) options.generateMessageId = () => responseMessageId;
    if (input.metas.length) options.messageMetadata = () => input.metas[at++];
    if (track) {
      if (input.only !== 'end') options.onStepEnd = event => { result.steps.push(plain(event)); };
      if (input.only !== 'step') options.onEnd = event => { result.end = plain(event); };
    }
    let sent = 0;
    const stream = new ReadableStream({pull(controller) {
      if (sent < input.parts.length) controller.enqueue(input.parts[sent++]);
      else if (input.sourceError) controller.error(new Error(input.sourceError));
      else if (!input.cancel) controller.close();
    }},{highWaterMark:0});
    const reader = ai.toUIMessageStream({stream,...options}).getReader();
    try {
      while (true) {
        const pending = reader.read();
        const {done,value} = input.cancel ? await Promise.race([pending,new Promise(resolve=>setTimeout(()=>resolve({done:true}),5))]) : await pending;
        if (done) break;
        result.chunks.push(plain(value));
      }
      if (input.cancel) await reader.cancel();
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) throw error;
      result.ok = false;
    }
    result.warning = warningCall(warnings);
    return result;
  });
}

// Every way to pass file data in a steering message, with the SDK's own error.
function chunkCases() {
  const cases = [], add = (part,settings={}) => cases.push({what:'audit-chunk',part,settings});
  const datas = ['','QQ==','Q','%%%','not a url','data:','data:,hi','data:text/plain;base64,QQ==','data:;base64,QQ==','DATA:image/png;base64,QQ==','data:image/png;charset=utf-8;base64,QQ==',
    'data:image/png;base64,','https://x.invalid','HTTPS://X.invalid/A B','ftp://a/b','file:///c:/x','mailto:a@b','//a/b','é🌍','QQ-_',' QQ==',null,5,true,
    {type:'data',data:'QQ=='},{type:'data',data:'data:image/png;base64,QQ=='},{type:'data',data:''},{type:'data',data:null},{type:'data',data:5},{type:'data',data:{a:1}},{type:'data'},
    {type:'url',url:'https://a.invalid'},{type:'url',url:'data:image/png;base64,QQ=='},{type:'text',text:''},{type:'text',text:'é'},
    {type:'reference',reference:{}},{type:'reference',reference:{a:'b'}},{type:'other'},{type:'other',data:'QQ=='},{a:'b'},{}];
  for (const data of datas) for (const mediaType of [undefined,'','a/b','image/*']) for (const filename of [undefined,'n']) {
    const file = {type:'file',data,mediaType,filename}, image = {type:'image',image:data,mediaType};
    for (const content of [[file],[image],[{type:'text',text:'x'},image,file]]) add({type:'steering-message',id:'s',message:{role:'user',content}});
  }
  add({type:'steering-message',id:'s',message:{role:'user',content:[{type:'file',mediaType:'a/b'}]}});
  add({type:'steering-message',id:'s',message:{role:'user',content:[]}});
  for (const type of ['','start ','Start','text','tool','data-x','tool-output-available','message-metadata','source-url']) add({type,id:'x'});
  for (const type of ['start','finish','finish-step','text-start']) for (const messageMetadata of [null,0,'',false,'x',[],{},{a:1}])
    for (const responseMessageId of [undefined,'','r']) add({type,id:'t',finishReason:'stop'},{messageMetadata,responseMessageId});
  for (const finishReason of ['length','content-filter','tool-calls','error','interrupted','other','unknown',undefined]) add({type:'finish',finishReason});
  return cases.map(plain);
}
function sdkChunk({part,settings}) {
  try { return {ok:true,value:plain(ai.toUIMessageChunk(part,settings) ?? null)}; }
  catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) throw error;
    return {ok:false,error:plain(error)};
  }
}

// Chunk types and enum values that no other suite sends to the schema.
const schemaCases = [...['length','content-filter','tool-calls','error','interrupted','other','unknown','Stop',''].map(finishReason=>({type:'finish',finishReason})),
  ...['','data','data-','data','text','tool-','tool-output','step-start','Start','start '].map(type=>({type,id:'x',data:1})),
  ...['text','json','xml',''].map(inputEncoding=>({type:'tool-input-start',toolCallId:'c',toolName:'',inputEncoding})),
  {type:'tool-input-available',toolCallId:'',toolName:''},{type:'tool-output-available',toolCallId:''},{type:'message-metadata'},{type:'custom',kind:'nodot'},{type:'custom',kind:''},
  {type:'steering-message',id:'s',parts:[]},{type:'text-end',id:'t',citations:[]},{type:'finish-step',runningToolResults:[],lateToolCallIds:[]},{type:'data-x'},{type:'start',messageId:''}];
const sdkSchema = async ({chunk}) => {
  const result = await ai.uiMessageChunkSchema().validate(chunk);
  return result.success ? {ok:true,value:result.value} : {ok:false};
};

// Broken JSON made of random tokens.
function partialCases() {
  const next = random(7), pick = list => list[Math.floor(next()*list.length)], texts = new Set();
  const tokens = ['{','}','[',']','"',':',',','a','t','tr','true','n','null','fals','-','1','0','.','5','e','E','+','\\','\\u','\\u00','00','41','\\"','\\n',' ','\n','é','🌍','"a"','"a":','"b":1','{"','["','x'];
  for (let n=0;n<20000;n++) {
    let text = '';
    for (let k=1+Math.floor(next()*9);k>0;k--) text += pick(tokens);
    texts.add(text);
  }
  return [...texts];
}
const equalTexts = ['{"a":1,"a":1}','{"a":1,"a":2}','{"a":2}','{"a":1}','{"a":1,"b":2,"a":1}','{"b":2,"a":1}','{"a":{"x":1,"x":1}}','{"a":{"x":1}}','{"constructor":1,"constructor":1}','{"constructor":1}',
  '"\\u0041"','"A"','[]','{}','""','0','false','null','[null]','[[]]','{"a":null}','{"length":0}','1e2','100','1E-1','0.1','{"__proto__":{"a":1},"b":1}','{"b":1}','{"toString":1}','{"a":{},"b":[]}','{"a":[],"b":{}}'];

// Random IDs have no fixed value: compare the length, the prefix and the symbols.
const describeId = (id,{prefix,separator='-',alphabet}) => {
  if (id === null) return null;
  const head = prefix == null ? '' : prefix+separator, tail = id.slice(head.length);
  return {head:id.slice(0,head.length) === head,length:tail.length,symbols:[...new Set(tail)].sort().join(''),known:[...tail].every(item=>alphabet.includes(item))};
};
const idCases = [{},{prefix:'p'},{size:200},{prefix:'',size:200,alphabet:'abc'},{prefix:'p',separator:'__',alphabet:'01',size:200},{prefix:'p',separator:'ab',alphabet:'ba',size:200},
  {prefix:'p',separator:'ab',alphabet:'xaby',size:4},{prefix:'p',separator:'A'},{prefix:'p',separator:''},{separator:'A',size:300},{alphabet:'aab',size:300},{size:1,alphabet:'z'},{prefix:'p',size:0}];

// Applications write and merge valid chunks in any order.
function writerCases() {
  const next = random(23), pick = list => list[Math.floor(next()*list.length)], chance = odds => next() < odds;
  const start = {type:'tool-input-start',toolCallId:'c',toolName:'run'}, ready = {type:'tool-input-available',toolCallId:'c',toolName:'run',input:{a:1}};
  const groups = [
    [{type:'start'}],[{type:'start',messageId:'n',messageMetadata:{a:{b:1}}}],[{type:'start-step'}],[{type:'finish-step'}],[{type:'reset-step'}],[{type:'start-step'},{type:'finish-step'}],
    [{type:'finish'}],[{type:'finish',finishReason:'length',messageMetadata:{a:{c:2}}}],[{type:'abort',reason:'r'}],[{type:'error',errorText:'e'}],[{type:'error',errorText:'lost'}],[{type:'message-metadata',messageMetadata:{k:[1]}}],
    [{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'Hi'},{type:'text-end',id:'t',providerMetadata:meta}],[{type:'text-start',id:'t',providerMetadata:meta},{type:'text-delta',id:'t',delta:'é🌍'}],
    [{type:'reasoning-start',id:'t'},{type:'reasoning-delta',id:'t',delta:'why'},{type:'reasoning-end',id:'t'}],[{type:'data-x',id:'d',data:1}],[{type:'data-x',id:'d',data:{n:2}}],[{type:'data-x',data:3,transient:true}],
    [start,{type:'tool-input-delta',toolCallId:'c',inputTextDelta:'{"a":'},{type:'tool-input-delta',toolCallId:'c',inputTextDelta:'[1,'}],[{...start,dynamic:true,title:'T'}],[{...start,toolCallId:'d',inputEncoding:'text'},{type:'tool-input-delta',toolCallId:'d',inputTextDelta:'raw'}],
    [ready,{type:'tool-output-available',toolCallId:'c',output:{x:1}}],[ready,{type:'tool-output-available',toolCallId:'c',output:1,preliminary:true},{type:'tool-output-available',toolCallId:'c',output:2}],[ready,{type:'tool-output-error',toolCallId:'c',errorText:'bad'}],
    [ready,{type:'tool-approval-request',approvalId:'p',toolCallId:'c',reason:'r'}],[ready,{type:'tool-approval-request',approvalId:'p',toolCallId:'c'},{type:'tool-approval-response',approvalId:'p',approved:false,reason:'no'},{type:'tool-output-denied',toolCallId:'c'}],
    [{type:'tool-input-error',toolCallId:'e',toolName:'run',input:'x',errorText:'bad'}],[{type:'file',url:'u',mediaType:'a/b'}],[{type:'source-url',sourceId:'s',url:'u'}],[{type:'custom',kind:'a.b'}],
    [{type:'steering-message',id:'n',parts:[{type:'text',text:'go'}]}],[{type:'finish-step',runningToolResults:[{type:'tool-result',toolCallId:'c',toolName:'run',output:{type:'text',value:'busy'}}]}],
  ];
  const cases = [];
  for (let n=0;n<3000;n++) {
    const actions = [], open = [], waiting = [[]];
    for (let k=1+Math.floor(next()*6);k>0;k--) pick(waiting).push(...pick(groups));
    if (chance(0.5)) waiting.push([...pick(groups),...pick(groups)]);
    if (chance(0.2)) waiting.push([...pick(groups)]);
    for (let at=1;at<waiting.length;at++) { actions.push({op:'merge',id:'m'+at}); open.push('m'+at); }
    let returned = false;
    while (true) {
      const ready = waiting.map((rows,at)=>rows.length ? at : -1).filter(at=>at >= 0 && (at === 0 || open.includes('m'+at)));
      if (!ready.length) break;
      const at = pick(ready), chunk = waiting[at].shift();
      actions.push(at ? {op:'push',id:'m'+at,chunk} : {op:'write',chunk});
      if (chance(0.04)) actions.push({op:'outcome',outcome:pick([{status:'completed'},{status:'aborted'},{status:'failed',error:'x'}])});
      if (at && chance(0.05)) { actions.push({op:'fail',id:'m'+at,error:pick(['lost',{code:1}])}); open.splice(open.indexOf('m'+at),1); }
      if (!returned && open.length && chance(0.08)) { actions.push(pick([{op:'return'},{op:'throw',error:pick(['broke','lost'])}])); returned = true; }
      if (chance(0.01)) break;
    }
    if (chance(0.1)) actions.push({op:'cancel'});
    else { for (const id of open) actions.push({op:'close',id}); if (!returned) actions.push({op:'return'}); }
    cases.push({what:'writer',track:chance(0.85),...(chance(0.4) ? {checked:true} : {custom:chance(0.5)}),...(chance(0.15) ? {stepError:pick(['step','step lost'])} : {}),...(chance(0.2) ? {ask:pick(['a','lost',{code:2}])} : {}),
      ...(chance(0.3) ? {generate:pick([{alphabet:'z',size:4},{alphabet:'y',size:0},{alphabet:'z',size:2,prefix:'p'}])} : {}),...(histories[n%histories.length] ? {originalMessages:histories[n%histories.length]} : {}),actions});
  }
  return cases;
}

// A Response with more than one bad option. The runtime words the error, so
// compare the option that it names. Any other error fails the run.
const responseFaults = [[/^keepAliveMs must be /,Error,'keepAliveMs'],[/^init\["status"\] must be in the range of 200 to 599/,RangeError,'status'],
  [/^Response with null body status cannot have body$|^Response constructor: Invalid response status code/,TypeError,'status'],[/^Invalid statusText$/,TypeError,'statusText'],
  [/^Headers\.append: |^Headers constructor: |^Cannot convert argument to a ByteString /,TypeError,'header']];
async function sdkResponse({status,statusText,headers,keepAliveMs}) {
  try {
    const response = ai.createUIMessageStreamResponse({stream:ReadableStream.from([{type:'start'}]),status,statusText,headers,keepAliveMs});
    await response.body.cancel();
    return {status:response.status};
  } catch (error) {
    // The same text is used for a header and for the status text. Headers are read first.
    if (error instanceof TypeError && error.message.startsWith('Cannot convert argument to a ByteString ') && /[^\x00-\xff]/.test(statusText ?? '')) {
      if (!headers?.x || headers.x === '1') return {refused:'statusText'};
    }
    const row = responseFaults.find(([text,type])=>text.test(error.message) && error.constructor === type);
    if (!row) throw error;
    return {refused:row[2]};
  }
}
function responseCases() {
  const cases = [];
  for (const status of [undefined,200,204,205,304,199,600,1000]) for (const statusText of [undefined,'OK','a\nb','a\u0100','\u007f'])
    for (const headers of [undefined,{x:'1'},{'bad name':'x'},{x:'a\nb'},{x:'\u0100'},[['x']]]) for (const keepAliveMs of [undefined,0,2147483648]) cases.push({what:'audit-response',status,statusText,headers,keepAliveMs});
  // A response that is refused never stops the SDK's timer, so use a valid interval only with valid options.
  cases.push({what:'audit-response',keepAliveMs:5},{what:'audit-response',keepAliveMs:2147483647,headers:{x:'1'}});
  return cases;
}

export async function testUIAudit(compare,compareAsync) {
  const ids = idCases.map(options=>({what:'audit-id',options}));
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const project = value => value.error ? value : {...describeId(value.id,{alphabet,...value.options}),
    // A short ID does not use every symbol.
    ...(value.id.length < 200 || (value.options.alphabet ?? alphabet).length > 3 ? {symbols:''} : {})};
  await compareAsync('ui-gaps',ids,({options})=>{
    try { return {options,id:ai.createIdGenerator(options)()}; } catch (error) { return {options,error:plain(error)}; }
  },project);
// JSON.stringify would turn the SDK's -0 into 0, so compare its values directly.
  const texts = partialCases(), parsed = new Map();
  for (const text of texts) { const {state,value} = await ai.parsePartialJson(text); parsed.set(text,value === undefined ? {state} : {state,value}); }
  compare('partial',texts,text=>parsed.get(text));
  const {state} = await ai.parsePartialJson(undefined);
  compare('partial',[null],()=>({state}));
  await compareAsync('equal-raw',equalTexts.flatMap(a=>equalTexts.map(b=>[a,b])),([a,b])=>ai.isDeepEqualData(JSON.parse(a),JSON.parse(b)));
  await compareAsync('ui-gaps',schemaCases.map(chunk=>({what:'chunk',chunk})),sdkSchema);
  await compareAsync('ui-gaps',chunkCases(),sdkChunk);
  await compareAsync('ui-gaps',responseCases(),sdkResponse);
  const writers = writerCases();
  await compareAsync('ui-gaps',writers,sdkWriter);
  // One callback without the other, and work that goes on after the client left.
  await compareAsync('ui-gaps',writers.filter(item=>item.track).slice(0,600).map((item,n)=>({...item,only:n%2 ? 'end' : 'step'})),sdkWriter);
  await compareAsync('ui-gaps',writers.filter(item=>item.actions.at(-1).op === 'cancel').map(item=>({...item,actions:[...item.actions,{op:'write',chunk:{type:'start-step'}},{op:'merge',id:'z'},{op:'push',id:'z',chunk:{type:'start'}},
    {op:'outcome',outcome:{status:'completed'}},{op:'close',id:'z'},{op:'return'}]})),sdkWriter);
  // The default ID is random. Both sides name it once, so its form and every use of it count.
  const named = value => { const text = JSON.stringify(value), id = /"messageId\\":\\"([0-9A-Za-z]{16})\\"/.exec(text)?.[1]; return JSON.parse(id ? text.replaceAll(id,'<id>') : text); };
  await compareAsync('ui-gaps',[undefined,[],[{id:'u',role:'user',parts:[{type:'text',text:'Hi'}]}],[{id:'r',role:'assistant',parts:[]}]].flatMap(originalMessages=>[true,false].map(track=>({what:'writer',generate:'default',track,
    ...(originalMessages ? {originalMessages} : {}),actions:[{op:'write',chunk:{type:'start'}},{op:'write',chunk:{type:'finish-step'}},{op:'return'}]}))),sdkWriter,named);
  // The SDK crashes when it merges metadata with items into a number, string or boolean.
  const cases = await usable(streamCases(),sdkStream,/^Cannot use 'in' operator to search for /,271);
  for (let at=0;at<cases.length;at+=2000) await compareAsync('ui-gaps',cases.slice(at,at+2000),sdkStream);
  await compareAsync('ui-gaps',cases.filter(item=>item.settings.track).slice(0,800).map((item,n)=>({...item,only:n%2 ? 'end' : 'step'})),sdkStream);
}
