import {fixtureModel,ids} from './provider-http.mjs';
import {createGateway} from '@ai-sdk/gateway';
import {z} from 'zod';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';

// Use public model calls with invalid inputs to observe the root schemas
// through Zod's error hook. Run in a separate process to avoid touching
// the SDK comparison oracle. Network access is replaced by local fixtures.
async function captureSchema(provider,id,stream){
  const payload=stream?'data: null\n\n':'null';
  const headers={'content-type':stream?'text/event-stream':'application/json'};
  const model=fixtureModel(provider,id,async()=>new Response(payload,{headers}));
  let sample;
  z.config({customError:issue=>{if(issue.input===null)sample=issue.inst}});
  const options={prompt:[{role:'user',content:[{type:'text',text:'Hi'}]}]};
  try{
    if(stream){
      const result=await model.doStream(options);
      await result.stream.pipeTo(new WritableStream());
    }else{
      await model.doGenerate(options);
      assert.fail('Unexpected success with null '+provider+' response');
    }
  }catch(error){
    if(stream){
      if(provider!=='anthropic'||error.message!=='Expected a normalized Anthropic stream error')throw error;
    }else if(error.cause?.name!=='AI_TypeValidationError')throw error;
  }
  assert.ok(sample?._zod,provider);
  return sample;
}

// The replies of the Gateway's models. A video reply is an event stream.
const state=[{type:'text',text:'Hi'}],files={providerOptions:{},n:1};
const gatewayCalls={
  embedding:g=>g.embeddingModel('m').doEmbed({values:['a']}),
  image:g=>g.imageModel('m').doGenerate({prompt:'a',...files}),
  reranking:g=>g.rerankingModel('m').doRerank({query:'a',documents:{type:'text',values:['a']}}),
  speech:g=>g.speechModel('m').doGenerate({text:'a',providerOptions:{}}),
  transcription:g=>g.transcriptionModel('m').doGenerate({audio:'AA==',mediaType:'audio/wav',providerOptions:{}}),
  decision:g=>g.decisionModel('m').doDecide({state,questions:{a:{type:'boolean',question:'a'}},providerOptions:{}}),
  extraction:g=>g.extractionModel('m').doExtract({state,fields:{a:{type:'string',description:'a'}},providerOptions:{}}),
  video:g=>g.videoModel('m').doGenerate({prompt:'a',...files}),
  video_start:g=>g.videoModel('m').doStart({prompt:'a',...files}),
  video_status:g=>g.videoModel('m').doStatus({operation:'a'}),
  batch_start:g=>g.experimental_batch().doStartBatch({requests:[{id:'a',type:'text',modelId:'m',options:{prompt:[]}}]}),
  batch_status:g=>g.experimental_batch().doGetBatchStatus({batchId:'a'}),
};
async function captureGateway(name){
  let sample;
  const stream=name==='video';
  const gateway=createGateway({apiKey:'synthetic',fetch:async()=>new Response(stream?'data: null\n\n':'null',{headers:{'content-type':stream?'text/event-stream':'application/json'}})});
  z.config({customError:issue=>{if(issue.input===null)sample??=issue.inst}});
  await assert.rejects(gatewayCalls[name](gateway),error=>error.name==='GatewayResponseError');
  assert.ok(sample?._zod,name);
  return sample;
}

function table(provider,root){
  const nodes=[],indices=new Map();
  function add(row){
    const key=JSON.stringify(row);
    if(!indices.has(key))indices.set(key,nodes.push(row)-1);
    return indices.get(key);
  }
  function compile(schema){
    const d=schema._zod.def;
    if(d.checks?.length){
      assert.equal(provider,'responses');
      assert.equal(d.type,'object');
      // Unknown events and new output item kinds remain forward compatible.
      const options=root.def.options;
      const kinds=options.flatMap(x=>[...x._zod.propValues?.type??[]]);
      const items=options.filter(x=>x.def.shape?.item?.def.discriminator==='type')
        .flatMap(x=>x.def.shape.item.def.options.flatMap(y=>[...y._zod.propValues.type]));
      return add(['fallback',[...new Set(kinds)],[...new Set(items)]]);
    }
    switch(d.type){
      case 'boolean':case 'number':case 'string':case 'null':return add([d.type]);
      case 'any':case 'unknown':return add(['any']);
      case 'custom':
        // A JSON reply never holds bytes.
        if(/data instanceof cls/.test(String(d.fn)))return add(['instance']);
        assert.match(String(d.fn),/=> true$/);
        return add(['any']);
      case 'lazy':
        // Recursive JSON values are already parsed when validation runs.
        assert.deepEqual(d.getter().def.options.map(x=>x.type).sort(),['array','boolean','null','number','record','string']);
        return add(['any']);
      case 'pipe':{
        if(provider==='compatible'){
          assert.equal(d.out.def.transform(false),undefined);
          assert.equal(d.out.def.transform('text'),'text');
          return add(['stringOnly',compile(d.in)]);
        }
        return compile(d.in);
      }
      case 'default':return add(['default',compile(d.innerType),d.defaultValue]);
      case 'optional':return add(['optional',compile(d.innerType)]);
      case 'nullable':return add(['nullable',compile(d.innerType)]);
      case 'literal':return add(['values',d.values]);
      case 'enum':return add(['values',Object.values(d.entries)]);
      case 'object':{
        const kind=d.catchall?.type==='never'?'strict':d.catchall?.type==='unknown'?'loose':'object';
        return add([kind,Object.fromEntries(Object.entries(d.shape).map(([k,v])=>[k,compile(v)]))]);
      }
      case 'record':
        assert.equal(d.keyType.type,'string');
        return add(['record',compile(d.valueType)]);
      case 'array':return add(['array',compile(d.element)]);
      case 'intersection':return add(['both',[compile(d.left),compile(d.right)]]);
      case 'union':{
        if(!d.discriminator)return add(['union',d.options.map(compile)]);
        const byType={};
        for(const x of d.options){
          const index=compile(x);
          for(const key of x._zod.propValues[d.discriminator])byType[key]=index;
        }
        return add(d.discriminator==='type'?['tag',byType]:['tag',byType,d.discriminator]);
      }
      default:throw Error('Unsupported input schema '+d.type);
    }
  }
  assert.equal(compile(root),nodes.length-1);
  return nodes;
}

const folders={stream:'stream',response:'providers',gateway:'providers/gateway'};
for(const [kind,folder] of Object.entries(folders)){
  const path=new URL('../'+folder+'/'+kind+'_schema_data.blood',import.meta.url);
  let output='namespace genai\n\n// Generated by parity/stream-schema.mjs from the pinned SDK '+kind+' schemas.\n';
  for(const [provider,id] of kind==='gateway'?Object.keys(gatewayCalls).map(name=>['gateway_'+name]):Object.entries(ids)){
    const schema=kind==='gateway'?await captureGateway(provider.slice(8)):await captureSchema(provider,id,kind==='stream');
    const nodes=table(provider,schema);
    output+='priv fn '+(kind==='gateway'?provider:provider+'_'+kind)+'_schema() -> str {\n    r#"[\n';
    output+=nodes.map(node=>'        '+JSON.stringify(node)).join(',\n');
    output+='\n    ]"#\n}\n\n';
  }
  output=output.trimEnd()+'\n';
  if(process.argv.includes('--write'))writeFileSync(path,output);
  else assert.equal(readFileSync(path,'utf8').replaceAll('\r\n','\n'),output,'Regenerate with node parity/stream-schema.mjs --write');
}
