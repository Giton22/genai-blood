import * as mocks from 'ai/test';
import {EXPERIMENTAL_EMBEDDING_MODEL_MAX_INPUT_BYTES_PER_CALL as bytes} from '@ai-sdk/provider-utils';

async function metadata(model) {
  const keys=['provider','modelId','specificationVersion','maxEmbeddingsPerCall','supportsParallelCalls',
    'maxImagesPerCall','maxVideosPerCall','supportsMaskInputs','supportsFileInputs',
    'supportedFieldTypes','supportedQuestionTypes','supportedUrls'];
  const meta={maxInputBytesPerCall:await model[bytes]};
  for(const key of keys) meta[key]=await model[key];
  return meta;
}

export async function testMocks(compareAsync,base) {
  const cases=[];
  for(const [name,family,version,method] of base) {
    const methods=[method];
    if(method==='doDecide') methods.push('doEvaluate');
    if(family==='Video'&&version==='v4'&&method==='doGenerate') methods.push('handleWebhookOption');
    for(const key of methods) {
      const modes=['missing','echo','fail'];
      if(['Language','Embedding'].includes(family)) modes.push('fixed','sequence');
      if(['Language','Embedding','Speech','Image','Transcription','Reranking'].includes(family)) modes.push('provider');
      for(const mode of modes) cases.push([name,family,version,key,mode]);
    }
  }
  await compareAsync('mocks',cases,async ([name,family,version,method,mode])=>{
    const calls=[];
    const handler=value=>{
      calls.push(value);
      if(mode==='fail') throw new Error('test');
      return value;
    };
    const custom={provider:'custom',modelId:'custom-id',maxInputBytesPerCall:113,
      maxImagesPerCall:7,maxVideosPerCall:7,maxEmbeddingsPerCall:mode==='sequence'?null:7,
      supportsParallelCalls:true,supportsMaskInputs:false,supportsFileInputs:true,
      supportedFieldTypes:['number'],supportedQuestionTypes:['score'],supportedUrls:()=>({'image/*':['https']}),
      [method]:mode==='sequence'?[false,'second']:mode==='fixed'?true:handler};
    const model=new mocks[name](mode==='missing'||mode==='provider'?{}:custom);
    if(mode==='provider') {
      const Provider=version==='v3'?mocks.MockProviderV3:mocks.MockProviderV4;
      const key=family[0].toLowerCase()+family.slice(1)+'Model';
      const provider=new Provider({[key+'s']:{[model.modelId]:model}});
      const entry=await metadata(provider[key](model.modelId));
      try {provider[key]('missing')} catch(error) {return {entry,error:{...error,message:error.message}}}
      throw new Error('expected missing model');
    }
    const available=typeof model[method]==='function';
    const results=[];
    if(available) for(const key of ['one','two','three']) {
      try { results.push(await model[method](key)); }
      catch (error) { results.push(mode==='missing'?String(error):'error'); }
    }
    return {available,meta:await metadata(model),results,calls:model[method+'Calls']??calls};
  });
  await compareAsync('iterable',[[],[null],[false,0,1,'',null],[{x:1},[2],'🌍']],async input=>{
    const source=mocks.convertArrayToAsyncIterable(input);
    const first=source[Symbol.asyncIterator](),second=source[Symbol.asyncIterator]();
    const item=await first.next();
    await first.return();
    return [item.value,await Array.fromAsync(second),await Array.fromAsync(first),await Array.fromAsync(source)];
  });
}
