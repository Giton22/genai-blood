// Writes idna_data.blood from the URL class and normalization of Node: node parity/generate-idna.mjs --write
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const text=(...cps)=>String.fromCodePoint(...cps),hex=(n,size)=>n.toString(16).padStart(size,'0');
// Punycode decoding of RFC 3492.
export function decode(label){
  if(!label.startsWith('xn--'))return label;
  const source=label.slice(4),cut=source.lastIndexOf('-'),out=cut>0?[...source.slice(0,cut)].map(c=>c.codePointAt(0)):[];
  let n=128,i=0,bias=72,first=true;
  for(let at=cut>0?cut+1:0;at<source.length;){
    const old=i;
    for(let w=1,k=36;;k+=36){
      const c=source.charCodeAt(at++),digit=c<58?c-22:c-97,t=k<=bias?1:k>=bias+26?26:k-bias;
      i+=digit*w;if(digit<t)break;w*=36-t;
    }
    let delta=first?Math.floor((i-old)/700):(i-old)>>1;first=false;delta+=Math.floor(delta/(out.length+1));
    let k=0;while(delta>455){delta=Math.floor(delta/35);k+=36;}
    bias=k+Math.floor(36*delta/(delta+38));
    n+=Math.floor(i/(out.length+1));i%=out.length+1;out.splice(i++,0,n);
  }
  return text(...out);
}
const host=raw=>{try{return new URL('http://'+raw+'/').hostname}catch{return null}};
const ok=label=>host(label+'.y')!==null;
const alef='\u05d0',digit='\u0660',beh='\u0628',mongolian='\u1820',ZWNJ='\u200c';
const all=[];
for(let cp=0x80;cp<0x110000;cp++)if(cp<0xd800||cp>0xdfff)all.push(cp);

// What a character becomes: null when no host can contain it.
function mapped(cp){
  if(cp===0x200c||cp===0x200d)return text(cp);
  for(const [a,b] of [['q','q'],[alef,alef]]){
    const found=host(a+text(cp)+b+'.y');
    if(found===null)continue;
    const whole=found.slice(0,-2).split('.').map(decode).join('.');
    assert.ok(whole.startsWith(a)&&whole.endsWith(b),hex(cp,4)+' '+whole);
    return whole.slice(a.length,-b.length);
  }
  return null;
}
const maps=new Map(all.map(cp=>[cp,mapped(cp)]));
// Ranges of six hex digits for the first character, one letter, and six hex digits: V valid, I ignored,
// X refused, D a run that maps to the following characters from the given one, S a text at offset and length.
let blob='';const offsets=new Map(),bytes=s=>Buffer.byteLength(s);
const stored=s=>{if(!offsets.has(s)){offsets.set(s,bytes(blob));blob+=s;}return hex(offsets.get(s),4)+hex(bytes(s),2);};
const rows=[];let last=null;
for(const [cp,to] of maps){
  let kind,value='000000',step=null;
  if(to===null)kind='X';else if(to==='')kind='I';else if(to===text(cp))kind='V';
  else if([...to].length===1){kind='D';step=to.codePointAt(0)-cp;value=hex(to.codePointAt(0),6);}
  else{kind='S';value=stored(to);}
  if(!last||kind!==last.kind||kind==='S'||step!==last.step)rows.push(hex(cp,6)+kind+value);
  last={kind,step};
}
// Canonical decompositions and compositions, without Hangul.
const decompositions=[],pairs=[];
for(const cp of all){
  if(cp>=0xac00&&cp<=0xd7a3)continue;
  const ch=text(cp),full=ch.normalize('NFD');
  if(full===ch)continue;
  decompositions.push(hex(cp,6)+stored(full));
  if(ch.normalize('NFC')!==ch)continue;
  const parts=[...full],end=parts.pop(),start=parts.join('').normalize('NFC');
  assert.equal([...start].length,1);
  pairs.push(hex(start.codePointAt(0),6)+hex(end.codePointAt(0),6)+hex(cp,6));
}
// The order of combining classes, found by how normalization sorts marks. The reference has one mark for each class.
const reference=[0x334,0x16ff0,0x93c,0x3099,0x94d,0x5b0,0x5b1,0x5b2,0x5b3,0x5b4,0x5b5,0x5b6,0x5b7,0x5b8,0x5b9,0x5bb,0x5bc,0x5bd,0x5bf,
  0x5c1,0x5c2,0xfb1e,0x64b,0x64c,0x64d,0x618,0x619,0x61a,0x651,0x652,0x670,0x711,0xc55,0xc56,0xe38,0xe48,0xeb8,0xec8,0xf71,0xf72,0xf74,
  0x321,0x1dce,0x31b,0x1dfa,0x316,0x59a,0x302e,0x1d16d,0x5ae,0x300,0x315,0x35c,0x35d,0x345];
const swaps=(a,b)=>(text(a,b)).normalize('NFD')!==text(a,b);
const base=cp=>cp>=0xac00&&cp<=0xd7a3||text(cp).normalize('NFD')!==text(cp);
for(let i=1;i<reference.length;i++)assert.ok(swaps(reference[i],reference[i-1]),hex(reference[i],4));
const order=cp=>{
  if(base(cp)||!/\p{M}/u.test(text(cp)))return 0;
  if(!swaps(0x345,cp)&&cp!==0x345)return 0;
  let n=1;while(n<=reference.length&&swaps(cp,reference[n-1]))n++;
  assert.ok(!swaps(reference[n-1],cp),hex(cp,4));
  return n;
};
export const VIRAMA=reference.indexOf(0x94d)+1;
// Direction: L and R letters, A Arabic numbers, E European numbers, M marks, N neutral.
function direction(cp){
  const ch=text(cp);
  if(/\p{Mn}|\p{Me}/u.test(ch)&&ok(alef+ch)&&ok('q'+ch))return 'M';
  if(!ok(alef+ch+alef))return 'L';
  if(ok('q'+ch+'q'))return !ok(alef+ch+digit)?'E':'N';
  return ok(alef+'1'+ch)?'R':'A';
}
// Joining: B on both sides, P before a joiner, F after a joiner, T transparent.
function joining(cp){
  const ch=text(cp);let before=false,after=false,through=false;
  for(const d of [beh,mongolian]){before||=ok(ch+ZWNJ+d);after||=ok(d+ZWNJ+ch);through||=ok(d+ch+ZWNJ+d);}
  if(before&&after)return 'B';if(before)return 'P';if(after)return 'F';return through?'T':'-';
}
// Six hex digits, then direction, combining order (two hex digits), joining and M for a mark.
const traits=[];let previous='';
for(const cp of all){
  if(maps.get(cp)!==text(cp)||cp===0x200c||cp===0x200d)continue;
  const rank=order(cp),row=direction(cp)+hex(rank,2)+(rank===VIRAMA?'-':joining(cp))+(/\p{M}/u.test(text(cp))&&!ok(text(cp))?'M':'-');
  if(row!==previous)traits.push(hex(cp,6)+row);
  previous=row;
}
const quoted=s=>{let out='';for(const ch of s){const c=ch.codePointAt(0);out+=c===34||c===92||c===36?'\\'+ch:/[\p{L}\p{N}]/u.test(ch)||c<127?ch:`\\u{${c.toString(16)}}`;}return '"'+out+'"';};
const result=`namespace genai

// Host names of URLs, from Node's Unicode ${process.versions.unicode}. Generated by parity/generate-idna.mjs.
priv const IDNA_VIRAMA: u64 = ${VIRAMA}
priv const IDNA_MAP: str = "${rows.join('')}"
priv const IDNA_TRAITS: str = "${traits.join('')}"
priv const NFD_MAP: str = "${decompositions.join('')}"
priv const NFC_PAIRS: str = "${pairs.sort().join('')}"
priv const IDNA_TEXT: str = ${quoted(blob)}
`;
const path=fileURLToPath(new URL('../unicode/idna_data.blood',import.meta.url));
if(process.argv.includes('--write')){writeFileSync(path,result);console.log(rows.length,traits.length,decompositions.length,pairs.length,bytes(blob),result.length);}
else if(process.argv[1]===fileURLToPath(import.meta.url))assert.equal(readFileSync(path,'utf8').replaceAll('\r\n','\n'),result);
