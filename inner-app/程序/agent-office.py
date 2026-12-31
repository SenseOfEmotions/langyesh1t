"""Extract bounded text from the selected OOXML parts. No app or macro runs."""
from pathlib import Path
from xml.etree import ElementTree as XML
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile
import hashlib
import io
import json
import re
import sys


class TooLong(Exception):
    pass


def extract(argument):
    expected, _, filename = argument.partition(':')
    file = Path(filename)
    if (file.name != filename or ':' in filename or not filename.startswith('参考_')
            or file.is_symlink() or file.stat().st_size > 24 * 1024**2):
        raise ValueError()
    content = file.read_bytes()
    if hashlib.sha256(content).hexdigest() != expected:
        raise ValueError()
    return extract_content(content, file.suffix.lower())


def extract_content(content, suffix):
    """Read already verified bytes. Never extract files or follow relationships."""
    # Bound the central directory before ZipFile constructs its table.
    end = content.rfind(b'PK\x05\x06', max(0, len(content)-65557))
    if (end < 0 or end+22 > len(content)
            or int.from_bytes(content[end+10:end+12], 'little') > 4096
            or int.from_bytes(content[end+12:end+16], 'little') > 1024**2
            or content[end-20:end-16] == b'PK\x06\x07'):
        raise ValueError()
    lines, size, budget = [], 0, 8 * 1024**2

    def add(text):
        nonlocal size
        if not text.strip():
            return
        size += len(text) + bool(lines)
        if size > 24000:
            raise TooLong(('\n'.join(lines) + '\n' + text)[:24000])
        lines.append(text)

    with ZipFile(io.BytesIO(content)) as archive:
        def read(name):
            nonlocal budget
            info = archive.getinfo(name)
            if (info.file_size > budget or info.flag_bits & 1
                    or info.compress_type not in (ZIP_DEFLATED, ZIP_STORED)):
                raise ValueError()
            with archive.open(info) as source:
                data = source.read(budget + 1)
            budget -= len(data)
            if budget < 0 or b'\0' in data or b'<!DOCTYPE' in data or b'<!ENTITY' in data:
                raise ValueError()
            return XML.fromstring(data)

        def parts(pattern):
            return sorted((name for name in archive.namelist() if re.fullmatch(pattern, name)),
                          key=lambda name: int(re.search(r'\d+', name).group()))

        def words(node):
            return ''.join(t.text or '' for t in node.iter() if t.tag.split('}')[-1] == 't')

        if suffix in ('.docx', '.pptx'):
            for part in ['word/document.xml'] if suffix == '.docx' else parts(r'ppt/slides/slide\d+\.xml'):
                for node in read(part).iter():
                    if node.tag.split('}')[-1] == 'p':
                        add(words(node))
        elif suffix == '.xlsx':
            shared = [words(node) for node in read('xl/sharedStrings.xml')] if 'xl/sharedStrings.xml' in archive.namelist() else []
            for sheet in parts(r'xl/worksheets/sheet\d+\.xml'):
                root = read(sheet)
                for row in root.findall('.//{*}row'):
                    cells, count = [], 0
                    for cell in row.findall('{*}c'):
                        value = cell.findtext('{*}v', default='')
                        if cell.get('t') == 's':
                            if not value.isdecimal():
                                raise ValueError()
                            value = shared[int(value)]
                        elif cell.get('t') == 'inlineStr':
                            value = words(cell)
                        count += len(value) + 1
                        if count > 24001:
                            raise TooLong(('\n'.join(lines) + '\n' + '\t'.join(cells) + '\t' + value)[:24000])
                        cells.append(value)
                    add('\t'.join(cells))
        elif suffix in ('.odt', '.odp', '.ods', '.epub'):
            names = ['content.xml'] if suffix != '.epub' else [
                n for n in archive.namelist() if n.lower().endswith(('.xhtml', '.html'))][:80]
            for part in names:
                for node in read(part).iter():
                    if node.tag.split('}')[-1] in ('p', 'h', 'h1', 'h2', 'h3', 'li', 'td'):
                        add(''.join(node.itertext()))
    return '\n'.join(lines)


if __name__ == '__main__':
    results, total = [], 0
    for item in sys.argv[1:13]:
        try:
            text = extract(item)
            total += len(text)
            if total > 24000:
                raise TooLong()
            results.append({'text': text})
        except TooLong:
            results.append({'long': True})
            break
        except Exception:
            results.append({})
    print(json.dumps(results, ensure_ascii=False))
