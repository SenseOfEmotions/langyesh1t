"""Reuse a previously successful, identical whole-file import into the same creative workspace."""
import json
import threading
from pathlib import Path
from library import db, load_media, public

_stripes = [threading.Lock() for _ in range(32)]

def receive(digest, q, create):
    key = json.dumps([digest, q.get('workspace', 'studio'), q.get('kind'), q.get('role', ''), q.get('begin'), q.get('end')])
    with _stripes[int(digest[:2], 16) % len(_stripes)]:
        with db() as con:
            con.execute('CREATE TABLE IF NOT EXISTS suite_imports (fingerprint TEXT PRIMARY KEY, media_id TEXT NOT NULL)')
            old = con.execute('SELECT media_id FROM suite_imports WHERE fingerprint=?', (key,)).fetchone()
        if old:
            media = load_media(q.get('workspace', 'studio')).get(old['media_id'])
            if media and Path(media['path']).is_file():
                return public(media)
        item = create()
        with db() as con:
            con.execute('INSERT OR REPLACE INTO suite_imports VALUES (?,?)', (key, item['id']))
        return item
