import assert from 'node:assert/strict';

// Compare the full header set. Only the language runtime token changes.
export function normalize(trace) {
  const ids = new Map();
  for (const [type,entry] of trace.slice(1)) {
    if(type.startsWith('on')) for (const field of ['callId','embedCallId']) if (entry[field]) {
      const id=entry[field];
      assert.match(id,/^call-[A-Za-z0-9]{24}$/);
      if(!ids.has(id)) ids.set(id,ids.size);
      entry[field]=ids.get(id);
    }
    if(type!=='post') continue;
    if(Array.isArray(entry.headers)) entry.headers=Object.fromEntries(entry.headers.map(line=>{
      const i=line.indexOf(': ');
      return [line.slice(0,i),line.slice(i+2)];
    }));
    assert.match(entry.headers['user-agent'],/ (node\.js\/\d+|genai-blood\/0\.1\.0)$/);
    entry.headers['user-agent']=entry.headers['user-agent'].split(' ').slice(0,-1).join(' ');
  }
  return trace;
}
