// Host names with letters outside ASCII, against the URL class of Node.
const reference=urls=>urls.map(url=>{try{return new URL(url).href}catch{return null}});
const samples={
  latin:'aqzß\u0300\u0327\u0301éèüÅﬁſ1-_',greek:'αβγΣςά\u0345\u0301',hebrew:'אבג\u05b8\u05bc1',arabic:'بتثا\u064b\u06511٢۲',
  joiners:'\u200c\u200dبدरक\u094dᠠ\u1806a',hangul:'\u1100\u1161\u11a8가각힣한',han:'例え。．｡日本ー゛カ\u3099',
  marks:'\u0f71\u0f72\u0f74\u0fb5\u093c\u0958q\u1dce\u0316\u0345',symbols:'①⑽℀㎏𝐀𝟏☃😀🏳\ufe0f\u00ad',separators:'.。xn--a-%',
};
const words=Object.values(samples).map(s=>[...s]);

export function testURLHosts(compare,{every=false}={}){
  const cases=[],add=urls=>cases.push(urls);
  // Each character alone, between Latin and between Hebrew letters.
  let row=[];
  for(let cp=0x80;cp<0x110000;cp++){
    if(cp>=0xd800&&cp<=0xdfff)continue;
    if(!every&&/\p{Cn}|\p{Co}/u.test(String.fromCodePoint(cp))&&cp%977)continue;
    const ch=String.fromCodePoint(cp);
    row.push('http://'+ch,'http://q'+ch+'q.y','http://\u05d0'+ch+'\u05d0');
    if(row.length>=3000){add(row);row=[];}
  }
  add(row);row=[];
  let seed=7;const next=n=>(seed=Math.imul(seed^seed>>>15,2246822519)+0x6d2b79f5|0,(seed>>>4)%n);
  for(let i=0;i<60000;i++){
    const main=words[next(words.length)],other=words[next(words.length)];let host='';
    for(let n=1+next(9);n--;){const set=next(5)?main:other;host+=set[next(set.length)];}
    row.push(['http://','https://','ws://'][next(3)]+host+(next(3)?'':'.com')+(next(4)?'/p':':8080/é'));
    if(!next(4)){try{row.push('http://'+new URL('http://'+host).hostname+(next(6)?'':'a'))}catch{}}
    if(row.length>=3000){add(row);row=[];}
  }
  for(const host of ['xn--','xn--a','xn--a-','xn--mnchen-3ya','XN--MNCHEN-3YA','xn--mnchen-3yA','xn--99999999','xn--a-ecp.ru','xn--0ca','xn---','a.xn--ls8h.la',
      'xn--1ch','xn--1ch.y','xn--zn7c.com','xn--xn--tr13ba','xn--xn---an-oso','xn-é','xn--xn-a-dpa','xn--.y','xn--é','１２７.0.0.1','127。0。0。1','0ｘ7f.1','ⓛocalhost','%E4%BE%8B.jp','%ff','%ef%bb%bf','\ufeffa','a\u00ad','\u00ad','ß.de','faß.de',
      'a..é','é.','.é','é..','xn--bb-eka.at','bücher.example:80','user@bücher.example','a_b.é','a b.é','é#x','é?x','é%2f','א.1','1.א','a.א','א.a','אa','0א','א0٠','a1.א','é'.repeat(80)])row.push('http://'+host,'http://'+host+'/x','ftp://'+host,'file://'+host+'/x');
  add(row);
  // One output of all rows would pass the size limit of the runner.
  for(let i=0;i<cases.length;i+=40)compare('urls',cases.slice(i,i+40),reference);
}
