import test from 'node:test';
import assert from 'node:assert/strict';
import {domain, origins, matches, newLoad, collect, snapshot, nextRun, defaults, masked, validate,
  httpFailure, matchesStatus, errorCounts, recordStatus, timeRange, localMinute, quickRange, selectLoad,
  missingCachedAsset, recordCacheHit}
  from '../request-lens/core.js';
import {pageCsv} from '../request-lens/csv.js';
import {networkCall, pageStack, stackKey} from '../request-lens/request-stacks.js';

const domains = ['shop.example.com','api.example.com'];
const load = () => newLoad(1, 'https://shop.example.com/cart?key=private#token', 100, defaults);
const base = {url:'https://api.example.com/items?key=private', type:'xmlhttprequest',
  timeStamp:200, initiator:'https://shop.example.com', method:'GET', frameId:0};
function raw(str) {return {raw:[{bytes:new TextEncoder().encode(str).buffer}]};}
async function run(page, requests) {
  for (const [i, params] of requests.entries()) await collect(page,{...base, requestId:String(i), ...params},domains);
  return snapshot(page);
}

test('Stacks pair in both arrival orders and persist only with duplicate calls', async()=>{
  const page = load();
  const key = stackKey('get', base.url + '#ignored');
  const trace = name => ({key,at:199,frames:[
    {name,source:'https://user:pass@shop.example.com/cart.js?token=hidden#data',line:15,column:6},
    {name,source:'data:text/plain,private',line:3,column:8}
  ]});
  const call = async requestId => {
    const event = {...base,requestId};
    await collect(page,event,domains);
    networkCall(page,event);
  };
  pageStack(page,{...trace('other'),key:stackKey('GET',base.url + '2')});
  pageStack(page,trace('first'));
  await call('a');
  assert.deepEqual(snapshot(page).groups,[]);
  await call('b');
  await call('c');
  assert.equal(pageStack(page,{...trace('stale'),at:2000}),false);
  assert.equal(pageStack(page,trace('second')),true);
  assert.equal(pageStack(page,trace('third')),true);
  const [group] = snapshot(page).groups;
  assert.deepEqual(group.stacks,['first','second','third'].map(name=>[
    {name,source:'https://shop.example.com/cart.js',line:15,column:6}
  ]));
  assert.equal(group.count,3);
  assert.equal(page.repeats,2);
});

test('Exact/wildcard domains, pasted URL, host boundary and malformed settings',()=>{
  assert.equal(domain(' HTTPS://SHOP.example.com:8443/cart '),domains[0]);
  assert.equal(domain('*.Example.com'),'*.example.com');
  assert.equal(domain('localhost:3000'),'localhost');
  assert.equal(domain('пример.рф'),'xn--e1afmkfd.xn--p1ai');
  assert.equal(matches('example.com',['*.example.com']),true);
  assert.equal(matches('cdn.example.com',['*.example.com']),true);
  assert.equal(matches('notexample.com',['*.example.com']),false);
  assert.equal(matches('shop.example.com.bad.org',domains),false);
  assert.equal(matches('sub.shop.example.com',domains),false);
  assert.deepEqual(origins(domains),['*://shop.example.com/*','*://api.example.com/*']);
  for (const bad of ['','*.com','*','https://','some..site','foo@bar','*://*/*']) assert.throws(()=>domain(bad));
  assert.throws(()=>validate({...defaults, time:'25:50'}));
  assert.throws(()=>validate({...defaults, retention:-2}));
});

test('URL, method, body, duplicate count, redirects and masked history',async()=>{
  const result=await run(load(),[{}, {}, {requestId:'1'}, {url:base.url+'2'},
    {method:'POST',requestBody:raw('password1')},
    {method:'POST',requestBody:raw('password2')},
    {method:'POST',requestBody:raw('password1')},
    {method:'POST',requestBody:{error:'unavailable'}},
    {method:'POST',requestBody:{raw:[{file:'upload'}]}}]);
  assert.equal(result.total,6);
  assert.equal(result.repeats,2);
  assert.equal(result.skipped,2);
  assert.equal(result.groups.length,2);
  assert.ok(result.groups.every(group => group.initiator === base.initiator));
  assert.doesNotMatch(JSON.stringify(result), /private|password|token/);
  assert.equal(masked('https://user:pw@example.com/path?q=secret#hash'),'https://example.com/path?q=…');
});

test('Ignore outside host, late calls, subframes, preflight and non-API types',async()=>{
  const page=load();
  page.apiOnly=true;
  const result=await run(page,[{timeStamp:99},{timeStamp:15101},{method:'OPTIONS'},
    {type:'image'},{frameId:2},{initiator:'https://unrelated.com'},
    {url:'https://other.example.com'},{},{timeStamp:15100}]);
  assert.equal(result.total,2);
  assert.equal(result.repeats,1);
  assert.deepEqual(result.groups[0].times,[100,15000]);
});
test('A cached script counts once across sources, and another hit remains a duplicate',async()=>{
  const page=load();
  const script={...base,type:'script',url:'https://shop.example.com/app.js?v=private'};
  const hit={url:script.url,type:'script',started:200,cached:true};
  await collect(page,{...script,requestId:'network'},domains);
  assert.equal(recordCacheHit(page,page.pending.get('network')),true);
  assert.equal(recordCacheHit(page,page.pending.get('network')),false);
  assert.equal(missingCachedAsset(page,hit),undefined);
  const next={...hit,started:230};
  assert.equal(missingCachedAsset(page,next),next);
  await collect(page,{...script,timeStamp:next.started,requestId:'cache-0'},domains);
  assert.equal(recordCacheHit(page,page.pending.get('cache-0')),true);
  assert.deepEqual(snapshot(page).requestTypes.script,{total:2,cached:2});
  assert.equal(page.total,2);
  assert.equal(page.repeats,1);
  assert.deepEqual(snapshot(page).groups[0].times,[100,130]);
  assert.doesNotMatch(JSON.stringify(snapshot(page)),/private|assets/);
  const fresh=load();
  assert.equal(missingCachedAsset(fresh,{...hit,started:99}),undefined);
  assert.equal(missingCachedAsset(fresh,{...hit,started:fresh.end+1}),undefined);
  assert.equal(missingCachedAsset(fresh,hit),hit);
  fresh.apiOnly=true;
  assert.equal(missingCachedAsset(fresh,hit),undefined);
});

test('Request type totals include repeats and exclude skipped requests, OPTIONS and frames',async()=>{
  const page=load();
  const row=await run(page,[
    {}, {}, {type:'script'}, {type:'image'}, {type:'img'}, {type:'stylesheet'},
    {type:'css',url:'https://shop.example.com/regular.woff2?v=1'},
    {type:'link',url:'https://shop.example.com/site.css'},
    {type:'video'}, {type:'other'}, {method:'OPTIONS'}, {type:'sub_frame'},
    {requestBody:{error:'unavailable'}}
  ]);
  assert.deepEqual(row.requestTypes,{
    fetch:{total:2,cached:0}, script:{total:1,cached:0}, image:{total:2,cached:0},
    style:{total:2,cached:0}, font:{total:1,cached:0}, media:{total:1,cached:0},
    other:{total:1,cached:0}
  });
  assert.equal(Object.values(row.requestTypes).reduce((sum,c)=>sum+c.total,0),row.total);
  assert.equal(recordCacheHit(page,page.pending.get('10')),false);
  assert.equal(recordCacheHit(page,page.pending.get('12')),false);
  assert.equal(recordCacheHit(row,{bucket:page.pending.get('0').bucket}),true);
  assert.equal(row.requestTypes.fetch.cached,1);
  assert.equal(page.requestTypes.fetch.cached,0);
});

test('A fast cache hit is retained if a network response for the same URL arrives later',async()=>{
  const page=load();
  await collect(page,{...base,type:'script',requestId:'network'},domains);
  const hit={url:base.url,started:210,cached:true};
  assert.equal(missingCachedAsset(page,hit),undefined);
  assert.equal(missingCachedAsset(page,{url:base.url,started:200,cached:false}),hit);
});

test('Runs are isolated and forms with reordered fields match',async()=>{
  const post=formData=>({method:'POST',requestBody:{formData}});
  const a=post({a:['1'],b:['2']}), b=post({b:['2'],a:['1']});
  assert.equal((await run(load(),[a,b])).repeats,1);
  assert.equal((await run(load(),[b])).repeats,0);
});
test('Daily cleanup at local wall clock, including year boundary',()=>{
  const now=+new Date(2026,11,31,16,30);
  assert.equal(nextRun('17:00',now),+new Date(2026,11,31,17));
  assert.equal(nextRun('16:30',now),+new Date(2027,0,1,16,30));
  assert.equal(nextRun('03:00',now),+new Date(2027,0,1,3));
});

test('Time bounds are local, optional and cover the entire last minute',()=>{
  const minute = '2026-12-19T13:42';
  const from = +new Date(2026,11,19,13,42);
  const until = from+60000;
  assert.equal(localMinute(from+30000),minute);
  assert.deepEqual(timeRange(minute,minute,from+30000),{from,until});
  assert.deepEqual(timeRange('',minute,until),{from:null,until});
  assert.deepEqual(timeRange(minute,'',until),{from,until:null});
  assert.deepEqual(timeRange('','',until),{from:null,until:null});
  assert.equal(timeRange('2026-12-19T13:43',minute,until),null);
  assert.equal(timeRange('invalid',minute,until),null);
  assert.equal(timeRange(minute,'',from-1),null);
  assert.equal(timeRange('',minute,from-1),null);
  assert.equal(timeRange('2026-12-20T00:00','',until),null);
});

test('Quick periods use elapsed minutes and local calendar days',()=>{
  const now=+new Date(2027,0,1,0,3,47);
  for (const minutes of [5,15,30,60,360,1440]) {
    assert.deepEqual(quickRange(String(minutes),now),{from:now-minutes*60000,until:now+1});
  }
  const midnight=+new Date(2027,0,1);
  assert.deepEqual(quickRange('today',now),{from:midnight,until:now+1});
  assert.deepEqual(quickRange('yesterday',now),{from:+new Date(2026,11,31),until:midnight});
  assert.deepEqual(quickRange('all',now),{from:null,until:null});
});

test('CSV associates each 200 response with its own start, including late and pending calls',async()=>{
  const page=load();
  recordStatus(page,{document:true,started:100},200,131);
  const timing = line => {
    const cells=line.slice(1,-1).split('","');
    assert.equal(cells.length,19);
    return [cells[17] ? Date.parse(cells[17]) : null,cells[18]];
  };
  const documentCsv=await pageCsv(selectLoad(snapshot(page)));
  assert.deepEqual(timing(documentCsv.trim()),[131,'31']);
  await run(page,[{timeStamp:214},{timeStamp:217},{timeStamp:256}]);
  recordStatus(page,page.pending.get('1'),200,217);
  const row=structuredClone(snapshot(page));
  const {groupId,index,started}=page.pending.get('0');
  recordStatus(row,{groupId,index,started},200,315);
  const csv=await pageCsv(selectLoad(row,{only:true}));
  assert.deepEqual(csv.trim().split('\r\n').map(timing),[[315,'101'],[217,'0'],[null,'']]);
});

test('CSV preserves per-call codes, late responses and repeated query keys without double counting',async()=>{
  const page=load();
  await run(page,[{},{},{}]);
  recordStatus(page,{document:true,started:page.start},200,150);
  recordStatus(page,page.pending.get('1'),503,400);
  recordStatus(page,page.pending.get('0'),201,245);
  const row=structuredClone(snapshot(page));
  const {groupId,index,started}=page.pending.get('2');
  recordStatus(row,{groupId,index,started},204,800);
  assert.deepEqual(row.groups[0].statuses,[201,503,204]);
  const url='https://api.example.com/items?key=a,b&key=c';
  row.groups[0].url=url;
  const error={groupId,index:1,method:'GET',url,status:503,at:400,ms:200};
  row.errors=[error];
  const csv=await pageCsv(selectLoad(row));
  assert.equal(csv.trim().split('\r\n').length,3);
  assert.equal(csv.match(/"503"/g).length,1);
  assert.ok(csv.includes('"key=a,b&key=c","201"'));
  assert.ok(csv.includes('"key=a,b&key=c","204"'));
  const filtered=await pageCsv(selectLoad(row,{status:'5'}));
  assert.ok(filtered.includes('"duplicate_error"'));
  assert.doesNotMatch(filtered,/"201"|"204"/);
  const single=await pageCsv(selectLoad({...row,groups:[],errors:[{...error,method:'=A1',url:'https://test.invalid/?@x=1'}]}));
  assert.ok(single.includes(`"'=A1"`));
  assert.ok(single.includes(`"'@x=1"`));
});

test('History and CSV select the same requests, status and time interval',async()=>{
  const row=await run(load(),[{}, {}, {url:base.url+'/other'}]);
  const failure={method:'GET',url:row.groups[0].url,status:404,groupId:0,index:1};
  row.errors=[failure,{method:'POST',url:'https://api.example.com/billing',status:503}];
  const range={from:row.start,until:row.start+1};
  assert.equal(selectLoad(row,{from:row.start+1}),null);
  assert.equal(selectLoad(row,{until:row.start}),null);
  assert.equal(selectLoad(row,{...range,status:'5',search:'/items'}),null);
  assert.equal(selectLoad(row,{...range,only:true,search:'billing'}),null);
  const result=selectLoad(row,{...range,only:true,status:'5',search:' POST '});
  assert.equal(result.groups.length,0);
  assert.deepEqual(errorCounts(result.errors),{client:0,server:1});
  const csv=await pageCsv(result);
  assert.ok(csv.includes('/billing'));
  assert.doesNotMatch(csv,/items|"404"/);
  const byCode=selectLoad(row,{search:'404'});
  assert.equal(byCode.errors.length,1);
  assert.equal(byCode.groups.length,0);
  assert.equal(selectLoad(row,{search:'404',status:'5'}),null);
  const byUrl=selectLoad(row,{search:'/ITEMS'});
  assert.equal(byUrl.groups.length,1);
  assert.equal(byUrl.errors.length,1);
  assert.equal((await pageCsv(byUrl)).trim().split('\r\n').length,2);
});

test('HTTP log includes only 400–599 and strips private data',()=>{
  const response = statusCode => httpFailure({...base, statusCode, timeStamp:247.4,
    requestBody:raw('password'),responseHeaders:[{name:'Set-Cookie',value:'secret'}]}, 200);
  for (const code of [undefined,0,200,302,399,600]) assert.equal(response(code),null);
  const errors = [400,404,499,500,502,599].map(response);
  assert.deepEqual(errorCounts(errors),{client:3,server:3});
  assert.deepEqual(errors[1],{method:'GET',status:404,type:'Fetch / XHR',
    url:'https://api.example.com/items?key=…',initiator:base.initiator,at:247.4,ms:47});
  assert.ok(errors.every(e=>matchesStatus(e,'errors')));
  assert.equal(errors.filter(e=>matchesStatus(e,'4')).length,3);
  assert.equal(errors.filter(e=>matchesStatus(e,'5','502')).length,1);
  assert.equal(errors.filter(e=>matchesStatus(e,'4','502')).length,0);
  assert.equal(httpFailure({...base,type:'main_frame',statusCode:503},100).initiator,null);
});

test('HTTP tracking is independent of duplicate detection and respects scope',async()=>{
  const page=load();
  await run(page,[{},{method:'POST',requestBody:{error:'unavailable'}},{method:'OPTIONS'},
    {timeStamp:15101},{frameId:2},{url:'https://outside.example.com/'}]);
  assert.deepEqual([...page.pending.keys()],['0','1','2']);
  assert.equal(page.total,1);
  assert.equal(page.repeats,0);
  const row=snapshot(page);
  assert.deepEqual(row.errors,[]);
  assert.ok(!('pending' in row));
  const api=load();
  api.apiOnly=true;
  await run(api,[{type:'image'},{}]);
  assert.deepEqual([...api.pending.keys()],['1']);
});
