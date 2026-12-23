'use strict';
const $ = id => document.getElementById(id);
const scene = document.querySelector('.scene');
const form = document.querySelector('form');
const dialog = document.querySelector('dialog');
let sourceName = 'Notion';
let rows = [], deck = [], misses = [], index = 0, phrase = false, reverse = false;
let listening = false, previousDirection = false, plays = 0, repeats = 0;
let state = 'idle', correct = false;
let connected = false, revision = 0;
const historyKey = 'bye-sessions-v1';

const scheduleKey = 'bye-reviews-v1';
let schedule = {};
let persistent = true;
try {
  schedule = JSON.parse(localStorage.getItem(scheduleKey)) || {};
} catch { persistent = false; }

function showSchedule() {
  const now = Date.now();
  const next = nextReview(schedule[deck[index].key], correct, now);
  const date = new Date(next.due);
  const when = next.level === 0 ? 'in 10 minutes' :
    date.toLocaleString(undefined, {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  $('scheduled').textContent = 'Next review · ' + when;
}

function notice(title, message, action) {
  $('title').textContent = title;
  $('message').textContent = message;
  $('cancel').hidden = !action;
  $('confirm').textContent = action ? 'Continue' : 'Close';
  $('confirm').onclick = () => { dialog.close(); action?.(); };
  dialog.showModal();
}
$('cancel').onclick = () => dialog.close();
function change(action) {
  if (state !== 'done' && (index || state === 'review' || $('answer').value))
    notice('Start a new session?', 'This will discard your unfinished round.', action);
  else action();
}
function start(retry) {
  stopAudio();
  repeats = 0;
  const pool = retry || rows.map(r => ({...r, sentence:parseExample(r.example || '')}))
    .filter(r => !phrase || r.sentence);
  if (!pool.length) {
    state = 'idle';
    $('library').click();
    $('status').textContent = 'No usable entries. Refresh the vocabulary from Notion.';
    return;
  }
  for (let i=pool.length-1;i>0;i--) {
    const j = Math.floor(Math.random()*(i+1));
    [pool[i],pool[j]] = [pool[j],pool[i]];
  }
  for (const card of pool) card.key ??= reviewKey(card, phrase, reverse, listening);
  const unique = [...new Map(pool.map(card => [card.key,card])).values()];
  const now = Date.now();
  deck = retry ? unique : planRound(unique, schedule, now);
  const dueCount = deck.filter(card => schedule[card.key]?.due <= now).length;
  const newCount = deck.filter(card => !schedule[card.key]).length;
  $('mix').textContent = retry ? 'Mistake review' : dueCount || newCount ?
    [dueCount && dueCount + ' due', newCount && newCount + ' new'].filter(Boolean).join(' · ') :
    'All caught up · Extra practice';
  index = 0;
  misses = [];
  $('words').classList.toggle('selected',!phrase);
  $('phrases').classList.toggle('selected',phrase && !listening);
  $('listen').classList.toggle('selected',listening);
  $('direction').hidden = listening;
  $('voice').hidden = !listening;
  if (listening) updateVoices();
  $('from').textContent = reverse ? 'English' : 'Mandarin';
  $('to').textContent = reverse ? 'Mandarin' : 'English';
  $('source').textContent = sourceName + ' · ' + pool.length + (retry ? ' to review' : phrase ? ' phrases' : ' words');
  render();
}
function progress() {
  $('counter').textContent = Math.min(index+1,deck.length) + ' / ' + deck.length;
  $('steps').replaceChildren(...deck.map((r,i)=>{
    const step = document.createElement('i');
    if(i <= index) step.className = 'filled';
    return step;
  }));
}
function current() {
  const r = deck[index];
  return phrase ? r.sentence : {zh:r.Mandarin, en:r.Meaning, py:r.Pinyin};
}
function render() {
  revision++;
  $('generate').disabled = false;
  $('generate').textContent = 'Generate sentences';
  $('generate').hidden = !phrase || index !== 0 || !connected;
  progress();
  const c = current();
  state = 'asking';
  $('summary').hidden = $('feedback').hidden = true;
  scene.hidden = form.hidden = $('keys').hidden = false;
  plays = 0;
  $('player').hidden = !listening;
  $('prompt').hidden = listening;
  $('play').querySelector('span').textContent = 'Play';
  $('audioStatus').textContent = '';
  $('instruction').textContent = listening ? 'Listen and translate into English' : 'Translate into ' + $('to').textContent;
  $('prompt').textContent = listening ? '' : reverse ? c.en : c.zh;
  $('prompt').lang = reverse ? 'en' : 'zh-CN';
  $('prompt').className = phrase || reverse || c.zh.length > 4 ? 'long' : '';
  $('hint').hidden = listening || reverse || !c.py;
  $('hint').textContent = 'Show pinyin';
  $('answer').placeholder = 'Type your answer in ' + $('to').textContent + '…';
  $('answer').value = '';
  $('check').disabled = true;
}
$('hint').onclick = () => { $('hint').textContent = current().py; };
$('answer').oninput = () => { $('check').disabled = !$('answer').value.trim(); };
form.onsubmit = event => {
  event.preventDefault();
  if ($('answer').value.trim()) review(false);
};
$('reveal').onclick = () => review(true);
function review(skipped) {
  if (state !== 'asking') return;
  stopAudio();
  state = 'review';
  revision++;
  $('generate').hidden = true;
  $('explanation').textContent = '';
  $('override').hidden = true;
  $('next').disabled = false;
  $('scheduled').hidden = false;
  $('replay').hidden = !listening;
  repeats += Math.max(0, plays - 1);
  const c = current();
  const answer = $('answer').value.trim();
  correct = !skipped && matches(answer,reverse ? c.zh : c.en,phrase,reverse);
  form.hidden = scene.hidden = $('keys').hidden = true;
  $('feedback').hidden = false;
  $('verdict').textContent = skipped ? 'Answer revealed' : correct ? 'Correct!' : 'Different from the reference';
  $('response').textContent = skipped ? '' : 'Your answer: ' + answer;
  $('term').textContent = c.zh;
  $('reading').textContent = c.py;
  $('meaning').textContent = c.en;
  const s = deck[index].sentence;
  $('example').textContent = listening ? [deck[index].Mandarin, deck[index].Pinyin, deck[index].Meaning].join(' · ') : phrase ? '' : s ? [s.zh,s.py,s.en].filter(Boolean).join('\n') : deck[index].example;
  $('accept').hidden = skipped || correct;
  $('next').textContent = index+1 === deck.length ? 'See results' : 'Next →';
  showSchedule();
  if (!skipped && !correct && connected && $('evaluate').checked && $('model').value) {
    gradeAnswer(c,answer,revision);
  } else {
    if (!skipped && !correct && connected && $('evaluate').checked)
      $('explanation').textContent = 'Reference only · Check model availability in AI practice.';
    $('next').focus({preventScroll:true});
  }
}
$('accept').onclick = () => {
  correct = true;
  $('verdict').textContent = 'Marked correct';
  showSchedule();
  $('accept').hidden = true;
};
$('next').onclick = () => {
  if(state !== 'review' || $('next').disabled) return;
  stopAudio();
  const key = deck[index].key;
  try {
    const saved = JSON.parse(localStorage.getItem(scheduleKey));
    if (saved && persistent) schedule = saved;
  } catch { persistent = false; }
  schedule[key] = nextReview(schedule[key], correct, Date.now());
  try {
    localStorage.setItem(scheduleKey,JSON.stringify(schedule));
  } catch { persistent = false; }
  if (!persistent) $('mix').textContent = 'Reviews saved in memory only';
  if(!correct) misses.push(deck[index]);
  if(++index < deck.length) {
    render();
    $('answer').focus({preventScroll:true});
    return;
  }
  state = 'done';
  $('feedback').hidden = true;
  $('summary').hidden = false;
  $('score').textContent = (deck.length-misses.length) + ' / ' + deck.length + ' correct';
  $('details').textContent = misses.length ? misses.length + ' missed · Retry now or review in 10 minutes' : 'Perfect round!';
  if (!persistent) $('details').textContent += ' · Reviews saved in memory only';
  $('retry').hidden = !misses.length;
  if (listening) $('details').textContent += ' · ' + repeats + ' extra plays';
  const line = [new Date().toLocaleDateString(), listening?'Listening':phrase?'Phrases':'Vocabulary',
    reverse?'EN → ZH':'ZH → EN',$('score').textContent + (listening ? ' · ' + repeats + ' extra plays' : '')].join(' · ');
  try {
    localStorage.setItem(historyKey,JSON.stringify([line,...practiceHistory()].slice(0,30)));
  } catch { $('details').textContent += ' · History unavailable'; }
};
function practiceHistory() {
  try { return JSON.parse(localStorage.getItem(historyKey)) || []; } catch { return []; }
}
$('history').onclick = () => notice('Practice history',practiceHistory().join('\n') || 'Complete a session to see your scores here.');
$('retry').onclick = () => start([...misses]);
$('again').onclick = () => start();
$('restart').onclick = () => change(()=>start());
$('direction').onclick = () => change(()=>{reverse=!reverse; start();});
function selectMode(mode) {
  if ($(mode).classList.contains('selected')) return;
  change(() => {
    if (listening) reverse = previousDirection;
    listening = mode === 'listen';
    phrase = mode !== 'words';
    if (listening) {
      previousDirection = reverse;
      reverse = false;
    }
    start();
  });
}
for (const mode of ['words','phrases','listen']) $(mode).onclick = () => selectMode(mode);

const synth = window.speechSynthesis;
let utterance, watchdog;
function updateVoices() {
  const selector = $('voice');
  const selected = selector.value;
  const voices = mandarinVoices(synth?.getVoices() || []);
  selector.replaceChildren(new Option('Browser · Auto','browser'),
    ...voices.map(v => new Option(v.name + (v.localService ? '' : ' (online)'), v.voiceURI)));
  if ([...selector.options].some(o => o.value === selected)) selector.value = selected;
  selector.disabled = !voices.length;
}
synth?.addEventListener('voiceschanged', updateVoices);
function stopAudio() {
  clearTimeout(watchdog);
  if (utterance) {
    utterance = null;
    synth.cancel();
  }
  $('play').querySelector('span').textContent = plays ? 'Replay' : 'Play';
  $('replay').textContent = 'Replay Mandarin';
}
function play(rate) {
  if (!listening || !['asking','review'].includes(state)) return;
  stopAudio();
  const fail = () => {
    stopAudio();
    const message = 'Could not play Mandarin. Install a Mandarin speech voice on your device or try another browser.';
    if (state === 'review') notice('Playback unavailable',message);
    else $('audioStatus').textContent = message;
  };
  if (!synth || !window.SpeechSynthesisUtterance) return fail();
  const voices = mandarinVoices(synth.getVoices());
  const voice = voices.find(v => v.voiceURI === $('voice').value) || voices[0];
  const clip = new SpeechSynthesisUtterance(current().zh);
  if (voice) clip.voice = voice;
  clip.lang = voice?.lang || 'zh-CN';
  clip.rate = rate;
  utterance = clip;
  $('audioStatus').textContent = 'Loading…';
  clip.onstart = () => {
    if (utterance !== clip) return;
    clearTimeout(watchdog);
    plays++;
    $('play').querySelector('span').textContent = 'Playing…';
    $('replay').textContent = 'Playing…';
    $('audioStatus').textContent = rate === 1 ? 'Normal speed' : 'Slow playback';
  };
  clip.onend = () => {
    if (utterance !== clip) return;
    stopAudio();
    $('audioStatus').textContent = plays + (plays === 1 ? ' play' : ' plays');
  };
  clip.onerror = () => { if (utterance === clip) fail(); };
  watchdog = setTimeout(fail, 8000);
  try { synth.speak(clip); } catch { fail(); }
}
$('play').onclick = $('replay').onclick = () => play(1);
$('slow').onclick = () => play(0.75);
$('voice').onchange = () => { stopAudio(); $('audioStatus').textContent = ''; };
window.addEventListener('pagehide',stopAudio);

function list() {
  const query = normalize($('search').value);
  const items = rows.filter(r=>normalize([r.Mandarin,r.Pinyin,r.Meaning].join(' ')).includes(query));
  $('list').replaceChildren(...items.map(r=>{
    const row = document.createElement('details');
    const label = document.createElement('summary');
    label.textContent = [r.Mandarin,r.Pinyin,r.Meaning].join(' · ');
    row.append(label,r.example || '');
    return row;
  }));
  if(!items.length) $('list').textContent = 'No words found';
}
$('search').oninput = list;
function showLibrary(open) {
  if (open) { stopAudio(); $('audioStatus').textContent = ''; }
  $('study').hidden = open;
  $('catalog').hidden = !open;
  $('practice').classList.toggle('selected',!open);
  $('library').classList.toggle('selected',open);
  if(open) list();
}
$('library').onclick = ()=>showLibrary(true);
$('practice').onclick = ()=>state !== 'idle' && showLibrary(false);
async function load() {
  const response = await fetch('/deck');
  if(!response.ok) throw Error();
  const data = await response.json();
  sourceName = data.sample ? 'Sample' : 'Notion';
  rows = data.rows;
  configureAI(data.ai);
  $('sync').hidden = !data.connected;
  $('status').textContent = rows.length + (data.sample ? ' sample words. ' : ' words from Notion. ') + (data.connected ?
    'Refresh to load changes.' : 'Configure Notion on the server to enable refresh.');
  start();
  list();
}
$('sync').onclick = ()=>change(async ()=>{
  $('sync').disabled = true;
  $('status').textContent = 'Refreshing…';
  try {
    if(!(await fetch('/refresh',{method:'POST'})).ok) throw Error();
    await load();
  } catch { $('status').textContent = 'Refresh failed. Check your connection and Notion access. Your previous deck is still available.'; }
  finally { $('sync').disabled = false; }
});
async function request(path, data = {}) {
  const response = await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(data),signal:AbortSignal.timeout(75000)});
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Request failed');
  return result;
}
async function configureAI(enabled) {
  connected = enabled;
  $('login').hidden = enabled;
  $('connected').hidden = !enabled;
  $('model').replaceChildren();
  $('aiSettings').textContent = enabled ? '✦ ChatGPT settings' : '✦ AI practice';
  $('generate').hidden = !enabled || !phrase || index !== 0 || state !== 'asking';
  if (!enabled) return;
  $('aiError').textContent = 'Loading available models…';
  try {
    const models = await request('/models');
    if (!connected) return;
    if (!models.length) throw Error('No eligible models available.');
    $('model').replaceChildren(...models.map(m => new Option(m.name,m.id)));
    $('aiError').textContent = '';
  } catch (e) { $('aiError').textContent = e.message; }
}
$('aiSettings').onclick = () => {
  if (connected && !$('model').value) configureAI(true);
  $('settings').showModal();
};
$('dismiss').onclick = () => $('settings').close();
$('logout').onclick = async () => {
  try { await request('/logout'); }
  catch { notice('Check your connection','Verify app access in ChatGPT Settings → Usage.'); }
  $('settings').close();
  configureAI(false);
};
$('override').onclick = () => {
  correct = false;
  $('verdict').textContent = 'Marked incorrect';
  $('override').hidden = true;
  $('accept').hidden = false;
  showSchedule();
};
async function gradeAnswer(c,answer,turn) {
  $('verdict').textContent = 'Checking with ChatGPT…';
  $('accept').hidden = $('next').disabled = $('scheduled').hidden = true;
  try {
    const result = await request('/grade',{model:$('model').value,answer,
      mode:listening?'listening':phrase?'phrase':'word',target:$('to').textContent,
      prompt:reverse?c.en:c.zh,reference:reverse?c.zh:c.en});
    if (revision !== turn) return;
    correct = result.verdict === 'alternative';
    $('verdict').textContent = {alternative:'Correct alternative',close:'Almost correct',incorrect:'Incorrect'}[result.verdict];
    $('explanation').textContent = result.explanation;
    $('override').hidden = !correct;
  } catch (e) {
    if (revision !== turn) return;
    $('verdict').textContent = 'Different from the reference';
    $('explanation').textContent = 'Reference only · ' + e.message;
  } finally {
    if (revision === turn) {
      $('next').disabled = $('scheduled').hidden = false;
      $('accept').hidden = correct;
      showSchedule();
    }
  }
}
$('generate').onclick = () => change(async () => {
  if (!$('model').value) return $('aiSettings').click();
  const turn = ++revision;
  stopAudio();
  $('generate').disabled = true;
  $('generate').textContent = 'Generating…';
  try {
    const words = deck.map(r => ({Mandarin:r.Mandarin,Meaning:r.Meaning,original:r.sentence.zh}));
    const sentences = await request('/generate',{model:$('model').value,words});
    if (revision !== turn) return;
    deck = deck.map((r,i) => ({...r,sentence:sentences[i]}));
    $('source').textContent = 'ChatGPT · ' + deck.length + ' new phrases';
    render();
  } catch (e) {
    if (revision === turn) notice('Original round kept',e.message);
  } finally {
    $('generate').disabled = false;
    $('generate').textContent = 'Generate sentences';
  }
});
if (location.hash === '#connected') {
  try {
    if (!localStorage.getItem('bye-welcome')) {
      notice('You’re using your ChatGPT plan','Eligible AI requests use your plan or credits. You can manage usage in ChatGPT settings.');
      localStorage.setItem('bye-welcome','1');
    }
  } catch {}
} else if (location.hash === '#failed') {
  notice('Sign-in incomplete','Please try again and allow ChatGPT plan usage. Local exercises are still available.');
}
if (location.hash) window.history.replaceState(null,'','/');
load().catch(()=>notice('Could not load vocabulary','Check that server.py is running and reload this page.'));
