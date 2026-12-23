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
  const ready = due.concat(fresh);
  return (ready.length ? ready : early).slice(0,10);
}

if (typeof module !== 'undefined') module.exports = {
  parseExample, matches, mandarinVoices, reviewKey, nextReview, planRound
};
