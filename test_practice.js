const test = require('node:test');
const assert = require('node:assert/strict');
const {matches,parseExample} = require('./public/practice');
test('accepts a listed meaning and normalizes punctuation',()=>{
  assert.ok(matches(' Hi! ', 'hello; hi', false, false));
  assert.ok(matches('你 好', '你好！', true, true));
  assert.ok(!matches('好', '你好！', true, true));
  assert.ok(!matches('!', '!', true, false));
});
test('separates optional pinyin from a phrase',()=>{
  assert.deepEqual(parseExample('欢迎光临！ Huānyíng guānglín! - Welcome!'),
    {zh:'欢迎光临！',py:'Huānyíng guānglín!',en:'Welcome!'});
  assert.equal(parseExample('你好。- Hello').en,'Hello');
  assert.equal(parseExample('你好！'),null);
});
test('Mandarin selection prefers local voices and skips Cantonese and English',()=>{
  const {mandarinVoices} = require('./public/practice');
  const voices = ['en-US','zh-HK','zh_CN','cmn-Hans-CN','yue-Hant-HK','zh-TW'].map(lang=>({lang,name:lang,localService:lang!=='zh_CN'}));
  assert.deepEqual(mandarinVoices(voices).map(v=>v.lang),['cmn-Hans-CN','zh-TW','zh_CN']);
});
const {nextReview, reviewKey, planRound} = require('./public/practice');
test('the five skills have independent schedules',()=>{
  const row = {Mandarin:'好', Meaning:'good', sentence:{zh:'好',en:'good'}};
  const keys = [[0,0,0],[0,1,0],[1,0,0],[1,1,0],[1,0,1]].map(flags=>reviewKey(row,...flags));
  assert.equal(new Set(keys).size,5);
});
test('a miss resets the interval and early practice cannot inflate progress',()=>{
  const first = nextReview(null,true,0);
  assert.equal(first.due,86400000);
  assert.deepEqual(nextReview(first,true,20),first);
  const second = nextReview(first,true,first.due);
  assert.equal(second.due,4*86400000);
  const missed = nextReview(second,false,second.due);
  assert.equal(missed.due,second.due + 600000);
  assert.equal(nextReview(missed,true,second.due+1).level,1);
});
test('overdue items precede new prompts, with early practice only when caught up',()=>{
  const cards = ['new','later','due','oldest'].map(key=>({key}));
  const schedule = {later:{due:30},due:{due:10},oldest:{due:5}};
  assert.deepEqual(planRound(cards,schedule,10).map(r=>r.key),['oldest','due','new']);
  assert.deepEqual(planRound(cards.slice(1),schedule,1).map(r=>r.key),['oldest','due','later']);
});
