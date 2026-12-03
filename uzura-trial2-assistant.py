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
