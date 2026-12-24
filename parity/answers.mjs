import * as ai from 'ai';
import * as mocks from 'ai/test';
export async function testAnswers(compareAsync) {
  const cases=[];
  for(const mode of ['decide','evaluate','extract']) {
    const extract=mode==='extract';
    const type=extract?'text':'boolean';
    const one={type,instructions:'Question?'};
    const valid=extract?{type,value:'Ada'}:{type,probability:0.75};
    const refusal={type:'refusal'};
    for(const entries of [[valid],[valid,valid],[refusal],[valid,refusal],[refusal,refusal],[refusal,valid,refusal],
      [extract?{type,value:''}:{type,probability:0}], [extract?{type,value:0}:{type,probability:2}]]) {
      const fields=Object.fromEntries(entries.map((_,i)=>['id'+i,one]));
      const answers=Object.fromEntries(entries.map((answer,i)=>['id'+i,answer]).reverse());
      for (const supported of [[type],[]]) cases.push({mode,fields,answers,supported});
    }
  }
  await compareAsync('answers',cases,async ({mode,fields,answers,supported})=>{
    const handler=async()=>({answers,warnings:[]});
    const model = mode==='extract'?
      new mocks.Experimental_ExtractionMockModelV4({supportedFieldTypes:supported,doExtract:handler}):
      new mocks.Experimental_DecisionMockModelV4({supportedQuestionTypes:supported,doDecide:handler});
    try {
      return (await ai['experimental_'+mode]({model,state:'Ada',[mode==='extract'?'fields':'questions']:fields})).answers;
    } catch (error) {
      if(ai.InvalidResponseDataError.isInstance(error)) return null;
      return {...error,message:error.message};
    }
  });
}
