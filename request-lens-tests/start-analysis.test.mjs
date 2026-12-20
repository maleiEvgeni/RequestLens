import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults} from '../request-lens/core.js';

test('Add domain and reload survives closing the popup and preserves other settings', async t => {
  const previous = globalThis.chrome;
  t.after(() => { globalThis.chrome = previous; });
  let onMessage, grant;
  let tab = {url:'https://shop.example.com/products'};
  const saved = {...defaults, enabled:false, domains:['api.example.com'], seconds:5, language:'pl'};
  const calls = [];
  const scripts = [];
  const event = {addListener() {}};
  const ok = async () => {};
  const sender = {id:'test', url:'chrome-extension://test/popup.html'};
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
      request:({origins})=>{
        calls.push(['request',origins]);
        return new Promise(resolve=>{grant=resolve;});
      },
      contains:async ({origins})=>origins.length===1 && origins[0]==='*://shop.example.com/*'
    },
    tabs:{
      onRemoved:event, onUpdated:event, get:async()=>tab,
      reload:async id=>{calls.push(['reload',id]);}
    }
  };
  await import('../request-lens/worker.js?start-analysis');
  const start = () => new Promise(resolve=>{
    assert.equal(onMessage({type:'startAnalysis',tabId:42,host:'shop.example.com'},sender,resolve),true);
  });

  const allowed = start();
  // The prompt must be requested in the same synchronous turn as the click.
  assert.deepEqual(calls,[['request',['*://shop.example.com/*']]]);
  grant(true);
  assert.deepEqual(await allowed,{data:true});
  assert.deepEqual(scripts.map(s=>[s.world,s.js]),[
    ['ISOLATED',['document-start.js']], ['MAIN',['capture-stack.js']]
  ]);
  for (const script of scripts) {
    assert.equal(script.runAt,'document_start');
    assert.equal(script.allFrames,false);
    assert.deepEqual(script.matches,['*://api.example.com/*','*://shop.example.com/*']);
  }
  assert.deepEqual(calls.slice(1),[
    ['save',{...saved,enabled:true,domains:['api.example.com','shop.example.com']}],
    ['reload',42]
  ]);
  calls.length=0;
  const denied=start();
  grant(false);
  assert.deepEqual(await denied,{error:'accessError'});
  const changed=start();
  tab={url:'https://elsewhere.example.com/'};
  grant(true);
  assert.deepEqual(await changed,{error:'reloadError'});
  assert.deepEqual(calls.map(c=>c[0]),['request','request']);
});
