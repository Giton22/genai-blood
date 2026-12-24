import {setImmediate as settle} from 'node:timers/promises';

// Drive the pinned adapter's own timeout race. Let its stream transforms
// and observer drain before moving the clock or injecting more SSE bytes.
export async function withFrameClock(run){
  let now=0;
  const timers=new Map();
  const {setTimeout,clearTimeout}=globalThis;
  globalThis.setTimeout=(fn,ms,...args)=>{
    if(ms!==50)return setTimeout(fn,ms,...args);
    const handle={};
    timers.set(handle,{at:now+ms,fire:()=>fn(...args)});
    return handle;
  };
  globalThis.clearTimeout=handle=>{
    if(!timers.delete(handle))clearTimeout(handle);
  };
  try{
    return await run((frames,trace)=>new ReadableStream({
      async start(controller){
        const encoder=new TextEncoder();
        for(const {at,data,checkpoint} of frames){
          await settle();
          now=at;
          for(const [handle,timer] of timers){
            if(timer.at>now)continue;
            timers.delete(handle);
            timer.fire();
          }
          await settle();
          if(checkpoint)trace.push(['part',{type:'checkpoint',at}]);
          if(data)controller.enqueue(encoder.encode(data));
        }
        controller.close();
      }
    }));
  }finally{
    Object.assign(globalThis,{setTimeout,clearTimeout});
  }
}
