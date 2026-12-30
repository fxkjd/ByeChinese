'use strict';

let days = new Set(), recent = [], month, legacyDays;
function updateActivity(data) {
  recent = data.scores;
  days = new Set(data.days);
  legacyDays = undefined;
  if (!data.days) {
    const format = new Intl.DateTimeFormat();
    legacyDays = recent.map(score=>scoreDay(score,format)).filter(Boolean);
    days = new Set(legacyDays);
  }
  refreshStreak();
  if ($('calendar').open) showMonth();
}
function completion(score) {
  return {score,day:localDay(),legacyDays};
}
function refreshStreak() {
  const count = currentStreak(days);
  const title = count + (count === 1 ? ' day' : ' days');
  $('streak').textContent = title;
  $('history').setAttribute('aria-label',title + ' of practice in a row. Open practice calendar and history');
  $('streakTitle').textContent = count + '-day streak';
  $('streakHint').textContent = days.has(localDay()) ? 'Done for today! Come back tomorrow to keep it going.' :
    'Finish a round or a conversation to count today.';
}
function showMonth() {
  const year = month.getFullYear(), m = month.getMonth();
  $('month').textContent = month.toLocaleString('en',{month:'long',year:'numeric'});
  $('later').disabled = localDay(month).slice(0,7) >= localDay().slice(0,7);
  const grid = $('dates');
  grid.replaceChildren();
  for (const label of ['Mo','Tu','We','Th','Fr','Sa','Su']) {
    const header = document.createElement('small');
    header.textContent = label;
    grid.append(header);
  }
  for (let i=1;i<=new Date(year,m+1,0).getDate();i++) {
    const date = new Date(year,m,i), key = localDay(date);
    const cell = document.createElement('span');
    if (i===1) cell.style.gridColumnStart = (date.getDay()+6)%7+1;
    cell.textContent = i;
    if (days.has(key)) {
      cell.className = 'practiced';
      cell.setAttribute('aria-label',key + ' completed');
    }
    if (key === localDay()) cell.setAttribute('aria-current','date');
    if (key > localDay()) cell.classList.add('future');
    grid.append(cell);
  }
  $('recent').replaceChildren(...recent.map(score=>{
    const row = document.createElement('div');
    row.textContent = score;
    return row;
  }));
  if (!recent.length) $('recent').textContent = 'Your completed sessions will appear here.';
}
$('history').onclick = async () => {
  const today = new Date();
  month = new Date(today.getFullYear(),today.getMonth(),1);
  refreshStreak();
  showMonth();
  $('calendar').showModal();
  await pending;
  try { updateActivity(await readStudy('/progress')); }
  catch { $('streakHint').textContent = 'Could not refresh history. Showing saved activity.'; }
};
$('earlier').onclick = () => { month.setMonth(month.getMonth()-1); showMonth(); };
$('later').onclick = () => { month.setMonth(month.getMonth()+1); showMonth(); };
$('closeCalendar').onclick = () => $('calendar').close();
document.addEventListener('visibilitychange',()=>{ if (!document.hidden) refreshStreak(); });

(() => {
  const modal = $('dialogue');
  let exercise, generation = 0, playing = false, answered = false;
  function resetPlayback() {
    stopAudio();
    playing = false;
    $('hear').textContent = 'Play conversation';
    $('personA').classList.remove('speaking');
    $('personB').classList.remove('speaking');
  }
  function listen(rate) {
    resetPlayback();
    const voices = speechVoices();
    playing = true;
    $('hear').textContent = 'Stop';
    $('dialogueStatus').textContent = 'Loading audio…';
    function next(i) {
      if (i === exercise.lines.length) {
        resetPlayback();
        $('dialogueStatus').textContent = 'Listen again whenever you like.';
        return;
      }
      speak(exercise.lines[i].zh,rate,voices[i%2],()=>{
        $('personA').classList.toggle('speaking',i%2===0);
        $('personB').classList.toggle('speaking',i%2===1);
        $('dialogueStatus').textContent = 'Speaker ' + (i%2 ? 'B' : 'A') + ' · ' + (i+1) + ' of ' + exercise.lines.length;
      },()=>next(i+1),()=>{
        resetPlayback();
        $('dialogueStatus').textContent = 'Audio unavailable. Choose a Mandarin voice in Listening or try another browser.';
      });
    }
    next(0);
  }
  function answer(choice) {
    if (answered) return;
    answered = true;
    resetPlayback();
    const right = choice === exercise.answer;
    for (const button of $('choices').children) {
      button.disabled = true;
      if (button.textContent === exercise.answer) button.className = 'right';
      else if (button.textContent === choice) button.className = 'wrong';
    }
    $('dialogueStatus').textContent = 'Conversation complete';
    $('outcome').textContent = right ? 'Correct!' : 'Answer: ' + exercise.answer;
    exercise.lines.forEach(({zh,py,en},i)=>{
      const row = document.createElement('div');
      const speaker = document.createElement('b');
      speaker.textContent = i%2 ? 'B' : 'A';
      const text = document.createElement('div');
      const chinese = document.createElement('span');
      chinese.lang = 'zh-CN';
      chinese.textContent = zh;
      const reading = document.createElement('small');
      reading.textContent = py;
      text.append(chinese,reading,en);
      row.append(speaker,text);
      $('transcript').append(row);
    });
    $('another').hidden = false;
    const score = new Date().toLocaleDateString() + ' · Conversation · ' + (right ? '1/1' : '0/1');
    persist({action:'conversation',...completion(score)});
  }
  async function generate() {
    if (!$('model').value) {
      modal.close();
      $('aiSettings').click();
      return;
    }
    resetPlayback();
    const token = ++generation;
    if (!modal.open) modal.showModal();
    $('challenge').hidden = $('another').hidden = true;
    $('dialogueStatus').textContent = 'Creating a short dialogue from your Notion material…';
    try {
      const result = await request('/conversation',{model:$('model').value});
      if (generation !== token || !modal.open) return;
      exercise = result;
      answered = false;
      $('dialogueStatus').textContent = 'Listen to ' + result.lines.length + ' lines and answer one question.';
      $('challenge').hidden = false;
      $('quiz').textContent = result.question;
      $('outcome').textContent = '';
      $('transcript').replaceChildren();
      $('choices').replaceChildren(...result.choices.map(option=>{
        const button = document.createElement('button');
        button.textContent = option;
        button.onclick = () => answer(option);
        return button;
      }));
      $('hear').focus();
    } catch (error) {
      if (generation !== token) return;
      $('dialogueStatus').textContent = error.message;
      $('another').hidden = false;
    }
  }
  $('hear').onclick = () => {
    if (!playing) return listen(1);
    resetPlayback();
    $('dialogueStatus').textContent = 'Playback stopped.';
  };
  $('hearSlow').onclick = () => listen(0.75);
  $('another').onclick = $('conversation').onclick = generate;
  $('closeDialogue').onclick = () => modal.close();
  modal.onclose = () => { generation++; resetPlayback(); };
})();
