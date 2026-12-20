const {chromium} = require('playwright');
const {resolve} = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const profile = require('node:fs').mkdtempSync(require('node:os').tmpdir()+'/lens-restart-');
  const launch = () => chromium.launchPersistentContext(profile, {
    channel:'chrome', headless:true, args:['--enable-unsafe-extension-debugging'],
    ignoreDefaultArgs:['--disable-extensions']
  });
  let context = await launch();
  try {
    const cdp = await context.browser().newBrowserCDPSession();
    const {id} = await cdp.send('Extensions.loadUnpacked',{path:resolve(__dirname,'../request-lens')});
    const url = 'chrome-extension://' + id + '/history.html';
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForSelector('#start');
    await page.evaluate(async () => {
      const {save} = await import('./database.js');
      const {defaults} = await import('./core.js');
      const due = new Date();
      due.setHours(3,0,0,0);
      if (+due > Date.now()) due.setDate(due.getDate()-1);
      const cutoff = +due - 7*86400000;
      for(const delta of [-1000,1000]) {
        const start = cutoff + delta;
        await save({id:String(delta), start, page:'https://test.invalid/', groups:[],
          total:0, repeats:0, end:start});
      }
      await chrome.storage.local.set({config:defaults, due:+due-2*86400000});
    });
    await context.close();
    context = await launch();
    const restarted = await context.browser().newBrowserCDPSession();
    const loaded=await restarted.send('Extensions.getExtensions');
    if (!loaded.extensions.some(ext=>ext.id===id && ext.enabled)) {
      await restarted.send('Extensions.loadUnpacked',{path:resolve(__dirname,'../request-lens')});
    }
    const reopened=await context.newPage();
    await reopened.goto(url);
    await reopened.waitForSelector('.row',{timeout:10000});
    const state=await reopened.evaluate(async()=>{
      const {list}=await import('./database.js');
      const {due}=await chrome.storage.local.get('due');
      return {ids:(await list()).rows.map(r=>r.id), rescheduled:due>Date.now()};
    });
    assert.deepEqual(state,{ids:['1000'],rescheduled:true});
    console.log('PASS missed cleanup on startup',state);
  } finally {await context.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
