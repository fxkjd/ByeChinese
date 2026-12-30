async function readApiResponse(response) {
  let result;
  try {
    result = await response.json();
  } catch {
    // A proxy can return an HTML error page or an empty body instead of JSON.
    throw Error(response.ok ? 'The server sent an unreadable response. Please try again.' :
      'The request failed (HTTP ' + response.status + '). Please try again.');
  }
  if (!response.ok) throw Error(result?.error || 'Request failed (HTTP ' + response.status + ').');
  return result;
}

function parseExample(text) {
  const match = text.trim().match(/^(.+[\p{Script=Han}。！？…])\s*(.*?)\s*[-–—]\s+(.+)$/u)
    || text.trim().match(/^(\p{Script=Han})\s*(.*?)\s*[-–—]\s+(.+)$/u);
  return match && {zh:match[1], py:match[2], en:match[3]};
}
function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[’']/g,'')
    .replace(/[，。！？,.!?;；、"“”]/g,' ').replace(/\s+/g,' ').trim();
}
function matches(value, reference, isPhrase, toChinese) {
  const clean = s => toChinese ? normalize(s).replaceAll(' ','') : normalize(s);
  const variants = isPhrase || toChinese ? [reference] : [reference,...reference.split(';')];
  return !!clean(value) && variants.some(s => clean(s) === clean(value));
}

function mandarinVoices(voices) {
  const language = v => v.lang.replaceAll('_','-');
  const rank = v => (v.localService ? 0 : 2) + (/CN|Hans/i.test(language(v)) ? 0 : 1);
  return voices.filter(v => /^(zh|cmn)(-(CN|Hans|TW|Hant|SG))?(-[A-Z]{2})?$/i.test(language(v))
    && !/-(HK|MO)|cantonese|yue/i.test(language(v) + ' ' + v.name))
    .sort((a,b) => rank(a) - rank(b));
}

// Keep only clearly aligned examples. Never use a learner's uncorrected attempt.
function noteCards(library, phrases) {
  const cards = [];
  for (const kind of ['grammar','lessons']) {
    for (const note of library[kind] || []) {
      if (note.empty || !note.body) continue;
      const lines = note.body.split('\n').map(s=>s.trim().replace(/^[>•-]\s*/,'').trim()).filter(Boolean);
      const source = {kind, id:note.id, title:note.title};
      let incorrect = false;
      for (let i=0;i<lines.length-2;i++) {
        const [zh, py, en] = [lines[i],lines[i+1],lines[i+2]];
        if (/^(i said|incorrect|wrong|mistake|❌|错误|错句)/i.test(zh)) incorrect = true;
        if (/^(correct|✅|正确|example|useful sentences|new vocabulary|grammar$)/i.test(zh)) incorrect = false;
        if (incorrect) continue;
        if (!phrases) {
          const word = zh.match(/^Chinese:\s*([\p{Script=Han}]{1,12})$/iu);
          const reading = py.match(/^Pinyin:\s*(.+)$/i);
          const meaning = en.match(/^Meaning:\s*(.+)$/i);
          if (word && reading && meaning && /[a-z]/i.test(meaning[1])) {
            cards.push({Mandarin:word[1], Pinyin:reading[1], Meaning:meaning[1],source});
          }
          continue;
        }
        if (!/^[\p{Script=Han}0-9，。？！、…“”‘’.,!?\s]+$/u.test(zh) ||
            (zh.match(/\p{Script=Han}/gu)||[]).length < 3) continue;
        if (!/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/i.test(py) || /[\p{Script=Han}:]/u.test(py)) continue;
        if (!/[a-z]+\s+[a-z]/i.test(en) || /[\p{Script=Han}:]/u.test(en)) continue;
        const translation = en.replace(/English meaning$/i,'').split(' — ')[0].trim();
        if (!translation || translation.length > Math.max(50,zh.length*8) ||
            /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]|^But what if|^The first verb/i.test(translation)) continue;
        cards.push({sentence:{zh,py,en:translation},source});
      }
    }
  }
  return cards;
}

function practicePool(rows, library, phrases, cached = []) {
  const pool = rows.map(r => ({...r,sentence:parseExample(r.example || '')}))
    .filter(r => !phrases || r.sentence);
  const identity = card => normalize(phrases ? card.sentence.zh : card.Mandarin);
  const seen = new Map(pool.map(card=>[identity(card),card]));
  for (const card of noteCards(library,phrases)) {
    const key = identity(card);
    const existing = seen.get(key);
    if (existing) {
      // Preserve the established reference and review key when notes repeat a word.
      if (!existing.source) existing.source = card.source;
    } else {
      pool.push(card);
      seen.set(key,card);
    }
  }
  if (phrases) {
    for (const card of cached) {
      const key = identity(card);
      if (!seen.has(key)) {
        seen.set(key,card);
        pool.push({...card,cached:true});
      }
    }
  }
  return pool;
}

// Unstructured notes and words without examples can still seed an AI round.
function generationPool(rows, library) {
  const targets = rows.map(({Mandarin,Meaning}) => ({Mandarin,Meaning}));
  for (const kind of ['grammar','lessons']) {
    for (const note of library[kind] || []) {
      if (!note.empty && note.body?.trim())
        targets.push({source:{kind,id:note.id,title:note.title}});
    }
  }
  return targets;
}

function mixSources(cards) {
  const groups = new Map();
  for (const card of cards) {
    const name = card.source?.kind || 'vocabulary';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(card);
  }
  const mixed = [];
  for (let i=0;mixed.length<cards.length;i++) {
    for (const group of groups.values()) if (group[i]) mixed.push(group[i]);
  }
  return mixed;
}

const day = 86400000;
const intervals = [10 * 60000, day, 3 * day, 7 * day, 14 * day, 30 * day, 60 * day];

function reviewKey(row, phrase, reverse, listening) {
  const skill = listening ? 'listening' : phrase ? 'phrase' : 'word';
  const content = phrase ? row.sentence : {zh:row.Mandarin, en:row.Meaning};
  return JSON.stringify([skill, reverse, content.zh, content.en]);
}

function nextReview(previous, correct, now) {
  // Early practice can recover a miss, but cannot advance an existing interval.
  if (correct && previous?.level > 0 && previous.due > now) return previous;
  const level = correct ? Math.min((previous?.level || 0) + 1, intervals.length - 1) : 0;
  return {level, due:now + intervals[level]};
}

function planRound(shuffled, schedule, now) {
  const due = [], fresh = [], early = [];
  for (const card of shuffled) {
    const record = schedule[card.key];
    if (!record) fresh.push(card);
    else if (record.due <= now) due.push(card);
    else early.push(card);
  }
  const byTime = (a,b) => schedule[a.key].due - schedule[b.key].due;
  due.sort(byTime);
  early.sort(byTime);
  const ready = due.concat(mixSources(fresh));
  return (ready.length ? ready : early).slice(0,10);
}

if (typeof module !== 'undefined') module.exports = {
  localDay, currentStreak, scoreDay, readApiResponse, parseExample, matches, mandarinVoices, reviewKey, nextReview, planRound, noteCards, mixSources, practicePool, generationPool
};

// Work in local calendar dates, including across daylight saving transitions.
function localDay(date = new Date()) {
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
function currentStreak(days, today = new Date()) {
  const cursor = new Date(today);
  cursor.setHours(12,0,0,0);
  if (!days.has(localDay(cursor))) cursor.setDate(cursor.getDate()-1);
  let count = 0;
  while (days.has(localDay(cursor))) {
    count++;
    cursor.setDate(cursor.getDate()-1);
  }
  return count;
}

// Older score rows used the browser's locale rather than storing a day key.
function scoreDay(score, format = new Intl.DateTimeFormat()) {
  const date = score.split(' · ')[0];
  const parts = format.formatToParts(new Date(2025,10,23)).filter(p=>p.type !== 'literal');
  const values = date.match(/[0-9]+/g);
  if (values?.length !== 3) return;
  const fields = Object.fromEntries(parts.map((p,i)=>[p.type,Number(values[i])]));
  const parsed = new Date(fields.year,fields.month-1,fields.day);
  if (format.format(parsed) === date) return localDay(parsed);
}
