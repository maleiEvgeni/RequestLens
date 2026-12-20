import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {languages, resolveLanguage} from '../request-lens/locales.js';
import {defaults, validate} from '../request-lens/core.js';

const read = file => readFileSync(new URL('../request-lens/' + file, import.meta.url), 'utf8');
const catalog = lang => JSON.parse(read('_locales/' + lang + '/messages.json'));
test('Chrome locale fallback, scripts and manual choice',()=>{
  for (const [ui, expected] of Object.entries({
    'ru-RU':'ru','pl-PL':'pl','uk-UA':'uk','pt-PT':'pt_BR','pt_BR':'pt_BR','de-AT':'de',
    'zh':'zh_CN','zh-Hans':'zh_CN','zh-Hant-HK':'zh_TW','zh-TW':'zh_TW','tr-TR':'en'
  })) assert.equal(resolveLanguage('auto',ui),expected);
  assert.equal(resolveLanguage('pl','en-GB'),'pl');
  const {language, ...old} = defaults;
  assert.equal(validate(old).language,'auto');
  assert.throws(()=>validate({...defaults,language:'../outside'}));
  for (const code of Object.keys(languages)) assert.equal(validate({...defaults,language:code}).language,code);
});
test('Every translation has the same keys, substitutions and valid manifest lengths',()=>{
  const base=catalog('en');
  const tokens=str=>str.match(/\{\w+\}/g)?.sort() || [];
  for(const lang of Object.keys(languages)) {
    const data=catalog(lang);
    assert.deepEqual(Object.keys(data).sort(),Object.keys(base).sort());
    assert.ok(data.name.message.length<=75, lang);
    assert.ok(data.description.message.length<=132,lang);
    for(const [key,item] of Object.entries(data)) {
      assert.ok(item.message.trim(),lang+' '+key);
      assert.deepEqual(tokens(item.message),tokens(base[key].message),lang+' '+key);
    }
  }
  for(const file of ['popup.html','history.html','history.js','shared.js','popup.js']) {
    for(const [,key] of read(file).matchAll(/(?:data-(?:label|i18n)="|\bt\(')(\w+)/g))
      assert.ok(base[key],file+' '+key);
  }
});
