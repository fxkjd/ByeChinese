"""Atomic updates to the single owner's study records."""
from datetime import date
import json
import threading
import time
import notes

LOCK = threading.Lock()
INTERVALS = [600000, 86400000, 259200000, 604800000, 1209600000, 2592000000, 5184000000]


class Conflict(Exception):
    pass


def require(condition):
    if not condition:
        raise ValueError()


def settings(values):
    require(isinstance(values, dict))
    for key, value in values.items():
        if key in ('model', 'voice'):
            require(isinstance(value, str))
        else:
            require(key in ('evaluate', 'cacheOnSync', 'welcome', 'phrase', 'listening',
                            'reverse', 'previousDirection') and isinstance(value, bool))
    return values


def update_progress(data, change):
    action = change['action']
    schedule = data['schedule']
    if action == 'import':
        for key, record in change['schedule'].items():
            require(type(record['level']) is int and 0 <= record['level'] < len(INTERVALS)
                    and type(record['due']) is int)
            schedule.setdefault(key, record)
        for key, value in settings(change['settings']).items():
            data['settings'].setdefault(key, value)
        source = change['source']
        require(isinstance(source, str))
        if source not in data['imports']:
            scores = change['scores']
            require(isinstance(scores, list) and all(isinstance(s, str) for s in scores))
            data['scores'] = (data['scores'] + scores)[:30]
            data['imports'].append(source)
    elif action == 'settings':
        data['settings'].update(settings(change['values']))
    elif action == 'conversation':
        # A standalone exercise leaves the current deck and its version untouched.
        require('day' in change)
        complete(data, change)
    elif action in ('round', 'review'):
        if change['version'] != data['version']:
            raise Conflict()
        data['version'] += 1
        data['settings'].update(settings(change['mode']))
        checkpoint = change['round']
        if checkpoint is not None:
            cards = checkpoint['deck']
            require(isinstance(cards, list) and 0 <= checkpoint['index'] < len(cards) <= 10
                    and all(isinstance(c.get('key'), str) for c in cards)
                    and isinstance(checkpoint['misses'], list))
        data['round'] = checkpoint
        if action == 'review':
            key, correct = change['key'], change['correct']
            require(isinstance(key, str) and isinstance(correct, bool))
            now = time.time_ns() // 1000000
            previous = schedule.get(key, {'level':0, 'due':0})
            if not (correct and previous['level'] and previous['due'] > now):
                level = min(previous['level'] + 1, 6) if correct else 0
                schedule[key] = dict(level=level, due=now + INTERVALS[level])
            if checkpoint is None:
                complete(data, change)
    else:
        raise ValueError()


def complete(data, change):
    require(isinstance(change['score'], str))
    if 'day' in change:
        day = date.fromisoformat(change['day']).isoformat()
        if 'days' not in data:
            legacy = change.get('legacyDays', [])
            require(isinstance(legacy, list) and len(legacy) <= 30)
            data['days'] = sorted({date.fromisoformat(d).isoformat() for d in legacy})
        days = data['days']
        if day not in days:
            days.append(day)
    data['scores'] = [change['score'], *data['scores']][:30]


def update_history(data, change):
    action = change['action']
    if action == 'clear':
        data.clear()
        return {}
    key = change['id']
    require(isinstance(key, str) and key)
    if action == 'add':
        entry = change['entry']
        result = entry['result']
        require(isinstance(entry['input'], str) and isinstance(entry['turns'], list)
                and isinstance(entry['date'], int) and isinstance(result, dict)
                and all(isinstance(result.get(k), list) for k in ('vocabulary','grammar')))
        data.setdefault(key, dict(entry, id=key))
    elif action == 'append':
        if key not in data:
            raise Conflict()
        turn = change['turn']
        require(all(isinstance(turn[k], str) for k in ('question','answer')))
        data[key]['turns'].append(turn)
        data[key]['date'] = time.time_ns() // 1000000
    else:
        raise ValueError()
    return data[key]


def access(folder, kind, change=None):
    with LOCK:
        path = folder / (kind + '.json')
        if path.exists():
            data = json.loads(path.read_text())
        elif kind == 'progress':
            data = dict(schedule={}, scores=[], settings={}, imports=[], version=0, round=None)
        else:
            data = {}
        if change is None:
            return list(data.values()) if kind == 'analyses' else data
        if kind == 'analyses':
            result = update_history(data, change)
        else:
            update_progress(data, change)
            result = data
        if data:
            notes.write(folder, kind, data)
        else:
            path.unlink(missing_ok=True)
        return result
