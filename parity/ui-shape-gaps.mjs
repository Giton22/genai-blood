// Every field of every UI part, chunk and stream part, replaced by values of
// each JSON type. Zod's own issue text is out of scope and reads `schema`.
import * as ai from 'ai';
import {z} from 'zod';
import assert from 'node:assert/strict';

const values = [null,'','x',0,-1,1.5,true,false,[],[null],[{}],{},{a:1},{a:{b:1}}];
const json = value => JSON.parse(JSON.stringify(value));
function* mutate(root) {
  yield json(root);
  const paths = [];
  const walk = (node,path) => {
    if (node === null || typeof node !== 'object') return;
    for (const key of Object.keys(node)) { paths.push([...path,key]); walk(node[key],[...path,key]); }
  };
  walk(root,[]);
  for (const path of paths) for (const value of [undefined,...values]) {
    const copy = json(root);
    const parent = path.slice(0,-1).reduce((node,key)=>node[key],copy), key = path.at(-1);
    if (value !== undefined) parent[key] = json(value);
    else if (Array.isArray(parent)) parent.splice(Number(key),1);
    else delete parent[key];
    yield copy;
  }
}

const meta = {vendor:{n:1}}, other = {vendor:{m:2},more:{}};
const link = {type:'source',sourceType:'url',id:'s',url:'https://example.invalid/',title:'t',providerMetadata:meta};
const paper = {type:'source',sourceType:'document',id:'d',mediaType:'text/plain',title:'t',filename:'f',providerMetadata:meta};
const citations = [{source:link,startIndex:0,endIndex:2,citedText:'c'},{source:paper}];
const ack = {type:'tool-result',toolCallId:'c',toolName:'run',output:{type:'text',value:'busy'},providerOptions:meta};
const file = {type:'file',mediaType:'text/plain',filename:'f',url:'https://example.invalid/f',providerReference:{vendor:'r'},providerMetadata:meta};
const text = {type:'text',text:'Hi',providerMetadata:meta};
const input = {name:'n'};
const ask = {id:'a',descriptor:{d:1},requestReason:'why',isAutomatic:false,signature:'sig',inputSchemaInput:input};
const grant = {...ask,approved:true,reason:'ok'}, deny = {...grant,approved:false};
const tool = {type:'tool-run',toolCallId:'c',title:'t',toolMetadata:{k:1},providerExecuted:false,callProviderMetadata:meta,input};
const states = [
  {state:'input-streaming',rawInput:'{',inputEncoding:'json'},
  {state:'input-available'},
  {state:'approval-requested',approval:ask},
  {state:'approval-responded',approval:deny},
  {state:'output-available',output:true,preliminary:false,resultProviderMetadata:other,approval:grant},
  {state:'output-error',errorText:'e',rawInput:'r',resultProviderMetadata:other,approval:grant},
  {state:'output-denied',approval:deny},
];
const tools = states.map(state=>({...tool,...state}));
const plainParts = [
  {...text,state:'done',citations},
  {type:'reasoning',id:'r',text:'why',state:'streaming',providerMetadata:meta},
  {type:'custom',kind:'a.b',providerMetadata:meta},
  {type:'source-url',sourceId:'s',url:'u',title:'t',providerMetadata:meta},
  {type:'source-document',sourceId:'s',mediaType:'m',title:'t',filename:'f',providerMetadata:meta},
  file,
  {type:'reasoning-file',mediaType:'m',url:'https://example.invalid/r',providerMetadata:meta},
  {type:'steering-message',id:'s',parts:[text,file]},
  {type:'step-start',runningToolResults:[ack],lateToolCallIds:['c']},
  {type:'data-test',id:'d',data:input},
];
const dynamic = part => ({...part,type:'dynamic-tool',toolName:'run',dynamic:false});
const message = part => ({id:'m',role:'assistant',metadata:input,parts:[part]});

const named = z.object({name:z.string()});
const refines = {
  same: value => value,
  rename: value => ({name:value.name+'!'}),
  fail: () => { throw new Error('Tool input refinement failed.'); },
};
async function sdkParse(input) {
  const options = {messages:input.messages};
  const shape = schema => input.optional ? schema.optional() : schema;
  if (input.strict) Object.assign(options,{metadataSchema:shape(named),dataSchemas:{test:shape(named)},
    tools:{run:{inputSchema:shape(named),outputSchema:shape(z.boolean())}}});
  if (input.refine) options.experimental_refineToolInput = {run:refines[input.refine]};
  const result = await ai.safeValidateUIMessages(options);
  if (result.success) return {ok:true,data:result.data};
  const {error} = result;
  if (error instanceof TypeError || error instanceof RangeError) throw error;
  const [head,...reason] = error.message.split('\nError message: ');
  return {ok:false,name:error.name,head,reason:error.cause?.name === 'ZodError' ? 'schema' : reason.join('\nError message: '),
    fields:{parameter:error.parameter,value:error.value,context:error.context}};
}

function parseCases() {
  const cases = [];
  const add = (messages,options={}) => cases.push({what:'parse',messages,...options});
  for (const part of [...plainParts,...tools,...tools.map(dynamic)]) {
    for (const change of mutate(part)) add([message(change)]);
  }
  for (const part of [plainParts.at(-1),...tools]) for (const change of mutate(part)) add([message(change)],{strict:true});
  for (const role of ['system','user','assistant']) for (const change of mutate([{...message(text),role}])) {
    add(change); add(change,{strict:true});
  }
  for (const value of values) add(value); // undefined cannot cross JSON
  for (const part of [plainParts.at(-1),...tools]) for (const key of ['data','input','output','approval','metadata']) for (const value of [undefined,null,1]) {
    const change = message({...part});
    if (key === 'metadata') change.metadata = value; else change.parts[0][key] = value;
    add([json(change)],{strict:true,optional:true});
  }
  // Fields that belong to other states: the schema refuses some and drops others.
  const extras = {output:1,errorText:'e',approval:grant,rawInput:'r',inputEncoding:'text',preliminary:true,resultProviderMetadata:meta,more:1};
  for (const state of [...tools,...tools.map(dynamic)]) {
    for (const [key,value] of Object.entries(extras)) if (!(key in state)) for (const given of [value,null]) add([message({...state,[key]:given})]);
    if (state.approval) for (const [key,value] of Object.entries({approved:true,reason:'r',more:1})) for (const given of [value,null])
      add([message({...state,approval:{...state.approval,[key]:given}})]);
  }
  const raws = [undefined,null,input,{name:'x'},{name:1},{}], inputs = [undefined,null,input,{name:'n!'},{},[]];
  for (const state of tools) for (const raw of raws) for (const value of inputs) for (const refine of [undefined,...Object.keys(refines)]) {
    const part = {...state,input:value};
    if (part.approval) part.approval = {...part.approval,inputSchemaInput:raw};
    else if (raw !== undefined) continue;
    add([message(json(part))],{strict:true,refine});
  }
  for (const type of ['tool-gone','tool-','tool-toString','tool-run-2','data-']) for (const state of [...tools,{data:1},{data:1,id:''}]) {
    add([message({...state,type})],{strict:true});
  }
  // The first failure in SDK order: metadata of every message, then the parts.
  const bad = [{type:'data-test',id:'d',data:1},{type:'data-none',data:1},{...tools[1],input:1},{...tools[4],output:1},{...tools[1],type:'tool-gone'}];
  for (const first of bad) for (const second of bad) {
    add([message(text),{...message(first),parts:[text,first,second]}],{strict:true});
    add([message(first),message(second)],{strict:true});
    add([message(first),{...message(second),id:'late',metadata:1}],{strict:true});
  }
  return cases;
}

const chunkBases = [
  {type:'text-start',id:'t',providerMetadata:meta},{type:'text-delta',id:'t',delta:'d',providerMetadata:meta},
  {type:'text-end',id:'t',citations,providerMetadata:meta},
  {type:'reasoning-start',id:'r',providerMetadata:meta},{type:'reasoning-delta',id:'r',delta:'d',providerMetadata:meta},
  {type:'reasoning-end',id:'r',providerMetadata:meta},{type:'error',errorText:'e'},
  ...['tool-input-start','tool-input-available','tool-input-error','tool-output-available','tool-output-error'].map(type=>({type,
    toolCallId:'c',toolName:'run',inputEncoding:'text',input,output:1,errorText:'e',providerExecuted:true,providerMetadata:meta,
    toolMetadata:{k:{l:1}},dynamic:true,title:'t',preliminary:true})),
  {type:'tool-input-delta',toolCallId:'c',inputTextDelta:'d'},
  {type:'tool-approval-request',approvalId:'a',toolCallId:'c',approvalDescriptor:{d:1},inputSchemaInput:input,reason:'r',isAutomatic:true,signature:'s'},
  {type:'tool-approval-response',approvalId:'a',approved:false,reason:'r',providerExecuted:true,providerMetadata:meta},
  {type:'tool-output-denied',toolCallId:'c'},
  {type:'custom',kind:'a.b',providerMetadata:meta},...plainParts.slice(3,5),file,plainParts[6],plainParts[7],
  {type:'data-x',id:'d',data:input,transient:true},{type:'start-step'},{type:'reset-step'},
  {type:'finish-step',runningToolResults:[ack],lateToolCallIds:['c']},
  {type:'start',messageId:'m',messageMetadata:input},{type:'finish',finishReason:'stop',messageMetadata:input},
  {type:'abort',reason:'r'},{type:'message-metadata',messageMetadata:input},
];
async function sdkChunk(input) {
  const result = await ai.uiMessageChunkSchema().validate(input.chunk);
  return result.success ? {ok:true,value:result.value} : {ok:false};
}

// convertToModelMessages takes typed input. A case where the SDK crashes on a
// malformed value has no defined result and is left out; the caller counts them.
async function sdkConvert(input) {
  const options = {ignoreIncompleteToolCalls:input.ignore};
  if (input.format) {
    options.convertDataPart = () => ({type:'text',text:'converted'});
    options.tools = {run:{toModelOutput:()=>({type:'text',value:'formatted'})}};
  }
  try { return await ai.convertToModelMessages(input.messages,options); }
  catch (error) {
    if (error instanceof TypeError && error.code !== 'ERR_INVALID_URL') throw error;
    return {...error,name:error.name,message:error.message};
  }
}
function convertCases() {
  const cases = [], late = {type:'step-start',lateToolCallIds:['c']}, running = {type:'step-start',runningToolResults:[ack]};
  for (const part of [...plainParts,...tools,...tools.map(dynamic),{...tools[4],providerExecuted:true},{...tools[5],providerExecuted:true},
    {...tools[3],providerExecuted:true},{...tools[6],providerExecuted:true}]) {
    for (const change of mutate(part)) {
      const add = (messages,format=false,ignore=false) => cases.push({what:'convert',messages,format,ignore});
      add([{role:'assistant',parts:[running,change,late,text]}]);
      add([{role:'assistant',parts:[text,change]},{role:'user',parts:[text]}],true,true);
      if (!String(change.type).includes('tool')) for (const role of ['user','system']) add([{role,parts:[change,text]}],true);
    }
  }
  // A role that the SDK does not know: the error holds the message.
  for (const role of ['tool','data','developer','','User',null]) for (const parts of [[text],[]]) {
    cases.push({what:'convert',messages:[{role,id:'x',parts}]},{what:'convert',messages:[{role:'user',parts:[text]},{role,parts,metadata:{a:1}}],ignore:true});
  }
  return cases;
}

const call = {type:'tool-call',toolCallId:'c',toolName:'sum',input:{a:1},providerExecuted:false,providerMetadata:meta,toolMetadata:{k:1},
  dynamic:false,title:'t',inputEncoding:'json',invalid:false,error:{e:1},output:{o:1},preliminary:false,id:'c'};
const streamParts = [
  {type:'text-start',id:'t',providerMetadata:meta},{type:'text-delta',id:'t',text:'d',providerMetadata:meta},
  {type:'text-end',id:'t',citations,providerMetadata:meta},{type:'reasoning-start',id:'r',providerMetadata:meta},
  {type:'reasoning-delta',id:'r',text:'d',providerMetadata:meta},{type:'reasoning-end',id:'r',providerMetadata:meta},
  {type:'file',file:{mediaType:'m/n',base64:'QQ=='},providerMetadata:meta},{type:'reasoning-file',file:{mediaType:'m/n',base64:'QQ=='},providerMetadata:meta},
  link,paper,{type:'custom',kind:'a.b',providerMetadata:meta},
  call,{...call,invalid:true},{...call,type:'tool-input-start'},{...call,type:'tool-result'},{...call,type:'tool-error'},
  {...call,type:'tool-error',providerExecuted:true},{type:'tool-input-delta',id:'c',delta:'d'},
  {type:'tool-approval-request',approvalId:'a',toolCall:call,reason:'r',isAutomatic:true,signature:'s'},
  {type:'tool-approval-response',approvalId:'a',approved:true,reason:'r',providerExecuted:true},
  {type:'tool-output-denied',toolCallId:'c'},{type:'error',error:{e:1}},
  {type:'steering-message',id:'s',message:{role:'user',content:[{type:'text',text:'Hi',providerOptions:meta},
    {type:'image',image:'QQ==',mediaType:'image/png',providerOptions:meta},
    {type:'file',data:'https://example.invalid/',mediaType:'a/b',filename:'f'}]}},
  {type:'finish-step',runningToolResults:[ack],lateToolCallIds:['c']},{type:'start'},{type:'finish',finishReason:'stop'},{type:'abort',reason:'r'},
];
const sdkToChunk = ({part,settings}) => {
  const {custom,...options} = settings;
  if (custom) options.onError = () => 'masked';
  try { return json(ai.toUIMessageChunk(part,options) ?? null); }
  catch (error) {
    if (ai.InvalidDataContentError.isInstance(error) || /^Unknown chunk type: /.test(error.message)) return {rejected:true};
    throw error;
  }
};
const chunkSettings = [{sendSources:true},{sendSources:true,custom:true},{sendSources:true,tools:{sum:{type:'dynamic'}}}];
function toChunkCases() {
  // Blood reads a JSON array as the bytes of a Uint8Array, which JSON cannot carry.
  const bytes = part => part.message?.content?.some?.(item=>Array.isArray(item?.image) || Array.isArray(item?.data));
  return streamParts.flatMap(part=>[...mutate(part)].filter(change=>!bytes(change)).flatMap(change=>chunkSettings.map(settings=>({what:'to-chunk',part:change,settings}))));
}

export async function testUIShapes(compareAsync) {
  // The runner's output is limited per call.
  const batches = async (cases,sdk) => {
    for (let at=0;at<cases.length;at+=3000) await compareAsync('ui-gaps',cases.slice(at,at+3000),sdk);
  };
  await batches(parseCases(),sdkParse);
  const chunks = chunkBases.flatMap(chunk=>[...mutate(chunk)]);
  await batches([...chunks,...values].map(chunk=>({what:'chunk',chunk})),sdkChunk);
  const usable = async (cases,sdk,crashes) => {
    const kept = [];
    for (const item of cases) {
      try { await sdk(item); kept.push(item); }
      catch (error) {
        if (!(error instanceof TypeError)) throw error;
      }
    }
    assert.equal(cases.length-kept.length,crashes,'SDK crashes left out');
    return kept;
  };
  await batches(await usable(convertCases(),sdkConvert,1122),sdkConvert);
  await batches(await usable(toChunkCases(),sdkToChunk,126),sdkToChunk);
}
