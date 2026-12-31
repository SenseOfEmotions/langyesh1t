"""Read and cache public preset data from the publisher's dedicated origin."""
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import threading
import time
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

ORIGIN = 'https://langye-studio-presets.huanzhen-skills.workers.dev'
BUILTIN_ID = 'cinematic-match-replay'
ENGINE = 'match-replay-remotion'
CATALOG_LIMIT = 96 * 1024
FILE_TYPES = {
    'poster': ('jpg', 2 * 1024 * 1024),
    'preview': ('mp4', 24 * 1024 * 1024),
    'guide': ('md', 48 * 1024),
}
REFRESH_SECONDS = 60
_lock = threading.Lock()
_assets = [threading.Lock() for _ in range(16)]
_loaded = None


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


_http = build_opener(NoRedirect())


def is_preset_id(value):
    return isinstance(value, str) and (value == BUILTIN_ID or bool(re.fullmatch(r'shared-[a-z0-9][a-z0-9-]{0,55}', value)))


def _short_text(value, limit):
    return (isinstance(value, str) and bool(value.strip()) and len(value) <= limit
            and all(ord(c) >= 32 for c in value))


def validate(document):
    if not isinstance(document, dict) or type(document.get('schema')) is not int or document['schema'] != 1:
        raise ValueError('通用预设目录版本不兼容。')
    records = document.get('presets')
    if not isinstance(records, list) or len(records) > 120:
        raise ValueError('通用预设目录内容无效。')
    entries = {}
    for item in records:
        if not isinstance(item, dict):
            raise ValueError('通用预设条目无效。')
        key = item.get('id')
        if not is_preset_id(key) or key in entries or not _short_text(item.get('name'), 72):
            raise ValueError('通用预设编号或名称无效。')
        if item.get('engine') != ENGINE:
            raise ValueError('通用预设的制作类型不受支持。')
        tags = item.get('tags', [])
        if not isinstance(tags, list) or len(tags) > 5 or not all(_short_text(tag, 24) for tag in tags):
            raise ValueError('通用预设标签无效。')
        record = dict(id=key, name=item['name'], engine=ENGINE, tags=tags)
        for field, (extension, limit) in FILE_TYPES.items():
            entry = item.get(field)
            if not isinstance(entry, dict):
                raise ValueError('通用预设缺少文件信息。')
            digest, size = entry.get('sha256'), entry.get('bytes')
            if (not isinstance(digest, str) or not re.fullmatch(r'[a-f0-9]{64}', digest)
                    or type(size) is not int or not 0 < size <= limit):
                raise ValueError('通用预设文件摘要或大小无效。')
            record[field] = dict(sha256=digest, bytes=size, name=digest+'.'+extension)
        entries[key] = record
    return entries


def _root():
    return Path(os.environ['LANGYE_CREATOR_DATA'])/'通用预设缓存'


def _open(path, timeout):
    # Callers construct paths from validated hashes. No catalogue URL or local data enters the request.
    return _http.open(Request(ORIGIN+path, headers={'User-Agent':'LangyeStudio-Presets/1'}), timeout=timeout)


def _catalogue_from(raw):
    if len(raw) > CATALOG_LIMIT:
        raise ValueError('通用预设目录过大。')
    return validate(json.loads(raw.decode('utf8')))


def _store(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        pending = Path(out.name)
        try:
            out.write(data)
        except BaseException:
            out.close()
            pending.unlink(missing_ok=True)
            raise
    try:
        os.replace(pending, path)
    finally:
        pending.unlink(missing_ok=True)


def catalogue():
    """None denotes no validated cloud list. An empty list is a valid publication."""
    global _loaded
    root = _root()
    with _lock:
        if _loaded and _loaded[0] == root and time.monotonic() - _loaded[1] < REFRESH_SECONDS:
            return _loaded[2]
        previous = _loaded[2] if _loaded and _loaded[0] == root else None
        target = root/'catalog.json'
        try:
            with _open('/catalog.json', 2.5) as response:
                raw = response.read(CATALOG_LIMIT+1)
            entries = _catalogue_from(raw)
            try:
                _store(target, raw)
            except OSError:
                pass
        except (OSError, ValueError, URLError):
            entries = previous
            if entries is None:
                try:
                    with target.open('rb') as f:
                        entries = _catalogue_from(f.read(CATALOG_LIMIT+1))
                except (OSError, ValueError):
                    pass
        _loaded = (root, time.monotonic(), entries)
        return entries


def _url(item, field):
    return '/api/shared-preset-assets/'+item[field]['name']


def cards(fallback):
    entries = catalogue()
    if entries is None:
        return [fallback]
    return [dict(id=entry['id'], name=entry['name'], tags=entry['tags'], source='cloud',
                 poster=_url(entry,'poster'), preview=_url(entry,'preview')) for entry in entries.values()]


def _asset(entry):
    target = _root()/'assets'/entry['name']
    with _assets[int(entry['sha256'][0],16)]:
        if target.is_file() and target.stat().st_size == entry['bytes']:
            with target.open('rb') as f:
                if hashlib.file_digest(f,'sha256').hexdigest() == entry['sha256']:
                    return target
        with _open('/assets/'+entry['name'], 12) as response:
            data = response.read(entry['bytes']+1)
        if len(data) != entry['bytes'] or hashlib.sha256(data).hexdigest() != entry['sha256']:
            raise ValueError('通用预设文件校验失败。')
        _store(target,data)
        return target


def media(name):
    for item in (catalogue() or {}).values():
        for field in ('poster','preview'):
            if item[field]['name'] == name:
                return _asset(item[field])
    raise ValueError('这个通用预设文件不可用。')


def guide(key):
    entries = catalogue()
    if entries is None and key == BUILTIN_ID:
        return None
    item = (entries or {}).get(key)
    if not item:
        raise ValueError('通用预设已下架或目录暂不可用，请刷新后选择。')
    try:
        return item['name'], _asset(item['guide']).read_text('utf8')
    except (OSError, ValueError, URLError) as exc:
        raise ValueError('暂时无法读取通用预设的制作规则，请刷新后重试。') from exc
