const test = require('node:test');
const assert = require('node:assert/strict');
const {matches,parseExample} = require('./public/practice');
test('grading handles proxy errors without displaying raw HTML or JSON parser messages',async()=>{
  const {readApiResponse} = require('./public/practice');
  await assert.rejects(readApiResponse(new Response('<html>Bad gateway</html>',{status:502})),
    {message:'The request failed (HTTP 502). Please try again.'});
  await assert.rejects(readApiResponse(new Response('')),/unreadable response/);
  await assert.rejects(readApiResponse(Response.json({error:'Check model access.'},{status:403})),
    /Check model access/);
  const grade = {verdict:'alternative',explanation:'Same meaning.'};
  assert.deepEqual(await readApiResponse(Response.json(grade)),grade);
});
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
const {practicePool} = require('./public/practice');
const library = {
  lessons:[{title:'Class',body:'Chinese: 咖啡\nPinyin: kāfēi\nMeaning: coffee\n> 我喝咖啡。\n> Wǒ hē kāfēi.\n> I drink coffee.'},
           {empty:true,body:'他喝茶。\nTā hē chá.\nHe drinks tea.'}],
  grammar:[{title:'Aspect',body:'I said:\n我吃饭。\nWǒ chī fàn.\nI eat rice.\nCorrect version:\n我吃饭了。\nWǒ chī fàn le.\nI have eaten.'}]
};
test('main exercises include lesson words, grammar and lesson sentences',()=>{
  assert.deepEqual(practicePool([],library,false).map(c=>c.Mandarin),['咖啡']);
  assert.deepEqual(practicePool([],library,true).map(c=>c.sentence.zh),['我吃饭了。','我喝咖啡。']);
  const words = [{Mandarin:'咖啡',Meaning:'coffee drink',Pinyin:'kāfēi'}];
  assert.deepEqual(practicePool(words,library,false).map(c=>c.Meaning),['coffee drink']);
});
test('due reviews stay first and new cards rotate across sources',()=>{
  const cards = ['a','b','c','d','e'].map(key=>({key}));
  cards[2].source={kind:'grammar'};
  cards[3].source={kind:'lessons'};
  assert.deepEqual(planRound(cards,{e:{due:1}},2).map(c=>c.key),['e','a','c','d','b']);
});
const {generationPool} = require('./public/practice');
test('an empty Notion library never offers built-in cards or AI targets',()=>{
  const empty = {grammar:[],lessons:[{empty:true,body:'Unused template'}]};
  assert.deepEqual(practicePool([],empty,false),[]);
  assert.deepEqual(practicePool([],empty,true),[]);
  assert.deepEqual(generationPool([],empty),[]);
});
test('untranslated Notion material can seed new exercises without an example',()=>{
  const rows = [{Mandarin:'茶',Meaning:'tea'}];
  const notes = {grammar:[{id:'one',title:'Aspect',body:'Verb + 了'}]};
  assert.deepEqual(practicePool(rows,notes,true),[]);
  assert.equal(generationPool(rows,notes).length,2);
});
test('cached sentences join phrase and listening rounds without changing words or review keys',()=>{
  const {practicePool,reviewKey} = require('./public/practice');
  const card = {source:{kind:'grammar',id:'g'},sentence:{zh:'我喝了茶。',py:'Wǒ hē le chá.',en:'I drank tea.'}};
  const pool = practicePool([], {grammar:[],lessons:[]}, true, [card,card]);
  assert.equal(pool.length,1);
  assert.ok(pool[0].cached);
  assert.equal(reviewKey(pool[0],true,false,false),reviewKey(card,true,false,false));
  assert.equal(practicePool([], {grammar:[],lessons:[]}, false, [card]).length,0);
});
test('streak counts local dates across years, giving today until midnight',()=>{
  const {currentStreak,localDay,scoreDay} = require('./public/practice');
  const dates = new Set(['2026-12-29','2026-12-31','2027-01-01']);
  assert.equal(currentStreak(dates,new Date(2027,0,1)),2);
  assert.equal(currentStreak(dates,new Date(2027,0,2,23,59)),2);
  assert.equal(currentStreak(dates,new Date(2027,0,3)),0);
  assert.equal(localDay(new Date(2027,0,1,0,1)),'2027-01-01');
  assert.equal(scoreDay('31/12/2026 · Listening',new Intl.DateTimeFormat('en-GB')),'2026-12-31');
  assert.equal(scoreDay('12/31/2026 · Listening',new Intl.DateTimeFormat('en-US')),'2026-12-31');
  assert.equal(scoreDay('old score'),undefined);
});
