import * as ai from 'ai';
import { EXPERIMENTAL_EMBEDDING_MODEL_MAX_INPUT_BYTES_PER_CALL as bytes } from '@ai-sdk/provider-utils';

const fields = {
  languageModel: ['supportedUrls'],
  embeddingModel: ['maxEmbeddingsPerCall','supportsParallelCalls','maxInputBytesPerCall'],
  imageModel: ['maxImagesPerCall','supportsFileInputs','supportsMaskInputs'],
};
const methods = [...Object.keys(fields),'transcriptionModel','speechModel','rerankingModel',
  'videoModel','decisionModel','evaluationModel','extractionModel','files','skills'];
const wrappers = {languageModel:ai.wrapLanguageModel, embeddingModel:ai.wrapEmbeddingModel, imageModel:ai.wrapImageModel};
const base = {
  languageModel:{supportedUrls:{'image/*':[]}},
  imageModel:{maxImagesPerCall:4,supportsFileInputs:true,supportsMaskInputs:false},
  embeddingModel:{maxEmbeddingsPerCall:8,supportsParallelCalls:true,maxInputBytesPerCall:123},
};
const overrides = {
  supportedUrls:{'video/*':[]},maxImagesPerCall:1,supportsFileInputs:false,supportsMaskInputs:true,
  maxEmbeddingsPerCall:2,supportsParallelCalls:false,maxInputBytesPerCall:42,
};
function metadata(model, method) {
  const values = {};
  for (const key of fields[method] ?? []) values[key] = model[key === 'maxInputBytesPerCall' ? bytes : key];
  return values;
}

async function run({mode,method,version,op,initial,changes,explicit}) {
  const invoke = op==='stream'?'doStream':op==='embed'?'doEmbed':'doGenerate';
  const modelVersion=['decisionModel','evaluationModel','extractionModel','videoModel'].includes(method)?'v4':version;
  const model = {specificationVersion:modelVersion,provider:'raw',modelId:'original',...initial,
    [bytes]:initial.maxInputBytesPerCall,[invoke]:async params=>params,doDecide(){},doExtract(){}};
  const provider = {specificationVersion:version,...Object.fromEntries(methods.map(key=>[key,()=>model]))};
  if(version==='v2') {
    provider.textEmbeddingModel=provider.embeddingModel;
    delete provider.embeddingModel;
  }
  const middleware = changes.map(change=>({
    specificationVersion:'v4',
    overrideProvider:({model})=>model.provider+'+',
    overrideModelId:({model})=>model.modelId+'!',
    ...Object.fromEntries(Object.entries(change).map(([key,value])=>
      ['override'+key[0].toUpperCase()+key.slice(1),()=>value??undefined])),
    transformParams:({model,params})=>({provider:model.provider,model:model.modelId,
      capabilities:metadata(model,method),params}),
  }));
  const options = {languageModelMiddleware:middleware,imageModelMiddleware:middleware};
  let wrapped;
  if(mode==='direct') {
    wrapped=wrappers[method]({model,middleware,...(explicit?{providerId:'fixed',modelId:'fixed-id'}:{})});
  } else if(mode==='provider') {
    wrapped=ai.wrapProvider({provider,...options})[method]?.('alias');
  } else {
    const registry=ai[mode]({work:provider},options);
    const id=method==='files'||method==='skills'?'work':'work:alias';
    try { wrapped=registry[method](id); }
    catch(error) {
      if((method==='files'||method==='skills') && version!=='v4' && /does not support/.test(error.message)) return null;
      if(method==='rerankingModel' && version==='v2' && ai.NoSuchModelError.isInstance(error)) return null;
      throw error;
    }
  }
  if(!wrapped) return null;
  return [wrapped.provider,wrapped.modelId,metadata(wrapped,method),version==='v4' && fields[method]?await wrapped[invoke]({}):null];
}

export async function testRegistryMiddleware(compare) {
  const cases=[];
  const clear=Object.fromEntries(Object.keys(overrides).map(key=>[key,null]));
  for(const mode of ['createProviderRegistry','experimental_createProviderRegistry','provider','direct']) {
    for(const version of mode==='direct'?['v4']:['v2','v3','v4']) {
      for(const method of mode==='direct'?Object.keys(fields):methods) {
        const operations=method==='languageModel'?['text','stream']:method==='embeddingModel'?['embed']:['image'];
        for(const op of operations) {
          for(const initial of base[method]?[base[method],{}]:[{}]) {
            for(const changes of base[method]?[[],[{}],[overrides],[clear],[clear,overrides],[overrides,clear]]:[[overrides]]) {
              for(const explicit of mode==='direct'?[false,true]:[false]) {
                cases.push({mode,version,method,op,initial,changes,explicit});
              }
            }
          }
        }
      }
    }
  }
  const warnings = globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    await compare('registry-wrap',cases,run);
  } finally {
    if (warnings === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = warnings;
  }
}
