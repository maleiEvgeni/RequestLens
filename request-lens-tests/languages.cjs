const {chromium} = require('playwright');
const {resolve} = require('node:path');
const {tmpdir} = require('node:os');
const assert = require('node:assert/strict');

(async()=>{
  const context = await chromium.launchPersistentContext('', {
    channel:'chrome', headless:true, args:['--enable-unsafe-extension-debugging'],
    ignoreDefaultArgs:['--disable-extensions']
  });
  try {
    const cdp=await context.browser().newBrowserCDPSession();
    const {id}=await cdp.send('Extensions.loadUnpacked',{path:resolve(__dirname,'../request-lens')});
    const origin='chrome-extension://'+id+'/';
    const page=await context.newPage();
    const popup=await context.newPage();
    const errors=[];
    for (const tab of [page,popup]) {
      tab.setDefaultTimeout(6000);
      tab.on('pageerror',e=>errors.push(e.message));
    }
    await popup.setViewportSize({width:374,height:600});
    await page.setViewportSize({width:1120,height:800});
    await popup.goto(origin+'popup.html');
    await page.goto(origin+'history.html');
    await page.waitForSelector('#start');
    const ui=await page.evaluate(()=>chrome.i18n.getUILanguage());
    const {languages,resolveLanguage}=await import('../request-lens/locales.js');
    const initial=resolveLanguage('auto',ui);
    console.log('Chrome',ui,await page.title());
    await page.evaluate(async()=>{
      const {save}=await import('./database.js');
      await save({id:'demo',page:'https://example.com/products',total:11,repeats:2,start:Date.now()-19000,
        end:Date.now()-4000,apiOnly:false,skipped:1,groups:[{method:'GET',type:'Fetch / XHR',url:'https://example.com/api/items',count:3,signature:'0000aaaa',times:[20,51,74]}]});
    });
    await page.reload();
    await page.waitForSelector('summary');
    await page.click('summary');
    for (const choice of [...Object.keys(languages),'auto']) {
      const expected=choice==='auto'?initial:choice;
      const messages=require('../request-lens/_locales/'+expected+'/messages.json');
      await page.click('#settings');
      await page.selectOption('#language',choice);
      await page.click('[type=submit]');
      await page.waitForSelector('dialog[open]',{state:'hidden'});
      await page.waitForFunction(text=>document.querySelector('h1').textContent===text,messages.history.message);
      await popup.waitForFunction(text=>document.querySelector('#history').textContent===text,messages.history.message);
      await page.waitForFunction(text=>document.querySelector('#note').textContent.includes(text),messages.note.message);
      if(choice==='pl'){
        await page.reload();
        await page.waitForSelector('summary');
        assert.equal(await page.innerText('h1'),messages.history.message);
        await page.click('summary');
      }
      assert.equal(await page.innerText('#repeats'),'2');
      assert.equal(await popup.innerText('#run'),messages.configureDomains.message);
      assert.equal(await page.locator('#search').getAttribute('placeholder'),messages.search.message);
      assert.equal(await page.locator('details[open]').count(),1);
      await page.click('#settings');
      assert.equal(await page.inputValue('#language'),choice);
      assert.ok(await page.evaluate(()=>document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth));
      assert.ok(await page.locator('#form [type=submit]').evaluate(button=>{
        const box=button.getBoundingClientRect();
        return box.bottom<=innerHeight && document.elementFromPoint(box.x+5,box.bottom-8)===button;
      }),choice);
      assert.ok(await popup.evaluate(()=>document.body.scrollWidth<=374));
      assert.ok(await popup.evaluate(()=>{
        const [history,settings]=[...document.querySelectorAll('.popupNav button')];
        return history.offsetWidth===settings.offsetWidth &&
          history.offsetHeight===settings.offsetHeight && history.offsetHeight>=38;
      }));
      assert.doesNotMatch(await page.innerText('body'),/\{\w+\}|undefined/);
      if(['ru','fr','pl','zh_TW'].includes(choice))
        await page.screenshot({path:resolve(tmpdir(),'request-lens-'+choice+'.png')});
      if(choice==='ru'){
        await page.setViewportSize({width:900,height:480});
        assert.ok(await page.evaluate(()=>{
          const fields=document.querySelector('#prefsFields');
          const save=document.querySelector('#form [type=submit]');
          const before=save.getBoundingClientRect();
          fields.scrollTop=fields.scrollHeight;
          return fields.scrollTop>0 && before.bottom<=innerHeight && before.top===save.getBoundingClientRect().top;
        }));
        await page.setViewportSize({width:1120,height:800});
        await page.fill('#domains','example.com');
        await page.click('#close');
        await page.waitForSelector('#savePrompt[open]');
        await page.click('#keepEditing');
        assert.equal(await page.inputValue('#domains'),'example.com');
        await page.fill('#domains','');
        await page.keyboard.press('Escape');
        await page.waitForSelector('dialog[open]',{state:'hidden'});
        await page.click('#settings');
        await page.fill('#domains','*');
        await page.keyboard.press('Escape');
        await page.click('#confirmSave');
        await page.waitForSelector('#formError');
        assert.equal(await page.innerText('#formError'),messages.invalidDomain.message);
        await page.click('#cancel');
        await page.click('#discardChanges');
        await page.click('#settings');
        assert.equal(await page.inputValue('#domains'),'');
        await page.selectOption('#seconds','10');
        await page.click('#close');
        await page.click('#confirmSave');
        await page.waitForSelector('dialog[open]',{state:'hidden'});
        await page.click('#settings');
        assert.equal(await page.inputValue('#seconds'),'10');
      }
      await page.click('#cancel');
      await page.waitForSelector('dialog[open]',{state:'hidden'});
      console.log(choice,await page.innerText('#cleanup'));
    }
    assert.deepEqual(errors,[]);
  } finally {await context.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
