import * as ai from 'ai';
import * as ui from 'ai/ui';

// Truncate at scalar boundaries so JS and Blood both receive valid UTF-8.
// Include a malformed next character after every prefix, and preserve -0.
export async function testPrefixes(compare) {
  let prefixes=new Set(['{"__proto__":42}','{"a":{"constructor":{"prototype":2}}}','{"constructor":1}','{"a":1,"a":2}','[1,','"\\u00fg','[1x]','[true!','1e+4 ','[0]extra','{"x":3e+8,','{"z":true,}', '{"a":,"b":','[null -', '[1,,', '1e-', '1e+3x']);
  const originals=['{"a":"emoji 🌍","b":{"k":[123456789,1.052e+10,1E-4,null,true,false,"🦆"]}}','[{"escaped\\"quote":"\\n\\t\\\\\\u0041\\u2603\\/\\b\\r\\f"},2,3]','["one", "two", -45.098, 0.02, {"x":null}]','[{"name":"a","value":"hello"},"\\u1234"]','{"foo":[false,42,true],"":"start","☃":-2.5e+4}'];
  for(const original of originals) {
  const chars=Array.from(original)
  for(let i=0;i<=chars.length;i++) {
  const s=chars.slice(0,i).join('');
  prefixes.add(s)
  for(const extra of ['_',',','x','}','[',']','"','.',':','+','0',' ', '\\','é']) prefixes.add(s+extra)
  }}
  for(const text of [
    '0','-0','0.0','1e400','-1e400','1e-400','9007199254740993','123456789012345678901234567890',
    '{"a":1,"a":2}','{"__proto__":42}','{"\\u005f_proto__":1}','{"constr\\u0075ctor":1}',
    '{"constructor":{"prototype":1}}','{"constructor":null}','{"a":{"__proto__":{}}}',
    '["\\uD83D\\uDE00","\\u0041\\u2603"]','\ufeff{}','[1,2] trailing','{"a":"\\u0041","b":"unterminated',
    '['.repeat(300)+'1','['.repeat(800)+'1',
  ]) prefixes.add(text)
  prefixes=[...prefixes]
  for(const sdk of [ai,ui]) {
    const expected=new Map();
    for(const text of prefixes) {
      const {state,value}=await sdk.parsePartialJson(text);
      expected.set(text,value===undefined?{state}:{state,value});
    }
    compare('partial',prefixes,text=>expected.get(text));
  }
}
