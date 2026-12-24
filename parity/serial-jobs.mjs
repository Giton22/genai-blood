import assert from 'node:assert/strict';
import {SerialJobExecutor} from 'ai';

async function run(waves) {
  const queue=new SerialJobExecutor(),trace=[];
  let active=0;
  for(const jobs of waves){
    const gates=jobs.map(()=>Promise.withResolvers());
    const entered=jobs.map(()=>Promise.withResolvers());
    const results=[];
    function submit(job,index) {
      results.push(queue.run(async()=>{
        assert.equal(active++,0);
        trace.push(['start',job.id]);
        for(const child of job.before??[]) submit(child);
        if(job.hold){entered[index].resolve();await gates[index].promise}
        for(const child of job.children??[]) submit(child);
        await Promise.resolve();
        trace.push(['finish',job.id]);
        active--;
        if('error' in job) throw job.error;
      }).then(()=>['fulfilled'],reason=>['rejected',reason]));
      if(job.eager) trace.push(['submitted',job.id]);
    }
    jobs.forEach(submit);
    if(jobs.length)await entered[0].promise;
    let count=0;
    const idle=[queue.waitForIdle(),queue.waitForIdle()].map(p=>p.then(()=>count++));
    await Promise.resolve();
    trace.push(['pending',count===0]);
    for(let i=0;i<jobs.length&&jobs[i].hold;i++){
      if(i){
        await entered[i].promise;
        trace.push(['settled',await results[i-1],count===0]);
      }
      gates[i].resolve();
    }
    await Promise.all(idle);
    assert.equal(active,0);
    trace.push(['idle',count,await Promise.all(results)]);
  }
  return trace;
}

export async function testSerialJobs(compare){
  const cases=[[[]],[[],[],[]]];
  for(const size of [1,2,5,16]) for(const failure of [undefined,null,'denied',{code:42}])
    for(const depth of [0,1,3]) for(const repeats of [1,3]){
      const job=(id,level,i)=>({id,
        ...(i%2===0&&failure!==undefined?{error:failure}:{}),
        ...(level?{children:[job(id+'.0',level-1,i+1),job(id+'.1',0,i)]}:{})});
      const wave=r=>Array.from({length:size},(_,i)=>({...job(r+'-'+i,depth,i),hold:i===0}));
      cases.push(Array.from({length:repeats},(_,r)=>wave(r)));
    }
  for(const size of [2,3,7,32]) for(const failure of [false,true]) for(const repeats of [1,3]){
    cases.push(Array.from({length:repeats},(_,r)=>Array.from({length:size},(_,i)=>({
      id:r+'-'+i,hold:true,...(failure&&i%2===0?{error:{index:i}}:{}),
    }))));
  }
  for(const size of [1,3,7]) for(const failure of [false,true]) for(const repeats of [1,3]){
    cases.push(Array.from({length:repeats},(_,r)=>[
      {id:r+'-first',hold:true,eager:true,...(failure?{error:'first'}:{}),
        before:[{id:r+'-inner',eager:true,error:'inner'}],children:[{id:r+'-after'}]},
      ...Array.from({length:size},(_,i)=>({id:r+'-'+i,eager:true})),
    ]));
  }
  await compare('jobs-live',cases,run);
}
