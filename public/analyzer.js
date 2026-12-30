'use strict';
(() => {
  const key = 'bye-analyses-v1';
  const phrase = $('phraseText'), question = $('question');
  let saved = [], active, busy = false, db, visible = 30;
  function transaction(operation) {
    return new Promise((resolve,reject) => {
      const tx = db.transaction('analyses','readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      operation(tx.objectStore('analyses'));
    });
  }
  async function migrate() {
    let legacy = [];
    try {
      const entries = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(entries)) legacy = entries;
    } catch { /* Browser storage may be disabled. */ }
    try {
      db = await new Promise((resolve,reject) => {
        const open = indexedDB.open('bye-analyzer',1);
        open.onupgradeneeded = () => open.result.createObjectStore('analyses',{keyPath:'id',autoIncrement:true});
        open.onerror = () => reject(open.error);
        open.onsuccess = () => resolve(open.result);
      });
      // Stable negative IDs make a migration interrupted before cleanup safe to retry.
      await transaction(store => {
        legacy.forEach((entry,i) => {
          const id = -1-i;
          const existing = store.get(id);
          existing.onsuccess = () => {
            if (!existing.result) store.add({...entry,id});
          };
        });
      });
      const entries = await new Promise((resolve,reject) => {
        const read = db.transaction('analyses').objectStore('analyses').getAll();
        read.onsuccess = () => resolve(read.result);
        read.onerror = () => reject(read.error);
      });
      if (!entries.length) return;
      for (const entry of entries) {
        const id = 'legacy-' + entry.date + '-' + entry.id;
        await request('/analyses',{action:'add',id,entry});
      }
      localStorage.removeItem(key);
      await transaction(store => entries.forEach(entry => store.delete(entry.id)));
    } finally { db?.close(); }
  }
  async function restore() {
    try { await migrate(); }
    catch { $('historyInfo').textContent = 'Could not import older analyses. Reload to retry.'; }
    try {
      saved = (await readStudy('/analyses')).sort((a,b)=>b.date-a.date);
      historyList();
    } catch {
      $('historyInfo').textContent = 'Could not load history. Reload to retry.';
    }
  }

  function element(tag,text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  function correctionCards({zh,reason}) {
    const cards = element('div','');
    cards.className = 'phraseNotes corrections';
    const correction = element('div',''), explanation = element('div','');
    correction.className = 'tone5';
    explanation.className = 'tone3';
    const sentence = element('p',zh);
    sentence.lang = 'zh-CN';
    correction.append(element('b','Corrected sentence'),sentence);
    explanation.append(element('b','Why this changed'),element('p',reason));
    cards.append(correction,explanation);
    return cards;
  }
  function historyList() {
    $('clearAnalyses').hidden = $('findPhrase').hidden = !saved.length;
    const query = normalize($('findPhrase').value);
    const matches = saved.filter(({input,result:r}) => normalize([input,r.zh,r.py,r.en].join(' ')).includes(query));
    $('pastAnalyses').replaceChildren(...matches.slice(0,visible).map(entry => {
      const row = element('button','');
      row.disabled = busy;
      row.classList.toggle('current',active === entry);
      row.append(element('b',entry.input),element('small',new Date(entry.date).toLocaleString()),
        element('span',entry.result.language === 'en' ? entry.result.zh : entry.result.en));
      row.onclick = () => {
        openEntry(entry);
        historyList();
        $('analysis').scrollIntoView();
      };
      return row;
    }));
    if (matches.length > visible) {
      const more = element('button','Show more (' + (matches.length-visible) + ' remaining)');
      more.onclick = () => { visible += 30; historyList(); };
      $('pastAnalyses').append(more);
    }
    if (saved.length && !matches.length) $('pastAnalyses').textContent = 'No matching analyses';
  }
  async function save(entry) {
    try {
      const change = entry.id ? {action:'append',id:entry.id,turn:entry.turns.at(-1)} :
        {action:'add',id:crypto.randomUUID(),entry};
      Object.assign(entry,await request('/analyses',change));
    } catch (error) {
      $('historyInfo').textContent = 'Analysis not saved. ' + error.message;
    }
    $('findPhrase').value = '';
    visible = 30;
  }
  // Preserve the exact sentence. Never assign a gloss across an unaccounted word.
  function matchSentence({zh,vocabulary}) {
    const chunks = [];
    let cursor = 0;
    for (const {term,py,gloss} of vocabulary) {
      if (!py || !gloss || !term) return null;
      const start = zh.indexOf(term,cursor);
      if (start < 0) return null;
      const gap = zh.slice(cursor,start);
      if (/[^\s\p{P}]/u.test(gap)) return null;
      if (chunks.length) chunks[chunks.length-1] += gap;
      chunks.push((chunks.length ? '' : gap) + term);
      cursor = start + term.length;
    }
    const tail = zh.slice(cursor);
    if (!chunks.length || /[^\s\p{P}]/u.test(tail)) return null;
    chunks[chunks.length-1] += tail;
    return chunks;
  }

  function showSentence(body,r,chunks) {
    const words = element('div',''), detail = element('div','');
    words.className = 'sentenceWords';
    detail.setAttribute('aria-live','polite');
    const buttons = r.vocabulary.map(({term,py,gloss,explanation},i) => {
      const button = element('button','');
      button.className = 'tone' + i%6;
      const hanzi = element('span',chunks[i]);
      hanzi.lang = 'zh-CN';
      hanzi.className = 'hanzi';
      button.append(element('span',py),hanzi,element('b',gloss));
      button.onclick = () => {
        for (const other of buttons) other.setAttribute('aria-pressed',String(other === button));
        detail.className = 'wordDetail ' + button.className;
        detail.replaceChildren(element('b',term),' ',explanation);
      };
      return button;
    });
    words.append(...buttons);
    body.append(words,detail);
    buttons[0].click();
  }

  function showNotes(body,heading,items,vocabulary) {
    const notes = element('div','');
    notes.className = 'phraseNotes';
    items.forEach(({term,example,explanation},i) => {
      const note = element('div','');
      const match = vocabulary.findIndex(word => word.term === (example || term) || example?.startsWith(word.term));
      note.className = 'tone' + (match < 0 ? i : match)%6;
      if (example && example !== term) note.append(element('b',example));
      note.append(element('b',term),element('p',explanation));
      notes.append(note);
    });
    body.append(element('h4',heading),notes);
  }

  function openEntry(entry) {
    active = entry;
    phrase.value = entry.input;
    question.value = '';
    $('analysisStatus').textContent = $('questionStatus').textContent = '';
    const r = entry.result, body = $('breakdown');
    body.replaceChildren();
    if (r.reason) body.append(correctionCards(r));
    body.append(element('h3',r.en));
    if (r.alternative) body.append(element('p',r.alternative));
    const chunks = matchSentence(r);
    if (chunks) showSentence(body,r,chunks);
    else {
      const sentence = element('div',r.zh);
      sentence.lang = 'zh-CN';
      sentence.className = 'hanzi';
      body.append(sentence,element('p',r.py));
      showNotes(body,'Vocabulary',r.vocabulary,r.vocabulary);
    }
    showNotes(body,'Grammar structures',r.grammar,r.vocabulary);
    $('discussion').replaceChildren();
    for (const turn of entry.turns)
      $('discussion').append(element('b',turn.question),element('p',turn.answer));
    $('analysisCard').hidden = false;
  }
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const follow = event.target === $('questionForm');
    const status = $(follow ? 'questionStatus' : 'analysisStatus');
    const input = (follow ? question : phrase).value.trim();
    if (!input) { status.textContent = 'Enter some text first.'; return; }
    const model = $('model').value;
    if (!model) {
      status.textContent = 'Connect ChatGPT and select a model, then try again.';
      $('aiSettings').click();
      return;
    }
    busy = true;
    await ready;
    const controls = $('analysis').querySelectorAll('form button, form input, #clearAnalyses');
    controls.forEach(node => node.disabled = true);
    historyList();
    status.textContent = follow ? 'Checking your question…' : 'Analyzing phrase…';
    try {
      if (follow) {
        const {answer} = await request('/follow-up',{model,question:input,
          analysis:JSON.stringify({input:active.input,...active.result}).slice(0,12000),
          recent:active.turns.map(t=>t.question+'\n'+t.answer).join('\n\n').slice(-5000)});
        active.turns.push({question:input,answer});
        active.date = Date.now();
        saved = [active,...saved.filter(entry=>entry !== active)];
        await save(active);
        const draft = phrase.value;
        openEntry(active);
        phrase.value = draft;
      } else {
        const result = await request('/analyze',{model,phrase:input});
        const entry = {input,result,date:Date.now(),turns:[]};
        saved.unshift(entry);
        await save(entry);
        openEntry(entry);
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      controls.forEach(node => node.disabled = false);
      historyList();
    }
  }
  $('analysisSettings').onclick = () => $('aiSettings').click();
  $('phraseForm').onsubmit = $('questionForm').onsubmit = submit;
  $('findPhrase').oninput = () => { visible = 30; historyList(); };
  $('clearAnalyses').onclick = () => notice('Clear analysis history?',
    'This removes all saved analyses and follow-ups across all browsers.',async () => {
      try {
        await request('/analyses',{action:'clear'});
      } catch {
        $('historyInfo').textContent = 'Could not clear history. Check your connection.';
        return;
      }
      saved = [];
      active = null;
      $('analysisCard').hidden = true;
      $('breakdown').replaceChildren();
      $('discussion').replaceChildren();
      phrase.value = question.value = $('analysisStatus').textContent = '';
      $('findPhrase').value = '';
      historyList();
    });
  const ready = restore();
})();
