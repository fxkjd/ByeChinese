"""Read-only curriculum sync. Only follow child pages inside the grammar tree."""
import html
import json
import os
import re
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen
from uuid import UUID


def clean(markdown):
    text = re.sub(r'<(?:br\b[^>]*|/tr|/li|/p)>', '\n', markdown, flags=re.I)
    text = re.sub(r'</td>\s*<td[^>]*>', ' · ', text)
    text = re.sub(r'<li[^>]*>\s*', '• ', text)
    text = re.sub(r'</?[a-zA-Z][^>]*>', '', text)
    text = re.sub(r'!?\[([^\]]*)\]\(https?://[^)]*\)', r'\1', text)
    text = re.sub(r'(?m)^\s*#{1,6} +', '\n', text.replace('**',''))
    lines = [line.strip() for line in html.unescape(text).splitlines()]
    return re.sub(r'\n{3,}', '\n\n', '\n'.join(line for line in lines if line not in ('•','---'))).strip()


def links(markdown):
    for url, title in re.findall(r'<page\b[^>]*?url="([^"]+)"[^>]*>(.*?)</page>', markdown, re.S):
        match = re.search(r'([0-9a-fA-F-]{32,36})$', urlsplit(url).path.rstrip('/'))
        if match:
            yield UUID(match[1].lstrip('-')).hex, clean(title)


class Notion:
    def __init__(self, token):
        self.headers = {'Authorization': 'Bearer '+token, 'Notion-Version':'2026-12-01',
                        'Content-Type':'application/json'}
        self.last = 0

    def request(self, route, payload=None):
        req = Request('https://api.notion.com/v1/'+route,
                      json.dumps(payload).encode() if payload is not None else None, self.headers)
        for attempt in range(3):
            time.sleep(max(0, self.last + .36 - time.monotonic()))
            self.last = time.monotonic()
            try:
                with urlopen(req, timeout=20) as response:
                    return json.load(response)
            except HTTPError as exc:
                if exc.code != 429 or attempt == 2:
                    raise
                time.sleep(int(exc.headers.get('Retry-After','2')))

    def page(self, uid):
        data = self.request(f'pages/{uid}/markdown')
        if data.get('truncated'):
            raise ValueError('Truncated page')
        return data['markdown'], bool(data.get('unknown_block_ids'))

    def grammar(self, root, previous):
        root = UUID(root).hex
        visited = {root}
        result = []
        def visit(markdown, prefix):
            for uid, name in links(markdown):
                if uid in visited:
                    continue
                visited.add(uid)
                body, partial = self.page(uid)
                title = prefix + name
                result.append(dict(id=uid,title=title,body=clean(body),partial=partial))
                visit(body, title+' › ')
        visit(self.page(root)[0], '')
        return result

    def lessons(self, source, previous):
        templates = set()
        cached = {item['id']:item for item in previous}
        result = []
        query = urlencode({'filter_properties':['title','Date','Topic','Status','Key takeaway']},doseq=True)
        route = f'data_sources/{UUID(source)}/query?{query}'
        params = {'page_size':100}
        while True:
            batch = self.request(route,params)
            for item in batch['results']:
                if item['object'] != 'page':
                    continue
                props = item['properties']
                def plain(field, kind='rich_text'):
                    return ''.join(t['plain_text'] for t in props.get(field,{}).get(kind,[])).strip()
                title = plain('Lesson','title')
                if not title:
                    continue
                uid = UUID(item['id']).hex
                if 'template' in title.casefold():
                    template, _ = self.page(uid)
                    templates.add(clean(template))
                    continue
                old = cached.get(uid,{})
                edited = item.get('last_edited_time')
                if edited and old.get('edited') == edited and not old.get('partial'):
                    result.append(old)
                    continue
                markdown, partial = self.page(uid)
                result.append(dict(id=uid,title=title,body=clean(markdown),edited=edited,partial=partial,
                    date=(props.get('Date',{}).get('date') or {}).get('start',''),
                    status=(props.get('Status',{}).get('select') or {}).get('name',''),
                    topics=[x['name'] for x in props.get('Topic',{}).get('multi_select',[])],
                    takeaway=plain('Key takeaway')))
            if not batch['has_more']:
                break
            params['start_cursor'] = batch['next_cursor']
        for row in result:
            row['empty'] = not row['body'] or row['body'] in templates
        def order(row):
            number = re.search(r'\d+', row['title'])
            return (int(number[0]) if number else 0,row['date'])
        return sorted(result,key=order,reverse=True)


def read(folder, kind):
    path = folder / (kind+'.json')
    return json.loads(path.read_text()) if path.exists() else []


def write(folder, kind, entries):
    if not entries:
        raise ValueError('No pages returned')
    folder.mkdir(mode=0o700,parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile('w',dir=folder,delete=False) as out:
        json.dump(entries,out,ensure_ascii=False)
    os.replace(out.name,folder/(kind+'.json'))
