// Shape against Zod 4: the JSON Schema, and the value or refusal for each text.
import * as ai from 'ai';
import {z} from 'zod';

const formats = {
  email:()=>z.email(),guid:()=>z.guid(),uuid:o=>z.uuid(o?.version?{version:'v'+o.version}:undefined),cuid:()=>z.cuid(),
  cuid2:()=>z.cuid2(),ulid:()=>z.ulid(),xid:()=>z.xid(),ksuid:()=>z.ksuid(),nanoid:()=>z.nanoid(),
  duration:()=>z.iso.duration(),date:()=>z.iso.date(),time:o=>z.iso.time(o),datetime:o=>z.iso.datetime(o),
  ipv4:()=>z.ipv4(),ipv6:()=>z.ipv6(),cidrv4:()=>z.cidrv4(),cidrv6:()=>z.cidrv6(),base64:()=>z.base64(),
  base64url:()=>z.base64url(),e164:()=>z.e164(),hostname:()=>z.hostname(),hex:()=>z.hex(),mac:()=>z.mac(),
  emoji:()=>z.emoji(),jwt:o=>z.jwt(o),
  url:o=>z.url(o&&{...(o.protocol&&{protocol:new RegExp(o.protocol)}),...(o.hostname&&{hostname:new RegExp(o.hostname)})}),
};
const scalars = {string:z.string,number:z.number,integer:z.int,boolean:z.boolean,null:z.null,any:z.any,never:z.never,object:()=>z.object({})};

// Uses of one shape with an id must share the Zod schema.
const shared = new Map();
export function build(spec,scope={}) {
  if (typeof spec==='string') return scalars[spec]();
  if (spec===titled) return shared.get(spec)??shared.set(spec,assemble(spec,scope)).get(spec);
  return assemble(spec,scope);
}
function assemble(spec,scope) {
  if (spec.steps) return spec.steps.reduce((shape,[name,...args])=>{
    if (name==='regex') return shape.regex(new RegExp(...args));
    if (name==='catchall') return shape.catchall(build(args[0],scope));
    if (name==='catch') return shape.catch(()=>args[0]);
    return shape[name](...args);
  },build(spec.of,scope));
  const [kind,a,b,...more] = spec, all = list=>list.map(one=>build(one,scope));
  switch (kind) {
    case 'format': return formats[a](b);
    case 'size': return z[a]();
    case 'enum': return z.enum(a);
    case 'literal': return z.literal(a);
    case 'array': return z.array(build(a,scope));
    case 'tuple': return b?z.tuple(all(a),build(b,scope)):z.tuple(all(a));
    case 'union': return z.union(all(spec.slice(1)));
    case 'xor': return z.xor(all(spec.slice(1)));
    case 'tagged': return z.discriminatedUnion(a,all([b,...more]));
    case 'both': return z.intersection(build(a,scope),build(b,scope));
    case 'record': return z.record(build(a,scope),build(b,scope));
    case 'partial': return z.partialRecord(build(a,scope),build(b,scope));
    case 'looseRecord': return z.looseRecord(build(a,scope),build(b,scope));
    case 'ref': return scope[a];
    case 'recursive': { // An object with getters, as Zod documents it.
      const inner = {...scope};
      return inner[a] = build(b,inner);
    }
    case 'object': return z.object(Object.defineProperties({},Object.fromEntries(Object.entries(a).map(([key,child])=>
      [key,{enumerable:true,configurable:true,get:()=>build(child,scope)}]))));
  }
  throw Error('unknown shape '+JSON.stringify(spec));
}

const on = (of,...steps)=>({of,steps}), obj = fields=>['object',fields], opt = of=>on(of,['optional']);

// Every text goes to every shape of its family.
const texts = ['','a','ab','abc','abcd',' ab ','A','🌎','é','a\nb','-','aa.b','x-y','12','-1.5','1e3','null'];
const wide = [null,true,0,1,-1,1.5,'','a','b',[],['a'],{},{a:1},{a:'x'}];
const numbers = [0,-0,1,-1,1.5,2,3,4,5,6,0.1,0.2,0.3,0.7,1.1,10,100,1e21,1e-7,5e-7,2147483647,2147483648,4294967295,4294967296,
  -2147483648,-2147483649,9007199254740991,9007199254740992,-9007199254740992,3.5e38,'1',null];

const formatTexts = {
  email:['a@b.co','A.b+c@x-y.example','a..b@c.de','.a@b.co','a.@b.co','a@b','a@b.c','a @b.co','a@-b.co','é@b.co','"a"@b.co','a@b.co\n'],
  uuid:['123e4567-e89b-12d3-a456-426614174000','123e4567-e89b-42d3-a456-426614174000','123E4567-E89B-42D3-A456-426614174000',
    '123e4567-e89b-02d3-a456-426614174000','123e4567-e89b-42d3-c456-426614174000','00000000-0000-0000-0000-000000000000',
    'ffffffff-ffff-ffff-ffff-ffffffffffff','123e4567e89b42d3a456426614174000','x'],
  url:['https://example.com','http://localhost:80/a?b#c',' https://a.b ','HTTPS://EXAMPLE.com','ftp://a.b/c','mailto:a@b.c','example.com','//a.b',
    'https://','https://a b','http://user:pw@host.example:8080/x','http://[::1]/','http://[::1','data:text/plain,a','a:b','','http://1.2.3.4','http://256.1.1.1'],
  time:['10:20','10:20:30','10:20:30.1','10:20:30.123','24:00','23:59:60','10:20Z','1:20','10:20:30.123456','10:2'],
  date:['2024-02-29','2023-02-29','2000-02-29','1900-02-29','2024-04-31','2024-12-31','2024-13-01','2024-1-01','24-01-01','2024-00-10'],
  datetime:['2024-02-29T10:20:30Z','2024-02-29T10:20Z','2024-02-29T10:20:30','2024-02-29T10:20:30+02:00','2024-02-29T10:20:30.123Z',
    '2024-02-29T10:20:30.1Z','2023-02-29T10:20:30Z','2024-02-29 10:20:30Z','2024-02-29T10:20:30-0200','2024-02-29T10:20:30+24:00','2024-02-29T25:20:30Z'],
  duration:['P1D','PT1H','P1Y2M3DT4H5M6S','P1W','P1W2D','P','PT','PT1.5S','PT1,5S','P1.5D','-P1D','P1DT','1D'],
  ip:['1.2.3.4','255.255.255.255','256.1.1.1','01.2.3.4','1.2.3','1.2.3.4/24','1.2.3.4/33','1.2.3.4/0','::','::1','1::2','1:2:3:4:5:6:7:8','1:2:3:4:5:6:7',
    '1:2:3:4:5:6:7::','::ffff:1.2.3.4','fe80::1%eth0','12345::','g::','::/0','::1/128','::1/129','::1/064','::1/','1::2/64/3','::1/-1','::1/a'],
  base64:['','YQ==','YWI=','YWJj','YQ','YQ=','YR==','Y Q=','a-_b','YWJjZA==','====','YWJj\n','abc','a','a-_','ab==','*bcd','YQ== '],
  id:['ckopqwooh000001la8mbi2im9','CKOPQWOOH','c123 5678','cabcdefgh','01ARZ3NDEKTSV4RRFFQ69G5FAV','01ARZ3NDEKTSV4RRFFQ69G5FAI','9m4e2mr0ui3e8a215n4g','0ujtsYcgvSTl8PAuAdqWYSMnLOv',
    'V1StGXR8_Z5jdHi6B-myT','V1StGXR8_Z5jdHi6B-my','abc','ABC','','tz4a98xxat96iws9zmbrgj3a'],
  other:['+14155552671','14155552671','+0123456789','+123456','+1234567890123456','example.com','a','-a.b','a-.b','a_b.c','a.b.','a..b','deadBEEF','xyz','',
    '00:1A:2b:3c:4d:5e','00:1A:2B:3C:4D:5E','00:1a:2b:3c:4d:5e','00-1A-2B-3C-4D-5E','1','😀','😀👍🏽','👨‍👩‍👧','a😀','©','#️⃣','🇩🇪'],
  jwt:['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.x','eyJhbGciOiJIUzI1NiJ9.e30.x','eyJhbGciOiIifQ.e30.x','eyJ0eXAiOiJKV1QifQ.e30.x','eyJhbGciOiJub25lIiwidHlwIjoiYXQifQ.e30.x','a.b.c','a.b','.b.c','W10.b.c','e30.b.c','bnVsbA.b.c',
    'eyJhbGciOjF9.b.c'],
};
const formatGroups = {email:['email'],uuid:['uuid','guid'],url:['url'],time:['time'],date:['date'],datetime:['datetime'],duration:['duration'],
  ip:['ipv4','ipv6','cidrv4','cidrv6'],base64:['base64','base64url'],id:['cuid','cuid2','ulid','xid','ksuid','nanoid'],
  other:['e164','hostname','hex','mac','emoji'],jwt:['jwt']};
const formatOptions = {uuid:[{version:4},{version:7}],time:[{precision:-1},{precision:0},{precision:3}],
  datetime:[{offset:true},{local:true},{offset:true,local:true},{precision:0},{precision:3},{precision:-1,offset:true}],
  url:[{protocol:'^https?$'},{hostname:'^example\\.com$'},{hostname:'^host|^\\[|^localhost$',protocol:'^http$'}],jwt:[{alg:'HS256'}]};

const person = obj({name:'string',age:opt('integer'),kind:on(['enum',['a','b']],['nullable']),tag:on('string',['default','none'])});
const people = [{name:'n',kind:'a'},{name:'n',kind:null,age:1,tag:'t'},{name:'n',kind:'c'},{name:'n'},{kind:'a'},{name:1,kind:'a'},{name:'n',kind:'a',age:null},
  {name:'n',kind:'a',extra:1},{name:'n',kind:'a',age:1.5},{name:'n',kind:'a',tag:null},[],null,'x'];
const node = obj({v:'string',kids:['array',['ref','Node']],next:opt(['ref','Node']),up:on(['ref','Node'],['nullable'])});
const nodes = [{v:'a',kids:[],up:null},{v:'a',kids:[{v:'b',kids:[],up:null}],up:{v:'c',kids:[],up:null,x:1}},{v:'a',kids:[{v:1,kids:[],up:null}],up:null},
  {v:'a',kids:[],up:null,next:{v:'b',kids:[]}},{v:'a',kids:[],up:null,next:null},{t:{v:'a',kids:[],up:null}},{t:{v:'a'}},{}];
const catGroup = ['tagged','type',obj({type:['literal',['cat']],n:'number'}),obj({type:['enum',['dog','fox']],n:'string'}),obj({type:['literal',[1,null]]})];
const cats = [{type:'cat',n:1},{type:'cat',n:'1'},{type:'dog',n:'x'},{type:'fox',n:'x',more:1},{type:1},{type:null},{type:'1'},{},{type:'bird'},[],null];
const titled = on(obj({v:'string'}),['meta',{id:'item',title:'T'}]);

export const shapes = [
  ...['string','boolean','null','any','never'].map(kind=>[kind,wide]),
  [obj({}),wide],['object',wide],
  ...[[['min',2]],[['max',2]],[['min',1],['max',2]],[['min',3],['min',1],['max',2],['max',5]],[['length',2]],[['length',2],['min',1]],[['min',1],['length',2]],
    [['trim'],['min',2]],[['min',4],['trim']],[['regex','^a']],[['regex','^A','i']],[['regex','b$','m'],['regex','a']],[['startsWith','a']],[['endsWith','b']],
    [['includes','.']],[['startsWith','a.'],['includes','-'],['endsWith','$']],[['regex','a'],['regex','a']],[['describe','d'],['min',1]],[['min',1],['describe','d'],['max',3]]]
    .map(steps=>[on('string',...steps),texts]),
  ...['number','integer',['size','int32'],['size','uint32'],['size','float32'],['size','float64']].map(kind=>[kind,numbers]),
  ...[[['min',1]],[['max',2]],[['gt',1]],[['lt',2]],[['min',1],['gt',1]],[['min',2],['gt',1]],[['gt',2],['min',1]],[['max',2],['lt',2]],[['max',1],['lt',2]],[['gt',1],['gt',3],['lt',5],['lt',9]],
    [['multipleOf',2]],[['multipleOf',0.1]],[['multipleOf',0.01]],[['multipleOf',1e-7]],[['multipleOf',1.5],['multipleOf',3]]].map(steps=>[on('number',...steps),numbers]),
  [on('integer',['min',2],['max',5]),numbers],[on(['size','int32'],['gt',0],['multipleOf',5]),numbers],
  ...[[['a','b','a']],[['a']],[['']]].map(([values])=>[['enum',values],['a','b','c','',null,1]]),
  ...[['a'],[1],[true],[null],[0],['a','b'],[1,2],[true,false],[1,'a',null],[null,null],[-1.5,'']].map(values=>[['literal',values],wide.concat([-1.5,2,-0])]),
  ...[[],[['min',1]],[['max',1]],[['min',1],['min',2],['max',3],['max',2]]].map(steps=>[on(['array','string'],...steps),[[],['a'],['a','b'],['a','b','c'],[1],{},'a',[null]]]),
  [['array',obj({a:opt('string')})],[[],[{}],[{a:'x',b:1}],[{a:1}],[{a:null}]]],
  [['tuple',['string','number']],[[],['a'],['a',1],['a',1,2],[1,'a'],null]],
  [['tuple',['string',opt('number'),on('string',['default','d'])]],[[],['a'],['a',1],['a',1,'x'],['a',1,'x',2],['a',null]]],
  [['tuple',['string','any']],[[],['a'],['a',null]]],[['tuple',[]],[[],[1]]],[['tuple',[opt('string')],'number'],[[],['a'],['a',1,2],[1],['a','b']]],
  [['tuple',['string'],obj({a:'string'})],[[],['a'],['a',{a:'x',b:1}],['a',{}]]],
  [person,people],[on(person,['strict']),people],[on(person,['loose']),people],[on(person,['catchall','number']),people],[on(person,['catchall',obj({a:'string'})]),[...people,{name:'n',kind:'a',z:{a:'x',b:1}}]],
  [on(person,['strict'],['loose'],['describe','P']),people],
  [obj({a:'any',b:on('any',['optional']),c:on('string',['catch','q']),d:['union',opt('string'),'null'],e:on(opt('string'),['nullable']),f:on('string',['readonly'],['optional'])}),
    [{},{a:1},{a:1,c:2,d:null,e:null},{a:null,b:null,c:'x',d:1},{a:1,e:2},{a:1,f:1}]],
  [obj({a:on('string',['min',2],['prefault','x'])}),[{},{a:'xy'},{a:'x'}]],[obj({a:on('string',['prefault',''])}),[{},{a:null}]],[obj({a:on('string',['prefault','ok'],['readonly'],['describe','r'])}),[{}]],
  [obj({a:on('integer',['default',0],['nullable']),b:on(opt('string'),['default','z']),c:on('string',['default','q'],['optional']),d:on('number',['catch',1],['optional'])}),
    [{},{a:null,b:null},{a:1.5},{b:'x',c:'y',d:'z'}]],
  [obj({10:'string',2:'string',b:'string',a:'string'}),[{a:'1',b:'2',2:'3',10:'4'}]],[on(obj({b:'any'}),['loose']),[{z:1,b:2,1:3,a:4}]],
  [['union','string','number'],wide],[['union','string'],wide],[['union',obj({a:'string'}),obj({a:'number',b:opt('string')})],[{a:'x',b:1},{a:1,b:'y'},{a:1,b:1},{}]],
  [['union',on(obj({a:'number'}),['strict']),on(obj({a:'number',b:'any'}),['loose'])],[{a:1},{a:1,b:2,c:3},{a:1,c:3}]],
  [['xor','string','number'],wide],[['xor',obj({a:'any'}),obj({b:'any'})],[{a:1},{b:1},{a:1,b:1},{}]],[['xor','string'],wide],
  [catGroup,cats],[['array',catGroup],[cats.slice(0,3),[cats[0],cats[2]]]],[['tagged','k',obj({k:opt(['literal',['a']])}),obj({k:['literal',['b']]})],[{},{k:'a'},{k:'b'},{k:null}]],
  [['tagged','type',obj({type:['literal',['a']]}),obj({type:['literal',['a']]})],[{}]],[['tagged','type',obj({type:'string'})],[{}]],
  [['both',obj({a:'string'}),obj({b:'number'})],[{a:'x',b:1},{a:'x'},{a:1,b:'x'},{a:'x',b:1,c:2},null]],
  [['both',on(obj({a:'string'}),['strict']),on(obj({b:'number'}),['strict'])],[{a:'x',b:1},{a:'x',b:1,c:2},{a:'x'}]],
  [['both',on(obj({a:obj({x:'any'})}),['strict']),obj({a:obj({y:'any'})})],[{a:{x:1,y:2}},{a:{x:1,y:2},b:1},{a:{}}]],
  [['both',on('string',['min',2]),on('string',['max',3])],texts],[['both','string','number'],wide],[['both',['array',obj({a:'any'})],['array',obj({b:'any'})]],[[{a:1,b:2}],[],[1]]],
  [['both',on('string',['trim']),'string'],texts],[['both',['both','any','string'],on('string',['min',1])],wide],
  [['record','string','number'],[{},{a:1,b:2},{a:'x'},[],null,{2:1,1:2,b:3}]],[['record',on('string',['regex','^a']),'any'],[{a:1},{b:1},{ab:null}]],
  [['record',['enum',['a','b']],'number'],[{a:1,b:2},{a:1},{a:1,b:2,c:3},{}]],[['partial',['enum',['a','b']],'number'],[{a:1,b:2},{a:1},{a:1,c:3},{}]],
  [['record',['literal',[1,'x']],opt('string')],[{1:'a',x:'b'},{},{1:'a'},{2:'a'}]],[['record','integer','any'],[{1:1},{1.5:1},{a:1},{'-1':2}]],
  [['record',on('string',['trim']),'any'],[{' a ':1,a:2},{}]],[['record','string',opt('number')],[{a:1},{a:null}]],
  [['looseRecord',on('string',['regex','^a']),'number'],[{a:1,b:'x'},{a:'x'}]],[['looseRecord','string',obj({})],[{a:{}},{a:1}]],
  [['looseRecord',on('string',['startsWith','a'],['endsWith','z']),obj({v:'any'})],[{az:{v:1,w:2},b:3}]],
  [['recursive','Node',node],nodes],[obj({t:['recursive','Node',node],u:opt(['array','string'])}),nodes],[['array',['recursive','Node',on(node,['describe','N'])]],[nodes.slice(0,2),[{v:1}]]],
  [obj({a:titled,b:on(titled,['describe','d']),c:opt(titled),d:on(titled,['nullable']),e:on(titled,['default',{v:'x'}]),f:on(titled,['optional'],['describe','D2'])}),
    [{a:{v:'1'},b:{v:'2'},d:null},{}]],[titled,[{v:'a'}]],[['array',titled],[[{v:'a'}]]],[on(titled,['optional'],['describe','T']),[{v:'a'}]],
  [on('string',['meta',{title:'t',examples:['a',1],deprecated:true}],['nullable'],['describe','q']),['a',null,1]],[on(on('string',['describe','x'],['optional']),['describe','y']),['a']],
];

const patterns = [
  ['a|b|',''],['(a)(b)?\\1',''],['^(?:a|ab)(?:c|bcd)$',''],['a{2,3}',''],['a{2,}?b',''],['a{,2}',''],['a{2',''],['x*',''],['(a*)*b',''],['(?:a?)*?b',''],['(z)((a+)?(b+)?(c))*',''],
  ['[^a-c]',''],['[]',''],['[^]',''],['[\\w-]+$',''],['[a\\-z]',''],['[\\d-x]',''],['[a-\\d]',''],['\\bab\\b',''],['\\Bb',''],['^b','m'],['a$','m'],['a.b',''],['a.b','s'],
  ['(?=a)\\w',''],['(?!a)\\w',''],['(?<=a)b',''],['(?<!a)b',''],['(?<=(\\d+)(\\d+))$',''],['(?<=\\1(a))b',''],['(?=(a+))a*b\\1',''],['\\x41',''],['\\u0041',''],['\\u{41}',''],['\\u{1F30E}','u'],['^.$',''],['^.$','u'],
  ['\\ud83c\\udf0e',''],['\\ud83c\\udf0e','u'],['[🌎]',''],['[🌎]','u'],['\\cA|\\t|\\0',''],['\\101',''],['\\8',''],['(?<n>a)\\k<n>',''],['\\k',''],['\\k<n>',''],['A','i'],['[A-C]+$','i'],['É','i'],['[^a]','i'],
  ['a**',''],['(a',''],['a)',''],['[a',''],['[b-a]',''],['a{3,2}',''],['\\',''],['\\-','u'],['\\u{110000}','u'],['a','ii'],['a','q'],['*',''],['(?a)',''],['{1}',''],['{',''],['}',''],['}','u'],[']',''],['(?=a)*b',''],['(?<=a)*b',''],
  ['^(?:\\p{Extended_Pictographic}|\\p{Emoji_Component})+$','u'],['\\s+',''],['\\S+\\W',''],['^(?:(a)|b)*$',''],['^(?:(a)|b)*\\1$',''],['(?:)',''],['','g'],['^a','y'],['b','y'],
];
const patternTexts = ['','a','b','ab','aab','aaab','abab','aba','abcd','A','É','é','a b','a\nb','\u2028b','zaacbbbcac','-','x','1','12','🌎','\u0001','{','}',']','8','k','a{,2}','a{2','aa',
  '\t','é!','a🌎','u{41}','k<n>','😀👍🏽','aaaaaa'];

export async function testSchemaAudit(compareAsync) {
  const cases = [];
  for (const [shape,values] of shapes) cases.push({shape,texts:values.map(value=>JSON.stringify(value))});
  for (const [group,names] of Object.entries(formatGroups)) for (const name of names) for (const options of [undefined,...formatOptions[name]??[]])
    cases.push({shape:['format',name,options??null],texts:[...formatTexts[group],null,1].map(value=>JSON.stringify(value))});
  cases.push({shape:on(['format','email'],['min',7],['describe','mail']),texts:['"a@b.co"','"ab@cd.ef"']},
    {shape:on(['format','url'],['max',12]),texts:['" http://a.bc "','"http://abc.defg"']},
    {shape:person,texts:['{','{"name":"a","name":"b","kind":"a"}','{"kind":"a","name":"x","kind":"b","2":1}','{"name":"n","kind":"a","age":1e0}','{"name":"n","kind":"a","age":-0}','{"__proto__":{}}']});
  await compareAsync('schema-audit',cases,async ({shape,texts})=>{
    let validator, schema;
    try {
      validator = build(shape);
      schema = await ai.zodSchema(validator).jsonSchema;
      validator.safeParse({}); // Zod reports a bad union tag on first use.
    } catch { return 'refused'; }
    const results = [];
    for (const text of texts) {
      try { results.push({value:JSON.stringify(await ai.Output.object({schema:ai.asSchema(validator)}).parseCompleteOutput({text},{}))}); }
      catch (error) { results.push({error:error.message}); }
    }
    return JSON.parse(JSON.stringify({schema,results}));
  });
  await compareAsync('schema-audit',patterns.map(([source,flags])=>({source,flags,texts:patternTexts})),({source,flags,texts})=>{
    let pattern;
    try { pattern = new RegExp(source,flags); } catch { return 'refused'; }
    return texts.map(text=>{ pattern.lastIndex = 0; return pattern.test(text); });
  });
}
