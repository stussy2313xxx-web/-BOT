"""Local-only preflight. Receives keywords/counts/time/delay, never credentials."""
import json
import math
import re

def inspect_config(config):
    errors = []
    items = config.get('items', [])
    selected = [i for i in items if str(i.get('kw', '')).strip()]
    if not selected:
        errors.append('キーワードを入力してください')
    for item in selected:
        qty = item.get('qty')
        if isinstance(qty, bool) or not isinstance(qty, (int, float)) or not math.isfinite(qty) or qty != int(qty) or not 1 <= qty <= 999:
            errors.append('個数は1〜999の整数で指定してください')
            break
    delay = config.get('delay', '')
    if delay:
        if not re.fullmatch(r'[0-9]+(?:\.[0-9]+)?', str(delay)):
            errors.append('モニターディレイは空欄か数値で指定してください')
        else:
            value = float(delay)
            if not math.isfinite(value) or not 0 < value <= 30000:
                errors.append('モニターディレイは1〜30000msで指定してください')
    if not config.get('now', False):
        time = str(config.get('open', ''))
        match = re.fullmatch(r'([0-9]{1,2}):([0-9]{2})', time)
        if not match or not (int(match[1]) < 24 and int(match[2]) < 60):
            errors.append('販売開始時刻を確認してください')
    keys = [str(i.get('kw', '')).strip().casefold() for i in selected]
    return {'ok': not errors, 'errors': errors, 'count': len(selected),
            'duplicate_count': len(keys) - len(set(keys)), 'runtime': 'Python'}

def inspect_json(payload):
    return json.dumps(inspect_config(json.loads(payload)), ensure_ascii=False)

# These values belong to this worker instance; terminating it cancels the engine.
_active = False
_generation = None
_aliases = []

def set_aliases(groups):
    global _aliases
    _aliases = groups

def matches(title, query):
    # JS supplies NFKC/lowercase strings and JS-whitespace tokens for parity.
    full = next((g for g in _aliases if query['trimmed'] in g), None)
    if full is not None:
        return any(alias in title for alias in full)
    words = query['words']
    return bool(words) and all(any(alias in title for alias in next((g for g in _aliases if word in g), [word])) for word in words)

def normalize_delay(value):
    if value == '' or value is None:
        return 0
    number = float(value)
    return max(300, int(number + 0.5)) if math.isfinite(number) and 0 < number <= 30000 else 0

def begin(data):
    global _active, _generation
    _active = False
    _generation = None
    report = inspect_config(data['config'])
    if report['ok']:
        _active = True
        _generation = data['token']
        report['active'] = True
        report['token'] = _generation
        report['delay'] = normalize_delay(data['config'].get('delay', ''))
    return report

def choose_entries(data):
    if not _active or data['token'] != _generation:
        raise ValueError('停止した実行の選択結果は使えません')
    entries = data['entries']
    taken = set()
    selected = []
    def pick(pool, random_value):
        if not pool:
            return None
        value = float(random_value)
        if not 0 <= value < 1:
            raise ValueError('候補選択用の値が不正です')
        return pool[int(value * len(pool))]
    for entry in sorted(entries, key=lambda e: (len(e['candidates']), e['idx'])):
        candidates = entry['candidates']
        free = [i for i, candidate in enumerate(candidates) if candidate not in taken]
        all_indices = list(range(len(candidates)))
        if entry['direct']:
            hit = pick(free or all_indices, entry['random'])
        elif entry['duplicate']:
            hit = pick(free, entry['random'])
        else:
            hit = (free or all_indices or [None])[0]
        if hit is not None:
            taken.add(candidates[hit])
        selected.append({'idx': entry['idx'], 'candidate': hit})
    return {'selected': selected, 'active': _active, 'token': _generation}

def dispatch(payload):
    global _active
    task = json.loads(payload)
    op, data = task['op'], task.get('data', {})
    if op == 'prepare':
        set_aliases(data['aliases'])
        result = {'runtime': 'Python', 'ready': True}
    elif op == 'inspect':
        result = inspect_config(data)
    elif op == 'begin':
        result = begin(data)
    elif op == 'matches':
        result = [matches(pair['title'], pair['query']) for pair in data['pairs']]
    elif op == 'select':
        result = choose_entries(data)
    elif op == 'deactivate':
        _active = False
        result = {'active': False, 'token': _generation}
    else:
        raise ValueError('未知の処理です')
    return json.dumps(result, ensure_ascii=False)
