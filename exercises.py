"""Incremental, private sentence cache for Notion refreshes."""
import hashlib
import json
from itertools import zip_longest

import notes
import tutor


def targets(rows, library):
    groups = [[dict(Mandarin=r['Mandarin'], Meaning=r['Meaning']) for r in rows
               if len(r['Mandarin']) <= 60 and len(r['Meaning']) <= 300]]
    for kind, pages in library.items():
        groups.append([dict(source=dict(kind=kind, id=p['id'], title=p['title']),
                            body=p['body'], takeaway=p.get('takeaway',''))
                       for p in pages if not p.get('empty') and p.get('body','').strip()])
    result = {}
    for group in zip_longest(*groups):
        for item in group:
            if item:
                key = hashlib.sha256(json.dumps(item, sort_keys=True).encode()).hexdigest()
                result[key] = {k:v for k,v in item.items() if k not in ('body','takeaway')}
    return result


def read(folder, seeds):
    try:
        entries = notes.read(folder,'exercises') or {}
        saved = entries.get('sentences',{})
        return {key:saved[key] for key in seeds if key in saved}
    except (ValueError, AttributeError, TypeError):
        return {}


def snapshot(folder, rows, library):
    seeds = targets(rows,library)
    saved = read(folder,seeds)
    return dict(total=len(seeds), cards=[dict(**seeds[k],sentence=v) for k,v in saved.items()])


def fill(folder, rows, library, model):
    seeds = targets(rows,library)
    saved = read(folder,seeds)
    missing = [k for k in seeds if k not in saved]
    vocabulary = [r['Mandarin'] for r in rows if len(r['Mandarin']) <= 100][:300]
    seen = {s['zh'] for s in saved.values()}
    for offset in range(0,len(missing),10):
        keys = missing[offset:offset+10]
        data = dict(model=model, words=[seeds[k] for k in keys], vocabulary=vocabulary)
        try:
            # Keep each exercise tied to one source so edits invalidate only its own card.
            batch = tutor.generate(data,library,extra_context=False)
        except ValueError:
            continue
        for key, sentence in zip(keys,batch):
            if sentence and sentence['zh'] not in seen:
                saved[key] = sentence
                seen.add(sentence['zh'])
        notes.write(folder,'exercises',dict(sentences=saved))
    return len(saved) == len(seeds)
