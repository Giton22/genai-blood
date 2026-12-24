import * as ai from 'ai';

export function testRegistry(compare) {
  const methods = ['languageModel','embeddingModel','imageModel','transcriptionModel','speechModel',
    'rerankingModel','videoModel','decisionModel','extractionModel','files','skills'];
  const model = (provider,modelId)=>({provider,modelId,specificationVersion:'v4',doDecide(){},doExtract(){}});
  const alpha = {specificationVersion:'v4',...Object.fromEntries(methods.map(name=>
    [name,(id=name)=>model('primary',id)]))};
  alpha.languageModel = id=>id==='fast'?model('alias','actual'):model('primary',id);
  const beta = {specificationVersion:'v4'};
  const cases = [':','::','/','🌍'].flatMap(sep=>methods.flatMap((_,i)=>
    ['alpha','alpha'+sep+'fast','alpha'+sep+'one'+sep+'two','alpha'+sep,'missing'+sep+'x',
      'beta','beta'+sep+'fast',sep+'name',''].map(id=>[sep,i,id])));
  for(const create of [ai.createProviderRegistry,ai.experimental_createProviderRegistry]){
    compare('registry',cases,([separator,i,id])=>{
      const registry = create({alpha,beta},{separator});
      try {
        const {provider,modelId} = registry[methods[i]](id);
        return [provider,modelId];
      } catch (error) {
        return {name:error.name,message:error.message,...JSON.parse(JSON.stringify(error))};
      }
    });
  }
}
