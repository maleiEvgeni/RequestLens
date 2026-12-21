import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults} from '../request-lens/core.js';

test('Add domain and reload survives closing the popup and preserves other settings', async t => {
  const previous = globalThis.chrome;
  t.after(() => { globalThis.chrome = previous; });
  let onMessage, onAdded, granted = false;
  let tab = {url:'https://shop.example.com/products'};
  const saved = {...defaults, enabled:false, domains:['api.example.com'], seconds:5, language:'pl'};
  const calls = [];
  const scripts = [];
  const event = {addListener() {}};
  const ok = async () => {};
  const sender = {id:'test', url:'chrome-extension://test/popup.html', documentId:'popup-1'};
  globalThis.chrome = {
    runtime: {
      id:sender.id, getURL:path=>'chrome-extension://test/' + path,
      onMessage:{addListener:fn=>{onMessage=fn;}}, onStartup:event, sendMessage:ok
    },
    storage:{
      session:{get:async()=>({})},
      local:{get:async()=>({config:saved}), set:async data=>{
        if (data.config) calls.push(['save',data.config]);
      }}
    },
    action:{setBadgeText:ok, setBadgeBackgroundColor:ok},
    scripting:{
      getRegisteredContentScripts:async()=>scripts,
      registerContentScripts:async entries=>{scripts.push(...entries);}
    },
    alarms:{onAlarm:event, create:ok},
    webRequest:{onBeforeRequest:event,onHeadersReceived:event,onResponseStarted:event,onCompleted:event,
      onErrorOccurred:event,onBeforeRedirect:event},
    permissions:{
      onAdded:{addListener:fn=>{onAdded=fn;}},
      contains:async ({origins})=>granted && origins.length===1 && origins[0]==='*://shop.example.com/*'
    },
    tabs:{
      onRemoved:event, onUpdated:event, get:async()=>tab,
      reload:async id=>{calls.push(['reload',id]);}
    }
  };
  await import('../request-lens/worker.js?start-analysis');
  const target = {tabId:42,host:'shop.example.com'};
  const start = () => new Promise(resolve => {
    assert.equal(onMessage({type:'startAnalysis', ...target},sender,resolve),true);
  });
  const result = (granted, from = sender) =>
    onMessage({type:'permissionResult', ...target, granted},from,()=>{});

  const allowed = start();
  // The service worker has no request() API in this fixture. Only the popup
  // may prompt, and it can disappear before its promise resolves.
  onAdded({origins:['*://other.example.com/*']});
  result(false, {...sender,documentId:'other-window'});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls,[]);
  granted=true;
  onAdded({origins:['*://shop.example.com/*']});
  assert.deepEqual(await allowed,{data:true});
  result(true);
  assert.deepEqual(scripts.map(s=>[s.world,s.js]),[
    ['ISOLATED',['document-start.js']], ['MAIN',['capture-stack.js']]
  ]);
  for (const script of scripts) {
    assert.equal(script.runAt,'document_start');
    assert.equal(script.allFrames,false);
    assert.deepEqual(script.matches,['*://api.example.com/*','*://shop.example.com/*']);
  }
  assert.deepEqual(calls,[
    ['save',{...saved,enabled:true,domains:['api.example.com','shop.example.com']}],
    ['reload',42]
  ]);
  calls.length=0;
  granted=false;
  const denied=start();
  result(false);
  assert.deepEqual(await denied,{error:'accessError'});
  const changed=start();
  tab={url:'https://elsewhere.example.com/'};
  granted=true;
  result(true);
  assert.deepEqual(await changed,{error:'reloadError'});
  assert.deepEqual(calls,[]);
  tab={url:'https://shop.example.com/products'};
  assert.deepEqual(await start(),{data:true});
  assert.deepEqual(calls.map(c=>c[0]),['save','reload']);
});
