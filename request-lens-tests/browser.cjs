const {chromium} = require('playwright');
const {createServer} = require('node:http');
const {resolve} = require('node:path');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const server = createServer((req,res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.url === '/sw.js') {
    res.setHeader('Content-Type','text/javascript');
    res.end(`self.addEventListener('activate', e=>e.waitUntil(clients.claim()));
      self.addEventListener('fetch', e=>{
        if(e.request.mode==='navigate' && new URL(e.request.url).pathname==='/offline')
          e.respondWith(new Response('<!doctype html><script>fetch("/repeat").then(()=>fetch("/repeat")).then(()=>document.title="ready")</script>',
            {headers:{'Content-Type':'text/html'}}));
      });`);
  } else if (req.url === '/redirect') {
    res.writeHead(302,{Location:'/offline'});
    res.end();
  } else if (req.url.startsWith('/api/items?')) {
    res.writeHead(req.url.includes('secret') ? 404 : 503);
    res.end('private response body');
  } else if (req.url === '/slow') {
    setTimeout(()=>{res.writeHead(504);res.end('timeout');},5500);
  } else if (req.url.startsWith('/shop')) {
    res.setHeader('Content-Type','text/html');
    res.end(`<!doctype html><link rel="icon" href="data:,"><script>
      function loadUser(){
        return new Promise(resolve=>{
          const xhr=new XMLHttpRequest();
          xhr.onload=resolve;
          xhr.open('GET','/api/user');
          xhr.send();
        });
      }
      async function run(){
        for(const url of ['/api/items?id=secret','/api/items?id=other','/api/items?id=secret',
          '/api/user']) await fetch(url);
        await loadUser();
        await fetch('/api/user');
        for(const body of ['passwordA','passwordB','passwordA']) await fetch('/api/order',{method:'POST',body});
        document.title='ready'
      }
      run()
    </script>`);
  } else res.end('ok');
});
(async()=>{
  server.listen(0,'127.0.0.1');
  const context = await chromium.launchPersistentContext('',{channel:process.env.CHANNEL || 'chrome',headless:true,
    args:['--enable-unsafe-extension-debugging'],ignoreDefaultArgs:['--disable-extensions']});
  try {
    const browser=context.browser(); const cdp = await browser.newBrowserCDPSession();
    let path=resolve(__dirname,'../request-lens');
    if (!process.env.PROMPT) {
      // Grant only the fixture host in a temporary test copy for headless Chrome.
      const copy=fs.mkdtempSync(os.tmpdir()+'/lens-test-');
      fs.cpSync(path,copy,{recursive:true});
      const manifest=JSON.parse(fs.readFileSync(copy+'/manifest.json'));
      manifest.host_permissions=['*://127.0.0.1/*'];
      fs.writeFileSync(copy+'/manifest.json',JSON.stringify(manifest));
      path=copy;
    }
    const {id}=await cdp.send('Extensions.loadUnpacked',{path});
    console.log('Loaded',browser.version(),id);
    const origin='chrome-extension://'+id+'/';
    const page=await context.newPage();
    await page.setViewportSize({width:1280,height:910});
    page.setDefaultTimeout(5000);
    page.on('pageerror',console.error);
    page.on('console', msg=>console.log(msg.text()));
    page.on('dialog',dialog=>dialog.accept());
    await page.goto(origin+'history.html#settings');
    await page.waitForSelector('dialog[open]');
    await page.fill('#domains','127.0.0.1');
    await page.selectOption('#kind','api');
    await page.selectOption('#seconds','5');
    await page.screenshot({path:resolve(os.tmpdir(),'lens-settings.png')});
    await page.click('[type=submit]');
    await page.waitForSelector('dialog[open]',{state:'hidden'}).catch(async e=>{
      console.log(await page.locator('#formError').innerText()); throw e;
    });
    console.log('Settings saved');
    const site=await page.context().newPage();
    const url='http://127.0.0.1:'+server.address().port+'/shop/catalog?token=hideMe';
    await site.goto(url);
    await site.waitForFunction(()=>document.title==='ready');
    await page.waitForTimeout(1000);
    console.log(await page.locator('body').innerText());
    await page.waitForSelector('details');
    await page.locator('summary').first().click();
    const stack = page.locator('details[open] .callStack');
    await stack.waitFor();
    assert.equal(await stack.locator('code').first().innerText(),'run');
    assert.match(await stack.locator('code').nth(1).innerText(), /^catalog:\d+:\d+$/);
    await page.locator('details[open] .times button').nth(1).click();
    assert.equal(await stack.locator('code').first().innerText(),'loadUser');
    assert.doesNotMatch(await stack.innerHTML(), /hideMe|token=/);
    await page.screenshot({path:resolve(os.tmpdir(),'lens-history.png')});
    assert.equal(await page.innerText('#repeats'),'4');
    assert.equal(await page.innerText('#total'),'9');
    assert.equal(await page.innerText('#cached'),'0');
    assert.equal(await page.locator('#requestTypes li').count(),1);
    assert.match(await page.innerText('#requestTypes'),/Fetch \/ XHR/);
    assert.equal(await page.innerText('#requestTypes b'),'9');
    assert.equal(await page.locator('details').count(),3);
    const read=()=>page.evaluate(async()=> {
      const {list,get}=await import('./database.js');
      return Promise.all((await list()).rows.map(r=>get(r.id)));
    });
    const data=await read();
    assert.doesNotMatch(JSON.stringify(data), /secret|password|hideMe/);
    assert.deepEqual(data[0].errors.map(e=>e.status),[404,503,404]);
    assert.doesNotMatch(JSON.stringify(data),/private response body/);
    // Keep the system clipboard untouched. Only an explicit click reveals values.
    await page.evaluate(()=>{
      window.copied=[];
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
        writeText:async text=>{window.copied.push(text);}
      }});
    });
    assert.equal(await page.innerText('#page'),new URL(url).origin+'/shop/catalog?token=…');
    await page.click('#copyPage');
    await page.waitForFunction(()=>window.copied.length===1);
    await page.locator('#httpEntries .copyUrl').first().click();
    await page.waitForFunction(()=>window.copied.length===2);
    assert.deepEqual(await page.evaluate(()=>window.copied),[url,new URL(url).origin+'/api/items?id=secret']);
    assert.doesNotMatch(await page.innerHTML('#detail'),/secret|hideMe/);
    await page.selectOption('#loadFilter','4');
    await page.waitForFunction(()=>document.querySelectorAll('.httpEntry').length===2);
    await page.selectOption('#loadFilter','5');
    await page.waitForFunction(()=>document.querySelectorAll('.httpEntry').length===1);
    assert.match(await page.innerText('#httpEntries'),/503/);
    await page.click('#httpEntries .copyUrl');
    await page.waitForFunction(()=>window.copied.length===3);
    assert.equal(await page.evaluate(()=>window.copied[2]),new URL(url).origin+'/api/items?id=other');
    const downloadCsv=async()=>{
      const event=page.waitForEvent('download');
      await page.click('#exportCsv');
      const download=await event;
      assert.match(download.suggestedFilename(),/^request-lens-.*\.csv$/);
      return fs.readFileSync(await download.path(),'utf8');
    };
    const failures=await downloadCsv();
    assert.ok(failures.startsWith('\uFEFF"load_id"'));
    assert.equal(failures.trim().split('\r\n').length,2);
    assert.ok(failures.includes('"token=hideMe","200"'));
    assert.ok(failures.includes('"id=other","503"'));
    assert.doesNotMatch(failures,/id=secret|password/);
    assert.equal(await page.locator('#groups details').count(),0);
    assert.equal(await page.locator('.row .http4').count(),0);
    await page.fill('#search','api/user');
    await page.waitForSelector('#empty');
    assert.ok(await page.isDisabled('#exportCsv'));
    await page.fill('#search','');
    await page.selectOption('#loadFilter','duplicates');
    await page.waitForFunction(()=>document.querySelectorAll('.httpEntry').length===2 &&
      document.querySelectorAll('#groups details').length===3);
    const duplicates=await downloadCsv();
    assert.equal(duplicates.trim().split('\r\n').length,8);
    assert.equal(duplicates.match(/"id=secret","404"/g).length,2);
    const successful=duplicates.trim().split('\r\n').filter(line=>line.includes('"200","Fetch / XHR"'));
    assert.equal(successful.length,5);
    for (const line of successful) {
      const [responseTime,duration]=line.slice(1,-1).split('","').slice(-2);
      assert.ok(Number.isFinite(Date.parse(responseTime)));
      assert.match(duration,/^\d+$/);
    }
    assert.doesNotMatch(duplicates,/id=other|password/);
    await page.selectOption('#loadFilter','5');
    await page.fill('#search','404');
    await page.waitForSelector('#empty');
    await page.click('#resetFilters');
    await page.waitForSelector('#detail');
    assert.equal(await page.inputValue('#loadFilter'),'');
    await site.reload();
    await site.waitForFunction(()=>document.title==='ready');
    await page.waitForTimeout(700);
    assert.deepEqual((await read()).map(row=>row.repeats),[4,4]);
    await site.goto(url.replace('/shop/catalog','/empty'));
    await page.waitForTimeout(600);
    assert.equal(await page.locator('.row').count(),3);
    await page.selectOption('#loadFilter','duplicates:5');
    await page.waitForFunction(()=>document.querySelectorAll('.row').length===2 &&
      document.querySelectorAll('.httpEntry').length===1);
    await page.selectOption('#loadFilter','duplicates');
    await page.waitForFunction(()=>document.querySelectorAll('.row').length===2);
    await page.fill('#search','nohits');
    await page.waitForSelector('#empty');
    await page.fill('#search','api/user');
    await page.waitForSelector('#detail');
    assert.equal(await page.locator('#groups details').count(),1);
    assert.equal(await page.locator('.httpEntry').count(),0);
    const userCalls=await downloadCsv();
    assert.equal(userCalls.trim().split('\r\n').length,7);
    assert.doesNotMatch(userCalls,/api\/order|api\/items/);
    await page.click('#remove');
    await page.waitForFunction(()=>document.querySelectorAll('.row').length===1);
    await page.click('#clear');
    await page.waitForSelector('#empty');
    assert.equal((await read()).length,0);
    await page.selectOption('#loadFilter','');
    await page.fill('#search','');
    // Include both minute boundaries and cross the first page of history.
    const bounds=await page.evaluate(async()=>{
      const {save}=await import('./database.js');
      const {localMinute}=await import('./core.js');
      const yesterday=new Date();
      yesterday.setDate(yesterday.getDate()-1);
      const minute=yesterday.setHours(13,42,0,0);
      for (const delta of [-1,...Array.from({length:50},(_,i)=>i),59999.5,60000]) {
        const start=minute+delta;
        await save({id:'fixture-'+delta, page:'https://test.invalid/', start, end:start,
          total:0, repeats:0, groups:[], errors:[]});
      }
      return {minute:localMinute(minute),before:localMinute(minute-60000),future:localMinute(Date.now()+86400000)};
    });
    await page.fill('#search','test.invalid');
    await page.click('[data-period="today"]');
    await page.waitForSelector('#empty');
    assert.ok(await page.isDisabled('#exportCsv'));
    await page.click('[data-period="yesterday"]');
    await page.waitForSelector('#pager');
    assert.equal(await page.locator('.row').count(),50);
    assert.equal((await downloadCsv()).trim().split('\r\n').length,54);
    assert.equal(await page.inputValue('#search'),'test.invalid');
    assert.equal(await page.inputValue('#from'),bounds.minute.slice(0,10)+'T00:00');
    assert.equal(await page.inputValue('#to'),bounds.minute.slice(0,10)+'T23:59');
    await page.click('[data-period="all"]');
    assert.equal(await page.inputValue('#from'),'');
    assert.equal(await page.inputValue('#search'),'test.invalid');
    await page.fill('#from',bounds.future);
    await page.waitForSelector('#rangeError');
    assert.ok(await page.locator('#from').evaluate(input=>input.validity.rangeOverflow));
    assert.ok(await page.isDisabled('#exportCsv'));
    await page.fill('#from',bounds.minute);
    await page.fill('#to',bounds.minute);
    assert.equal(await page.locator('[data-period][aria-pressed=true]').count(),0);
    await page.waitForSelector('#pager');
    await page.click('#next');
    await page.waitForFunction(()=>document.querySelectorAll('.row').length===1);
    const period=await downloadCsv();
    assert.equal(period.trim().split('\r\n').length,52);
    assert.ok(period.includes('"fixture-0"') && period.includes('"fixture-59999.5"'));
    assert.doesNotMatch(period,/fixture--1|fixture-60000/);
    await page.fill('#to',bounds.before);
    await page.waitForSelector('#rangeError');
    assert.ok(await page.isDisabled('#exportCsv'));
    await page.click('#resetFilters');
    await page.waitForSelector('#pager');
    await page.click('#clear');
    await page.waitForSelector('#empty');
    await site.goto(url);
    await site.waitForFunction(()=>document.title==='ready');
    await page.waitForFunction(()=>document.querySelector('#total').textContent==='9' &&
      !document.querySelector('#detail').hidden);
    const [original]=await read();
    await site.evaluate(()=>{
      history.replaceState(null,'','?from=left&page=0&sort=new');
      history.pushState(null,'','?from=left&page=1&sort=new');
    });
    await page.waitForFunction(()=>document.querySelector('#page').textContent.endsWith('?from=…&page=…&sort=…'));
    const updated=await read();
    assert.equal(updated.length,1);
    assert.equal(updated[0].id,original.id);
    assert.equal(updated[0].start,original.start);
    assert.equal(updated[0].end,original.end);
    assert.equal(updated[0].total,9);
    assert.equal(updated[0].repeats,4);
    assert.deepEqual(updated[0].errors.map(e=>e.status),[404,503,404]);
    await site.evaluate(()=>fetch('/slow').then(r=>r.text()));
    await page.waitForFunction(()=>document.querySelector('#httpEntries').textContent.includes('504'));
    await site.evaluate(()=>fetch('/api/user').then(r=>r.text()));
    const live=await page.evaluate(async () => {
      const tabs=await chrome.tabs.query({});
      const tab=tabs.find(t=>t.url?.startsWith('http://127.0.0.1:'));
      return (await chrome.runtime.sendMessage({type:'live',tab:tab.id})).data;
    });
    assert.equal(live.total,10);
    assert.deepEqual(live.requestTypes.fetch,{total:10,cached:0});
    assert.deepEqual(live.errors.map(e=>e.status),[404,503,404,504]);
    assert.equal(live.repeats,4);
    await site.evaluate(()=>history.replaceState(null,'','?from=left&page=2&sort=new'));
    await page.waitForTimeout(500);
    assert.equal((await read()).length,1);
    await page.screenshot({path:resolve(os.tmpdir(),'lens-complete.png')});
    await site.evaluate(async()=>{
      await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
    });
    const base=new URL(url).origin;
    for (const [i,path] of ['/offline','/offline','/redirect'].entries()) {
      await site.goto(base+path);
      await site.waitForFunction(()=>document.title==='ready');
      await page.waitForTimeout(650);
      const rows=await read();
      console.log(path,rows.map(r=>[r.page,r.total,r.repeats]));
      assert.equal(rows.length,2+i);
      assert.equal(rows[0].page,base+'/offline');
      assert.equal(rows[0].total,2);
      assert.equal(rows[0].repeats,1);
      assert.equal(await page.innerText('#page'),base+'/offline');
    }
    await page.click('#clear');
    await page.waitForSelector('#empty');
    await site.goto(url);
    await site.waitForFunction(()=>document.title==='ready');
    await page.waitForTimeout(700);
    const ms=await page.evaluate(async () => {
      const db=await import('./database.js');
      const now=Date.now();
      const scheduled=new Date(now+70000);
      scheduled.setSeconds(0,0);
      await db.save({id:'expired', start:now-86400000*8, page:'http://127.0.0.1/old',
        groups:[],total:0,repeats:0,end:now-86400000*8});
      const {config}=await chrome.storage.local.get('config');
      config.time=scheduled.toTimeString().slice(0,5);
      const saved=await chrome.runtime.sendMessage({type:'configure',config});
      if (saved.error) throw Error(saved.error);
      const alarm=await chrome.alarms.get('history-cleanup');
      if (alarm.scheduledTime!==+scheduled) throw Error('Wrong scheduled time');
      return +scheduled-now;
    });
    console.log('Scheduled cleanup in',ms,'ms');
    assert.equal((await read()).length,2);
    await page.waitForTimeout(ms+1500);
    for(let i=0;i<15 && (await read()).length>1;i++) await page.waitForTimeout(1000);
    console.log('After alarm',await page.evaluate(async()=>[Date.now(),await chrome.alarms.get('history-cleanup'),await chrome.storage.local.get('due')]), (await read()).map(row=>row.id));
    assert.equal((await read()).length,1);
    const off=await page.evaluate(async()=>{
      const {config}=await chrome.storage.local.get('config');
      await chrome.runtime.sendMessage({type:'configure',config:{...config, retention:-1, enabled:false}});
      return !(await chrome.alarms.get('history-cleanup'));
    });
    assert.equal(off,true);
    await site.reload();
    await site.waitForFunction(()=>document.title==='ready');
    await page.waitForTimeout(650);
    assert.equal((await read()).length,1);
    console.log('PASS including alarm, retention, pause and capture window');
  } finally {await context.close()}
})().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>server.close());
