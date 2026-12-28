'use strict';
(() => {
  const key = 'bye-analyses-v1';
  const phrase = $('phraseText'), question = $('question');
  let saved = [], active, busy = false, db, visible = 30;
  function storageError() {
    $('historyInfo').textContent = 'Could not save history. Check available browser storage before reloading.';
  }
  function transaction(operation) {
    return new Promise((resolve,reject) => {
      const tx = db.transaction('analyses','readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      operation(tx.objectStore('analyses'));
    });
  }
  async function restore() {
    let legacy = [];
    try {
      const entries = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(entries)) legacy = entries;
    } catch { storageError(); }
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
      saved = entries.sort((a,b)=>b.date-a.date || b.id-a.id);
      if (legacy.length) localStorage.removeItem(key);
    } catch {
      if (!saved.length) saved = legacy;
      storageError();
    }
    historyList();
  }

  function element(tag,text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  function line(label,text) {
    const node = document.createElement('p');
    node.append(element('b',label), ' ' + text);
    return node;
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
      await transaction(store => {
        if (entry.id === undefined) {
          const add = store.add(entry);
          add.onsuccess = () => { entry.id = add.result; };
        } else {
          // Include follow-ups added from other tabs since this page loaded.
          const read = store.get(entry.id);
          read.onsuccess = () => {
            if (read.result) {
              entry.turns = [...read.result.turns,entry.turns.at(-1)];
            }
            store.put(entry);
          };
        }
      });
    } catch { storageError(); }
    $('findPhrase').value = '';
    visible = 30;
  }
  function openEntry(entry) {
    active = entry;
    phrase.value = entry.input;
    question.value = '';
    $('analysisStatus').textContent = $('questionStatus').textContent = '';
    const r = entry.result, body = $('breakdown');
    body.replaceChildren();
    if (r.reason) body.append(line('Correction:',r.zh),line('Reason:',r.reason));
    const title = element('h3',(r.language === 'en' ? 'Mandarin: ' : '') + r.zh);
    title.lang = 'zh-CN';
    body.append(title,line('Pinyin:',r.py),line('Meaning:',r.en));
    if (r.alternative) body.append(element('p',r.alternative));
    for (const [heading,items] of [['Vocabulary & Grammar',r.vocabulary],['Grammar Structures',r.grammar]]) {
      body.append(element('h4',heading));
      for (const item of items) body.append(line(item.term,'— ' + item.explanation));
    }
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
    'This removes all saved analyses and follow-ups from this browser.',async () => {
      try {
        if (db) await transaction(store => store.clear());
        localStorage.removeItem(key);
      } catch {
        $('historyInfo').textContent = 'Could not clear history. Check your browser storage settings.';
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
