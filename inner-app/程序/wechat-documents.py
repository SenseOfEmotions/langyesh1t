"""Bounded document rendering. Only accept data on stdin, never commands or paths."""
import io
import json
from pathlib import Path
import re
import sys
import unicodedata

sys.path.insert(0, str(Path(__file__).resolve().parent / '微信文档依赖'))
FONT = 'Microsoft YaHei'
INK = '172A3D'
MINT = '006C60'


def units(text):
    return sum(2 if unicodedata.east_asian_width(c) in 'FWA' else 1 for c in text)


def fit_title(title, maximum):
    if units(title) <= maximum:
        return title
    while title and units(title) > maximum-2:
        title = title[:-1]
    return title + '…'


def powerpoint(data, output):
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE
    from pptx.util import Inches, Pt
    prs = Presentation()
    prs.slide_width = Inches(13 + 1/3)
    prs.slide_height = Inches(7.5)
    prs.core_properties.title = data['title']
    prs.core_properties.author = '朗夜帧'
    prs.core_properties.last_modified_by = '朗夜帧'

    def color(value):
        return RGBColor.from_string(value)

    def box(x, y, width, height, fill):
        shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(width), Inches(height))
        shape.fill.solid()
        shape.fill.fore_color.rgb = color(fill)
        shape.line.fill.background()

    def label(value, x, y, w, h, size, foreground=INK, bold=False):
        shape = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
        frame = shape.text_frame
        frame.word_wrap = True
        frame.margin_top = frame.margin_bottom = frame.margin_left = frame.margin_right = 0
        frame.vertical_anchor = MSO_ANCHOR.MIDDLE
        frame.auto_size = MSO_AUTO_SIZE.NONE
        para = frame.paragraphs[0]
        para.line_spacing = 1.1
        para.space_before = para.space_after = Pt(0)
        run = para.add_run()
        run.text = value
        run.font.name = FONT
        run.font.size = Pt(size)
        run.font.bold = bold
        run.font.color.rgb = color(foreground)

    # Break dense pages into editable continuations instead of shrinking text.
    pages = []
    for entry in data['slides']:
        items = []
        for value in entry['points']:
            line = ''
            for c in value.replace('\n', ' '):
                if units(line+c) > 88:
                    items.append(line)
                    line = ''
                line += c
            if line.strip():
                items.append(line.strip())
        for start in range(0, len(items), 4):
            pages.append((entry['title'] + ('（续）' if start else ''), items[start:start+4]))
    if not pages or len(pages) > 48:
        raise ValueError('invalid slide count')
    for i, (title, points) in enumerate(pages):
        slide = prs.slides.add_slide(prs.slide_layouts[6])
        dark = i == 0
        fill, fg, muted, accent, line = (('102C38', 'F8FCFB', 'B3CFCE', '7BE7C3', '36525C') if dark else
                                          ('F8FAFA', INK, '54687C', MINT, 'D4E2E3'))
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb = color(fill)
        box(.73, .57, .35, .085, accent)
        label(fit_title(data['title'], 78), 1.26, .4, 10, .39, 13, muted)
        label(f'{i+1:02} / {len(pages):02}', 11.44, .38, 1.25, .44, 14, accent, True)
        label(title, .72, .91, 11.9, 1.24, 33 if units(title) <= 44 else 25, fg, True)
        gap = min(1.45, 4.68 / len(points))
        for j, point in enumerate(points):
            top = 2.34 + j * gap
            box(.77, top, 11.76, .014, line)
            label(f'{j+1:02}', .77, top+.06, .78, gap-.12, 16, accent, True)
            label(point, 1.61, top+.03, 10.82, gap-.07, 19 if units(point) < 69 else 17, fg)
    prs.save(output)


def word(data, output):
    from docx import Document
    from docx.shared import Pt, RGBColor, Cm
    from docx.oxml.ns import qn
    doc = Document()
    doc.core_properties.author = '朗夜帧'
    doc.core_properties.title = data['title']
    doc.core_properties.last_modified_by = '朗夜帧'
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Cm(21), Cm(29.7)
    sec.top_margin, sec.bottom_margin = Cm(2.15), Cm(2.2)
    sec.left_margin = sec.right_margin = Cm(2.4)

    def line(value, size, color, bold=False, style=None):
        p = doc.add_paragraph(style=style)
        p.paragraph_format.line_spacing = 1.45
        p.paragraph_format.space_after = Pt(8)
        p.paragraph_format.keep_with_next = bold
        run = p.add_run(value)
        run.font.name = FONT
        run._element.rPr.rFonts.set(qn('w:eastAsia'), FONT)
        run.font.size = Pt(size)
        run.font.color.rgb = RGBColor.from_string(color)
        run.bold = bold
    line(data['title'], 22, INK, True, 'Title')
    for s in data['text'].splitlines():
        s = s.strip()
        if not s or s.lstrip('# ') == data['title']:
            continue
        heading = re.match(r'^#{1,4}\s+(.+)', s)
        if heading:
            line(heading[1], 15, MINT, True, 'Heading 1')
        elif s.startswith(('- ', '* ')):
            line(s[2:], 11, INK, style='List Bullet')
        else:
            line(s, 11, INK)
    doc.save(output)


def spreadsheet(data, output):
    import xlsxwriter
    wb = xlsxwriter.Workbook(output, {'in_memory': True, 'strings_to_formulas': False, 'strings_to_urls': False})
    wb.set_properties({'title': data['title'], 'author': '朗夜帧'})
    worksheet = wb.add_worksheet('数据')
    worksheet.hide_gridlines(2)
    worksheet.freeze_panes(1, 0)
    worksheet.set_tab_color('#'+MINT)
    styles = []
    for color, background, bold in [('FFFFFF', MINT, True), (INK, 'F0F6F5', False), (INK, 'FFFFFF', False)]:
        styles.append(wb.add_format({'font_name': FONT, 'font_size': 11, 'font_color': '#'+color, 'bold': bold,
                                     'bg_color': '#'+background, 'valign': 'vcenter', 'text_wrap': True,
                                     'align': 'left', 'indent': 1}))
    rows = data['rows']
    count = max(map(len, rows))
    for c in range(count):
        width = max((units(str(r[c])) for r in rows if c < len(r)), default=0)
        worksheet.set_column(c, c, min(54, max(14, width+5)))
    for i, row in enumerate(rows):
        longest = max((units(str(v)) for v in row), default=0)
        worksheet.set_row(i, min(260, 29+18*(longest//51)))
        style = styles[0 if not i else 1+i%2]
        for j, value in enumerate(row):
            if isinstance(value, (float, int)) and not isinstance(value, bool):
                worksheet.write_number(i, j, value, style)
            else:
                # Even a formula-like string or URL remains plain text.
                worksheet.write_string(i, j, str(value), style)
    worksheet.autofilter(0, 0, len(rows)-1, count-1)
    wb.close()


def pdf_text(raw, preview=False):
    from pypdf import PdfReader
    if len(raw) > (100 if preview else 12)*1024**2 or not raw.startswith(b'%PDF-'):
        raise ValueError()
    reader = PdfReader(io.BytesIO(raw), strict=True)
    if reader.is_encrypted or not preview and len(reader.pages) > 60:
        raise ValueError()
    pages, length = [], 0
    for index, page in enumerate(reader.pages):
        if index >= 60:
            break
        text = (page.extract_text() or '').strip()
        length += len(text)
        if length > 24000:
            if preview:
                pages.append(text)
                break
            raise ValueError()
        if text:
            pages.append(text)
    if not pages:
        raise ValueError()
    return '\n'.join(pages).encode('utf-8')


def excerpt(suffix, raw):
    if suffix == '.pdf':
        text = pdf_text(raw, preview=True).decode('utf-8')
    elif suffix in ('.pptx', '.docx', '.xlsx', '.odt', '.odp', '.ods', '.epub'):
        import runpy
        office = runpy.run_path(str(Path(__file__).resolve().with_name('agent-office.py')))
        try:
            text = office['extract_content'](raw, suffix)
        except office['TooLong'] as exc:
            text = exc.args[0] if exc.args else ''
    else:
        raise ValueError()
    return text[:24000].encode('utf-8')


if __name__ == '__main__':
    mode = sys.argv[1]
    if mode.startswith('preview.'):
        result = excerpt(mode[7:], sys.stdin.buffer.read(100*1024**2 + 1))
    elif mode == 'pdf':
        result = pdf_text(sys.stdin.buffer.read(12*1024**2 + 1))
    else:
        payload = json.loads(sys.stdin.buffer.read(1024*1024 + 1).decode('utf-8'))
        buf = io.BytesIO()
        {'pptx': powerpoint, 'docx': word, 'xlsx': spreadsheet}[mode](payload, buf)
        result = buf.getvalue()
    sys.stdout.buffer.write(result)
