import * as ai from 'ai';

const methods=['languageModel','embeddingModel','imageModel','transcriptionModel','speechModel','rerankingModel',
  'videoModel','decisionModel','evaluationModel','extractionModel','files','skills'];
const resource=name=>['files','skills'].includes(name);
const model=(provider,modelId,specificationVersion='v4')=>({
  provider,modelId,specificationVersion,doEvaluate(){},doExtract(){}
});

function fallback(specificationVersion,provider='fallback') {
  if(!specificationVersion) return;
  const source={specificationVersion};
  for(const name of methods) {
    if(name==='decisionModel') continue;
    const method=name==='embeddingModel'&&specificationVersion==='v2'?'textEmbeddingModel':name;
    source[method]=function(id=name) {
      const version=resource(name)||['evaluationModel','extractionModel'].includes(name)?'v4':
        ['videoModel','rerankingModel'].includes(name)&&specificationVersion==='v2'?'v3':specificationVersion;
      return model(provider,id,version);
    };
  }
  return source;
}

function source({family,alias,version,legacy,backup}) {
  const name=methods[family];
  const options={fallbackProvider:fallback(backup)};
  if(alias) {
    if(resource(name)) options[name]=model('mapped','store');
    else {
      const key=['decisionModel','evaluationModel'].includes(name)?legacy?'evaluationModels':'decisionModels':name+'s';
      const target=version==='default'?'default-model':model('mapped','actual',version);
      options[key]=Object.fromEntries(['alias','constructor','__proto__','a:b',''].map(key=>[key,target]));
      if(key==='decisionModels') options.evaluationModels={alias:model('legacy','wrong')};
    }
  }
  return ai.customProvider(options);
}

function resolve(input,create) {
  const {family,id,separator,provider}=input;
  const name=methods[family];
  const registry=create(Object.fromEntries([['last',{specificationVersion:'v4'}],['12',fallback('v4')],['9',fallback('v4')],
    ['__proto__',fallback('v4')],['constructor',fallback('v4')],['',fallback('v4')],['work',source(input)]]),{separator});
  const key=resource(name)?provider:provider+separator+id;
  try {
    const target=registry[name](key);
    return [target.provider,target.modelId];
  } catch (error) {
    return {...JSON.parse(JSON.stringify(error)),name:error.name,message:error.message};
  }
}

export function testProviders(compare) {
  const cases=[];
  for(const [family,name] of methods.entries()) {
    const base={family,provider:'work',separator:':',version:'v4',alias:true,id:'alias'};
    for(const backup of [undefined,'v2','v3','v4']) {
      for(const alias of [true,false]) for(const id of resource(name)?['']:['alias','unknown','constructor','__proto__','a:b','']) {
        cases.push({...base,backup,alias,id});
      }
    }
    if(!resource(name)) for(const version of ['v1','v2','v3','v4','v5','default']) {
      for(const backup of [undefined,'v4']) cases.push({...base,version,backup});
    }
    if(['decisionModel','evaluationModel'].includes(name)) cases.push({...base,legacy:true});
    for(const provider of ['missing','__proto__','constructor','9','']) for(const separator of ['🌍','::','']) {
      cases.push({...base,provider,separator});
    }
  }
  const previous=globalThis.AI_SDK_LOG_WARNINGS;
  const original=globalThis.AI_SDK_DEFAULT_PROVIDER;
  try {
    globalThis.AI_SDK_LOG_WARNINGS=false;
    for(const create of [ai.createProviderRegistry,ai.experimental_createProviderRegistry]) {
      compare('provider-resolve',cases,input=>resolve(input,create));
      const aliases=[];
      for(const [family,name] of methods.entries()) {
        if(resource(name)) continue;
        for(const backup of [undefined,'v4']) for(const id of ['alias','unknown']) {
          aliases.push({family,provider:'work',separator:'::',version:'default',alias:true,id,backup});
        }
      }
      for(const limited of [false,true]) {
        const defaults=fallback('v4','configured');
        if(limited) for(const key of methods.slice(3)) delete defaults[key];
        globalThis.AI_SDK_DEFAULT_PROVIDER=defaults;
        compare('provider-resolve',aliases.map(input=>({...input,configured:true,limited})),input=>resolve(input,create));
      }
      if(original===undefined) delete globalThis.AI_SDK_DEFAULT_PROVIDER;
      else globalThis.AI_SDK_DEFAULT_PROVIDER=original;
    }
  } finally {
    if(original===undefined) delete globalThis.AI_SDK_DEFAULT_PROVIDER;
    else globalThis.AI_SDK_DEFAULT_PROVIDER=original;
    if(previous===undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS=previous;
  }
}
