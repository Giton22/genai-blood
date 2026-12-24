import assert from 'node:assert/strict';
import { filterActiveTools, experimental_filterActiveTools } from 'ai';

export function testActiveCatalog(compare) {
  const wait = {type:'provider',id:'example.wait',args:{limit:1}};
  const tools = {lookup:{type:'function'},wait,other:{type:'dynamic'},second:{...wait,id:'example.other'}};
  const cases = [];
  for (const active of [null,[],['lookup'],['wait'],['other','lookup','lookup'],['unknown'],['second','wait']]) {
    cases.push({tools:null,active,actions:[]},{tools:{},active,actions:[]});
    for (let mask=0;mask<16;mask++) {
      const retained = Object.keys(tools).filter((_,i)=>mask & (1<<i)).map(name=>['retain',name]);
      for (const changes of [[],[['release','wait']],[['define','wait',{...wait}]],
        [['define','wait',tools.other]],[['remove','wait']],[['remove','wait'],['define','wait',{...wait}]],
        [['define','lookup',wait]],[['define','lookup',wait],['retain','lookup']],
        [['define','new',wait],['retain','new']]]) {
        cases.push({tools,active,actions:[...retained,...changes]});
      }
    }
  }
  compare('active-catalog',cases,({tools,active,actions})=>{
    const current=structuredClone(tools);
    const historyTools={};
    for (const [action,name,tool] of actions) {
      if(action==='retain') historyTools[name]=current[name];
      if(action==='release') delete historyTools[name];
      if(action==='remove') delete current[name];
      if(action==='define') current[name]=structuredClone(tool);
    }
    const input={tools:current??undefined,activeTools:active??undefined,historyTools};
    const selected=filterActiveTools(input);
    assert.deepEqual(selected,experimental_filterActiveTools(input));
    return selected??null;
  });
}
