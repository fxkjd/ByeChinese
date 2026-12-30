'use strict';
const $ = id => document.getElementById(id);
const scene = document.querySelector('.scene');
const form = document.querySelector('form');
const dialog = document.querySelector('dialog');
let canRefresh = false;
let rows = [], deck = [], misses = [], index = 0, phrase = false, reverse = false;
let listening = false, previousDirection = false, plays = 0, repeats = 0;
let state = 'idle', correct = false;
let connected = false, revision = 0;
const historyKey = 'bye-sessions-v1';

const scheduleKey = 'bye-reviews-v1';
let schedule = {}, preferences = {}, version = 0;
let pending = Promise.resolve(), saveFailed = false;

async function readStudy(path) {
  const response = await authenticatedFetch(path);
  if (!response.ok) throw Error('Could not load saved data.');
  return response.json();
}

async function restoreProgress() {
  let migration;
  try {
    const cache = localStorage.getItem('bye-cache-sync');
    const welcome = localStorage.getItem('bye-welcome');
    const reviews = localStorage.getItem(scheduleKey), history = localStorage.getItem(historyKey);
    if (cache || welcome || reviews || history) {
      const source = localStorage.getItem('bye-import') || crypto.randomUUID();
      localStorage.setItem('bye-import',source);
      const settings = {};
      if (cache) settings.cacheOnSync = cache !== 'off';
      if (welcome) settings.welcome = true;
      migration = {action:'import',source,settings,schedule:JSON.parse(reviews || '{}'),
        scores:JSON.parse(history || '[]')};
    }
  } catch { $('saveStatus').textContent = 'Could not read older browser data.'; }
  const data = migration ? await request('/progress',migration) : await readStudy('/progress');
  if (migration) {
    for (const key of [scheduleKey,historyKey,'bye-cache-sync','bye-welcome','bye-import'])
      localStorage.removeItem(key);
  }
  ({schedule,version,settings:preferences} = data);
  updateActivity(data);
  ({phrase = false,reverse = false,listening = false,previousDirection = false} = preferences);
  for (const key of ['evaluate','cacheOnSync']) $(key).checked = preferences[key] ?? true;
  return data.round;
}

function persist(change) {
  if (saveFailed) return;
  $('saveStatus').textContent = 'Saving…';
  const task = pending.then(async () => {
    if (saveFailed) return;
    if (change.action !== 'settings') change.version = version;
    const data = await request('/progress',change);
    if (change.action !== 'settings') version = data.version;
    updateActivity(data);
    if (pending === task) {
      schedule = data.schedule;
      $('saveStatus').textContent = '';
    }
  }).catch(error => {
    saveFailed = true;
    $('saveStatus').textContent = 'Progress not saved. ' + error.message + ' Reload before continuing.';
    for (const control of $('study').querySelectorAll('button,input,select')) {
      if (!control.closest('#endSession')) control.disabled = true;
    }
  });
  pending = task;
}

function preference(name,value) {
  preferences[name] = value;
  persist({action:'settings',values:{[name]:value}});
}

function checkpoint(review = null) {
  const mode = {phrase,reverse,listening,previousDirection};
  const round = index < deck.length ? {deck,index,misses:[...misses],repeats,
    source:$('source').textContent,mix:$('mix').textContent} : null;
  persist({action:review ? 'review' : 'round',mode,round,...review});
}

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
function shuffle(pool) {
  for (let i=pool.length-1;i>0;i--) {
    const j = Math.floor(Math.random()*(i+1));
    [pool[i],pool[j]] = [pool[j],pool[i]];
  }
}
function start(retry, restoring = false) {
  stopAudio();
  repeats = 0;
  const pool = retry || practicePool(rows,library,phrase,cachedCards);
  $('words').classList.toggle('selected',!phrase);
  $('phrases').classList.toggle('selected',phrase && !listening);
  $('listen').classList.toggle('selected',listening);
  $('direction').hidden = listening;
  $('voice').hidden = $('conversation').hidden = !listening;
  updateVoices();
  $('from').textContent = reverse ? 'English' : 'Mandarin';
  $('to').textContent = reverse ? 'Mandarin' : 'English';
  $('empty').hidden = !!pool.length;
  document.querySelector('.progress').hidden = !pool.length;
  if (!pool.length) {
    revision++;
    state = 'idle';
    deck = [];
    index = 0;
    misses = [];
    $('answer').value = '';
    scene.hidden = form.hidden = $('feedback').hidden = $('summary').hidden = true;
    $('keys').hidden = $('preparing').hidden = $('generate').hidden = true;
    $('source').textContent = $('mix').textContent = '';
    const material = generationPool(rows,library).length > 0;
    $('emptyTitle').textContent = !material ? 'Start with your Notion notes' :
      phrase ? 'No translated examples yet' : 'No vocabulary cards yet';
    $('emptyHint').textContent = !material ?
      (canRefresh ? 'Open Library and refresh from Notion to start practicing.' :
        'Configure a Notion connection and at least one source on the server, then refresh your Library.') :
      phrase ? 'Generate sentences from your synced words and notes with ChatGPT, or add translated examples in Notion.' :
        'Try Phrases or Listening, or add vocabulary in Notion and refresh your Library.';
    $('createRound').hidden = !material || !phrase;
    if (!restoring) checkpoint();
    return;
  }
  if (!restoring) shuffle(pool);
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
  $('source').textContent = retry ? 'Mistake review' : 'Notion' +
    ' · ' + pool.length + (phrase ? ' phrases' : ' words');
  const generated = deck.filter(card => card.cached).length;
  if (!retry && generated) $('mix').textContent += ' · ' + generated + ' AI';
  render();
  if (!restoring) checkpoint();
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
  $('preparing').hidden = true;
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
  $('pronounce').hidden = listening || reverse;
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
function showVerdict(label, outcome = 'other') {
  $('verdict').textContent = label;
  $('verdict').dataset.outcome = outcome;
}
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
  if (listening) repeats += Math.max(0, plays - 1);
  const c = current();
  const answer = $('answer').value.trim();
  correct = !skipped && matches(answer,reverse ? c.zh : c.en,phrase,reverse);
  form.hidden = scene.hidden = $('keys').hidden = true;
  $('feedback').hidden = false;
  if (skipped) showVerdict('Answer revealed');
  else if (correct) showVerdict('Correct!', 'correct');
  else showVerdict('Different from the reference');
  $('response').textContent = skipped ? '' : 'Your answer: ' + answer;
  $('term').textContent = c.zh;
  $('reading').textContent = c.py;
  $('meaning').textContent = c.en;
  const card = deck[index];
  const s = card.sentence;
  const example = !phrase && s ? [s.zh,s.py,s.en].filter(Boolean).join('\n') :
    listening && card.Mandarin && card.Pinyin ? [card.Mandarin,card.Pinyin,card.Meaning].join(' · ') :
    !phrase ? card.example : '';
  $('example').textContent = [example,s?.focus,s?.sourceTitle || card.source?.title].filter(Boolean).join('\n');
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
  if ($('explanation').querySelector('button')) $('explanation').replaceChildren();
  correct = true;
  showVerdict('Marked correct', 'correct');
  showSchedule();
  $('accept').hidden = true;
};
$('next').onclick = () => {
  if(state !== 'review' || $('next').disabled) return;
  stopAudio();
  const key = deck[index].key;
  schedule[key] = nextReview(schedule[key], correct, Date.now());
  if(!correct) misses.push(deck[index]);
  if(++index < deck.length) {
    checkpoint({key,correct});
    render();
    $('answer').focus({preventScroll:true});
    return;
  }
  state = 'done';
  $('feedback').hidden = true;
  $('summary').hidden = false;
  $('score').textContent = (deck.length-misses.length) + ' / ' + deck.length + ' correct';
  $('details').textContent = misses.length ? misses.length + ' missed · Retry now or review in 10 minutes' : 'Perfect round!';
  $('retry').hidden = !misses.length;
  if (listening) $('details').textContent += ' · ' + repeats + ' extra plays';
  const line = [new Date().toLocaleDateString(), (listening?'Listening':phrase?'Phrases':'Vocabulary'),
    reverse?'EN → ZH':'ZH → EN',$('score').textContent + (listening ? ' · ' + repeats + ' extra plays' : '')].join(' · ');
  checkpoint({key,correct,...completion(line)});
};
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
  const selected = preferences.voice || selector.value;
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
  $('pronounce').querySelector('span').textContent = 'Play';
  $('replay').textContent = listening ? 'Replay Mandarin' : 'Play Mandarin';
}
function speechVoices() {
  const available = mandarinVoices(synth?.getVoices() || []);
  const first = available.find(v => v.voiceURI === $('voice').value) || available[0];
  return [first, available.find(v => v.voiceURI !== first.voiceURI) || first];
}
function speak(text,rate,voice,onStart,onEnd,fail) {
  if (!synth || !window.SpeechSynthesisUtterance) return fail();
  const clip = new SpeechSynthesisUtterance(text);
  if (voice) clip.voice = voice;
  clip.lang = voice?.lang || 'zh-CN';
  clip.rate = rate;
  utterance = clip;
  clip.onstart = () => {
    if (utterance !== clip) return;
    clearTimeout(watchdog);
    onStart();
  };
  clip.onend = () => {
    if (utterance !== clip) return;
    clearTimeout(watchdog);
    utterance = null;
    onEnd();
  };
  clip.onerror = () => { if (utterance === clip) fail(); };
  watchdog = setTimeout(fail, 8000);
  try { synth.speak(clip); } catch { fail(); }
}
function play(rate) {
  if (!['asking','review'].includes(state) || (state === 'asking' && reverse)) return;
  stopAudio();
  const fail = () => {
    stopAudio();
    const message = 'Could not play Mandarin. Install a Mandarin speech voice on your device or try another browser.';
    if (!listening || state === 'review') notice('Playback unavailable',message);
    else $('audioStatus').textContent = message;
  };
  $('pronounce').querySelector('span').textContent = 'Loading…';
  $('audioStatus').textContent = 'Loading…';
  speak(current().zh,rate,speechVoices()[0],() => {
    if (listening) plays++;
    $('pronounce').querySelector('span').textContent = 'Playing…';
    $('play').querySelector('span').textContent = 'Playing…';
    $('replay').textContent = 'Playing…';
    $('audioStatus').textContent = rate === 1 ? 'Normal speed' : 'Slow playback';
  },() => {
    stopAudio();
    $('audioStatus').textContent = plays + (plays === 1 ? ' play' : ' plays');
  },fail);
}
$('play').onclick = $('pronounce').onclick = $('replay').onclick = () => play(1);
$('slow').onclick = () => play(0.75);
$('voice').onchange = () => { preference('voice',$('voice').value); stopAudio(); $('audioStatus').textContent = ''; };
window.addEventListener('pagehide',stopAudio);

let library = {grammar:[], lessons:[]}, section = 'words';
const tabs = document.querySelectorAll('#sections button');
for (const tab of tabs) tab.onclick = () => {
  section = tab.dataset.section;
  for (const button of tabs) button.classList.toggle('selected',button === tab);
  $('search').value = '';
  list();
};
function noteRow(note) {
  const row = document.createElement('details');
  const label = document.createElement('summary');
  label.textContent = [note.title,note.empty ? 'Awaiting notes' : note.takeaway].filter(Boolean).join(' · ');
  const info = document.createElement('small');
  info.textContent = [note.date,...(note.topics || []),note.status,
    note.partial && 'Some blocks are unavailable'].filter(Boolean).join(' · ');
  const body = document.createElement('div');
  body.className = 'noteBody';
  body.textContent = note.empty ? 'Add notes in Notion and refresh to enable practice.' : note.body || 'No text on this page';
  row.append(label,info,body);
  return row;
}
function list() {
  const query = normalize($('search').value);
  const words = section === 'words';
  $('search').placeholder = words ? 'Search Mandarin, pinyin or English' : 'Search titles and notes';
  if (!words) {
    const items = library[section].filter(n => normalize([n.title,n.takeaway,n.date,
      n.status,...(n.topics || []),n.body].join(' ')).includes(query));
    $('list').replaceChildren(...items.map(noteRow));
    if (!items.length) $('list').textContent = library[section].length ? 'No matching notes' :
      'No notes yet. Configure this source and grant your Notion connection read access, then refresh.';
    return;
  }
  const items = rows.filter(r=>normalize([r.Mandarin,r.Pinyin,r.Meaning,r.example].join(' ')).includes(query));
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
function showPage(name) {
  if (name !== 'practice') { stopAudio(); $('audioStatus').textContent = ''; }
  for (const [tab,page] of Object.entries({practice:'study',library:'catalog',analyzer:'analysis'})) {
    $(page).hidden = tab !== name;
    $(tab).classList.toggle('selected',tab === name);
  }
  document.title = 'ByeChinese · ' + $(name).textContent;
  if (name === 'library') list();
  if (name === 'analyzer') $('phraseText').focus();
}
for (const tab of ['practice','library','analyzer']) $(tab).onclick = () => showPage(tab);
$('openLibrary').onclick = ()=>showPage('library');
$('createRound').onclick = () => generateRound();
async function authenticatedFetch(path, options) {
  const response = await fetch(path, options);
  if (response.status === 401) {
    location.replace('/');
    throw Error('Session expired');
  }
  return response;
}
function checkSession() {
  if (!document.hidden) authenticatedFetch('/session').catch(() => {});
}
setInterval(checkSession, 60000);
document.addEventListener('visibilitychange', checkSession);
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
const sessions = typeof BroadcastChannel === 'function' ? new BroadcastChannel('bye-session') : null;
if (sessions) sessions.onmessage = () => location.reload();
$('endSession').onsubmit = async event => {
  event.preventDefault();
  await pending;
  await authenticatedFetch('/session/end',{method:'POST'});
  sessions?.postMessage('signed-out');
  location.replace('/');
};
let cachedCards = [], cacheTimer;
for (const key of ['cacheOnSync','evaluate']) $(key).onchange = () => preference(key,$(key).checked);
$('model').onchange = () => preference('model',$('model').value);
function updateCache(cache) {
  clearTimeout(cacheTimer);
  cacheTimer = null;
  cachedCards = cache.cards;
  const building = cache.state === 'building';
  $('sync').disabled = building;
  const count = cachedCards.length;
  const pending = Math.ceil((cache.total-count)/10);
  $('cacheEstimate').textContent = pending && !building ?
    'About ' + pending + ' request' + (pending === 1 ? '' : 's') + ' for the current library.' : '';
  const status = building ? 'Preparing exercises · ' + count + ' of ' + cache.total + ' ready. You can practice now.' :
    count + ' cached AI exercise' + (count === 1 ? '.' : 's.') + (['partial','failed'].includes(cache.state) ?
      ' Some could not be generated. Refresh to retry.' : '');
  $('cacheStatus').textContent = count || building || cache.state !== 'idle' ? status : '';
  if (building) cacheTimer = setTimeout(pollCache,5000);
}
async function pollCache() {
  try {
    const response = await authenticatedFetch('/exercises');
    if (!response.ok) throw Error();
    updateCache(await response.json());
    if (state === 'idle' && phrase && cachedCards.length) start();
  } catch {
    $('cacheStatus').textContent = 'Could not check exercise progress. Reload to reconnect.';
    $('sync').disabled = false;
  }
}
async function load(initial = false, round = null) {
  const response = await authenticatedFetch('/deck');
  if(!response.ok) throw Error();
  const data = await response.json();
  canRefresh = data.connected;
  rows = data.rows;
  library = data.library || {grammar:[],lessons:[]};
  const counts = [rows.length,library.grammar.length,library.lessons.length];
  tabs.forEach((tab,i) => {
    tab.textContent = ['Vocabulary','Grammar','Lessons'][i] + ' ' + counts[i];
  });
  updateCache(data.cache);
  if (!data.ai || !connected || !$('model').value) configureAI(data.ai);
  $('sync').hidden = !data.connected;
  $('status').textContent = canRefresh ? 'Refresh to load changes from Notion.' :
    'Configure the Notion token and source IDs on the server to enable refresh.';
  start(round?.deck,initial);
  if (round) {
    ({index,misses,repeats} = round);
    $('source').textContent = round.source;
    $('mix').textContent = round.mix;
    render();
  }
  list();
}
$('sync').onclick = ()=>change(async ()=>{
  $('sync').disabled = true;
  $('status').textContent = 'Refreshing Notion pages… This may take a minute.';
  try {
    const headers = connected && $('cacheOnSync').checked ? {'X-Exercise-Model':$('model').value} : {};
    const response = await authenticatedFetch('/refresh',{method:'POST',headers});
    if (response.status === 409) { await load(); return; }
    if (!response.ok) throw Error();
    const {failed = []} = await response.json();
    await load();
    if (failed.length) $('status').textContent = 'Could not refresh ' + failed.join(', ') +
      '. Previous copies kept. Check source IDs and Notion access.';
  } catch { $('status').textContent = 'Refresh failed. Check your connection and Notion access. Your previous deck is still available.'; }
  finally { if (!cacheTimer) $('sync').disabled = false; }
});
async function request(path, data = {}) {
  const body = JSON.stringify(data);
  const response = await authenticatedFetch(path,{method:'POST',headers:{'Content-Type':'application/json'},
    body,signal:AbortSignal.timeout(75000),
    keepalive:(path === '/progress' || path === '/analyses') && new Blob([body]).size < 60000});
  return readApiResponse(response);
}
async function configureAI(enabled) {
  connected = enabled;
  const remote = location.hostname === 'byechinese.app';
  $('login').hidden = enabled || remote;
  $('remoteLogin').hidden = enabled || !remote;
  $('connected').hidden = !enabled;
  $('model').replaceChildren();
  $('aiSettings').textContent = enabled ? '✦ ChatGPT settings' : '✦ AI practice';
  $('generate').hidden = !enabled || !phrase || index !== 0 || state !== 'asking';
  $('cacheOption').hidden = !enabled || !canRefresh;
  if (!enabled) return;
  $('aiError').textContent = 'Loading available models…';
  try {
    const models = await request('/models');
    if (!connected) return;
    if (!models.length) throw Error('No eligible models available.');
    $('model').replaceChildren(...models.map(m => new Option(m.name,m.id)));
    if (models.some(m => m.id === preferences.model)) $('model').value = preferences.model;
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
  showVerdict('Marked incorrect', 'incorrect');
  $('override').hidden = true;
  $('accept').hidden = false;
  showSchedule();
};
async function gradeAnswer(c,answer,turn) {
  showVerdict('Checking with ChatGPT…');
  $('explanation').replaceChildren();
  $('accept').hidden = $('next').disabled = $('scheduled').hidden = true;
  try {
    const result = await request('/grade',{model:$('model').value,answer,
      mode:listening?'listening':phrase?'phrase':'word',target:$('to').textContent,
      prompt:reverse?c.en:c.zh,reference:reverse?c.zh:c.en});
    if (revision !== turn) return;
    if (!['alternative','close','incorrect'].includes(result?.verdict) || typeof result.explanation !== 'string')
      throw Error('The server returned an incomplete grade.');
    correct = result.verdict === 'alternative';
    if (correct) showVerdict('Correct alternative', 'correct');
    else if (result.verdict === 'incorrect') showVerdict('Incorrect', 'incorrect');
    else showVerdict('Almost correct');
    $('explanation').textContent = result.explanation;
    $('override').hidden = !correct;
  } catch (e) {
    if (revision !== turn) return;
    showVerdict('AI check unavailable');
    const retry = document.createElement('button');
    retry.textContent = 'Retry AI check';
    retry.onclick = () => gradeAnswer(c,answer,turn);
    $('explanation').textContent = e.name === 'TimeoutError' ? 'The check timed out.' : e.message;
    $('explanation').append(retry);
  } finally {
    if (revision === turn) {
      $('next').disabled = $('scheduled').hidden = false;
      $('accept').hidden = correct;
      showSchedule();
    }
  }
}
$('generate').onclick = () => change(generateRound);
$('useOriginal').onclick = () => deck.length ? render() : start();
async function generateRound() {
  if (!$('model').value) return $('aiSettings').click();
  const turn = ++revision;
  stopAudio();
  const fresh = deck.length === 0;
  const targets = fresh ? generationPool(rows,library) : deck;
  if (!targets.length) return start();
  if (fresh) shuffle(targets);
  const round = fresh ? mixSources(targets).slice(0,10) : targets;
  $('empty').hidden = true;
  $('useOriginal').textContent = fresh ? 'Cancel' : 'Use original examples';
  state = 'generating';
  scene.hidden = form.hidden = $('generate').hidden = $('keys').hidden = true;
  $('preparing').hidden = false;
  try {
    const words = round.map(r => ({
      Mandarin:r.Mandarin, Meaning:r.Meaning, original:r.sentence?.zh,
      source:r.source && {kind:r.source.kind,id:r.source.id}
    }));
    const sentences = await request('/generate',{model:$('model').value,words});
    if (revision !== turn) return;
    if (fresh) {
      const cards = round.flatMap((r,i)=>sentences[i] ? [{...r,sentence:sentences[i]}] : []);
      if (!cards.length) throw Error('No usable sentences were generated.');
      start(cards,true);
      $('mix').textContent = 'New round';
    } else {
      deck = deck.map((r,i) => sentences[i] ? {...r,sentence:sentences[i]} : r);
      render();
    }
    $('source').textContent = 'ChatGPT · ' + sentences.filter(Boolean).length + ' new phrases';
    checkpoint();
  } catch (e) {
    if (revision !== turn) return;
    if (fresh) start();
    else render();
    notice(fresh ? 'Could not generate sentences' : 'Original round kept',e.message);
  }
}
async function initialize() {
  $('study').inert = $('catalog').inert = true;
  const round = await restoreProgress();
  if (location.hash === '#connected' && !preferences.welcome) {
    notice('You’re using your ChatGPT plan','Eligible AI requests use your plan or credits. You can manage usage in ChatGPT settings.');
    preference('welcome',true);
  } else if (location.hash === '#failed') {
    notice('Sign-in incomplete','Please try again and allow ChatGPT plan usage. Local exercises are still available.');
  }
  if (location.hash) window.history.replaceState(null,'','/');
  await load(true,round);
  $('study').inert = $('catalog').inert = false;
}
document.addEventListener('DOMContentLoaded', () => initialize().catch(()=>notice('Could not load study data','Check your server connection and reload this page.')));
