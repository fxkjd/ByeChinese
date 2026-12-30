"""Private single-user practice server. Only public assets and study fields are served."""
import argparse
import access
import study
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlencode, urlsplit
import chatgpt
import tutor
import exercises
import notes
import threading
import getpass
import json
import os
import tempfile
from pathlib import Path
from http.client import HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
DATA = Path(os.getenv('BYECHINESE_DATA',ROOT))
CACHE = DATA / 'vocabulary.json'
SOURCE_FILE = DATA / '.private' / 'notion-source'
SOURCE = os.getenv('NOTION_DATA_SOURCE_ID') or (
    SOURCE_FILE.read_text().strip() if SOURCE_FILE.is_file() else '')
PRIVATE = DATA / '.private'
SYNC_LOCK = threading.Lock()
CACHE_STATE = 'idle'


def note_source(kind, variable):
    path = PRIVATE / (kind+'-source')
    return os.getenv(variable) or (path.read_text().strip() if path.exists() else '')


SOURCES = {'grammar':note_source('grammar','NOTION_GRAMMAR_PAGE_ID'),
           'lessons':note_source('lessons','NOTION_LESSONS_DATA_SOURCE_ID')}


def notion_token():
    """An explicitly mounted token takes precedence, with no silent fallback."""
    path = os.getenv('NOTION_TOKEN_FILE')
    if not path:
        return os.getenv('NOTION_TOKEN', '').strip()
    try:
        value = Path(path).read_text(encoding='utf-8').strip()
    except (OSError, UnicodeError):
        raise SystemExit('Cannot read NOTION_TOKEN_FILE. Check the mount and permissions.') from None
    if not value or len(value.splitlines()) != 1:
        raise SystemExit('NOTION_TOKEN_FILE must contain a single non-empty token.')
    return value


TOKEN = notion_token()
BIND = os.getenv('BYECHINESE_BIND','127.0.0.1')
PORT = int(os.getenv('PORT', '8765'))
SESSIONS = access.Sessions()
COOKIE = f'bye_session_{PORT}'
PUBLIC_ORIGIN = os.getenv('BYECHINESE_PUBLIC_ORIGIN', '')
if PUBLIC_ORIGIN and PUBLIC_ORIGIN != 'https://byechinese.app':
    raise SystemExit('BYECHINESE_PUBLIC_ORIGIN must be https://byechinese.app or unset')
ASSETS = {'/activity.js': ('activity.js', 'text/javascript'),
          '/analyzer.js': ('analyzer.js', 'text/javascript'),
          '/practice.js': ('practice.js', 'text/javascript'), '/': ('index.html', 'text/html'), '/app.js': ('app.js', 'text/javascript'),
          '/style.css': ('style.css', 'text/css'), '/hills.svg': ('hills.svg', 'image/svg+xml'),
          '/logo.svg': ('logo.svg', 'image/svg+xml')}


def read_notion():
    rows = []
    params = {'page_size': 100}
    # Notion 2026-12-01 returns only the title by default.
    query = urlencode({'filter_properties': ['title', 'Meaning', 'Pinyin', 'Example sentence']},
                      doseq=True)
    while True:
        request = Request(f'https://api.notion.com/v1/data_sources/{SOURCE}/query?{query}',
                          json.dumps(params).encode(),
                          {'Authorization': f'Bearer {TOKEN}', 'Content-Type': 'application/json',
                           'Notion-Version': '2026-12-01'})
        with urlopen(request, timeout=15) as response:
            page = json.load(response)
        for item in page['results']:
            if item['object'] != 'page':
                continue
            def field(name):
                prop = item['properties'][name]
                return ''.join(part['plain_text'] for part in prop[prop['type']]).strip()
            if field('Mandarin') and field('Meaning'):
                rows.append(dict(Mandarin=field('Mandarin'), Meaning=field('Meaning'),
                                 Pinyin=field('Pinyin'), example=field('Example sentence')))
        if not page['has_more']:
            return rows
        params['start_cursor'] = page['next_cursor']


def refresh():
    rows = read_notion()
    if not rows:
        raise ValueError('No usable vocabulary')
    with tempfile.NamedTemporaryFile('w', dir=DATA, delete=False) as temp:
        json.dump(rows, temp, ensure_ascii=False, indent=2)
    os.replace(temp.name, CACHE)


def refresh_all():
    failed = []
    errors = (OSError, KeyError, TypeError, ValueError)
    if SOURCE:
        try:
            refresh()
        except errors:
            failed.append('vocabulary')
    client = notes.Notion(TOKEN)
    for kind, source in SOURCES.items():
        if not source:
            continue
        try:
            pages = getattr(client,kind)(source,notes.read(PRIVATE,kind))
            notes.write(PRIVATE,kind,pages)
        except errors:
            failed.append(kind)
    return failed


def vocabulary():
    return json.loads(CACHE.read_text()) if CACHE.is_file() else []


def build_exercises(rows, library, model):
    global CACHE_STATE
    try:
        if not model:
            model = chatgpt.models()[0]['id']
        complete = exercises.fill(PRIVATE,rows,library,model)
        CACHE_STATE = 'ready' if complete else 'partial'
    except (chatgpt.Problem, OSError, ValueError, KeyError, TypeError, IndexError, AttributeError):
        CACHE_STATE = 'failed'
    finally:
        SYNC_LOCK.release()


def sync_library(model):
    """Transfer the refresh lock to the worker until its last batch is saved."""
    global CACHE_STATE
    worker_started = False
    try:
        failed = refresh_all()
        CACHE_STATE = 'idle'
        rows = vocabulary()
        library = {kind:notes.read(PRIVATE,kind) for kind in SOURCES}
        seeds = exercises.targets(rows,library)
        saved = exercises.read(PRIVATE,seeds)
        if (PRIVATE/'exercises.json').exists():
            notes.write(PRIVATE,'exercises',dict(sentences=saved))
        if model is not None and len(saved) < len(seeds) and chatgpt.account().get('access'):
            CACHE_STATE = 'building'
            threading.Thread(target=build_exercises,args=(rows,library,model),daemon=True).start()
            worker_started = True
        return failed
    finally:
        if not worker_started:
            SYNC_LOCK.release()


def generate_round(data, *, conversation=False):
    library = {kind:notes.read(PRIVATE,kind) for kind in SOURCES}
    rows = vocabulary()
    if not rows and not any(n.get('body') and not n.get('empty')
                            for pages in library.values() for n in pages):
        raise chatgpt.Problem('Refresh your Notion library before generating exercises.')
    if conversation:
        return tutor.conversation(data['model'], rows, library)
    return tutor.generate({**data, 'vocabulary':[r['Mandarin'] for r in rows[:300]]},library)


class Handler(BaseHTTPRequestHandler):
    def log_request(self, code='-', size='-'):
        # Never log callback codes or state.
        self.log_message('%s %s %s', self.command, self.path.split('?')[0], code)

    def session(self):
        return access.cookie_token(self.headers.get('Cookie',''), COOKIE)

    def signin(self, status=200):
        messages = {401:'Username or password incorrect.', 429:'Too many attempts. Try again in a minute.'}
        message = messages.get(status,'')
        if not access.FILE.is_file():
            message = 'Locked until the owner sets a password with access.py on the server.'
        page = (ROOT / 'public/signin.html').read_text()
        self.send(page.replace('{{message}}',message).encode(), 'text/html', status)

    def authenticate(self):
        try:
            size = int(self.headers.get('Content-Length',0))
            if not 0 < size <= 8192 or self.headers.get_content_type() != 'application/x-www-form-urlencoded':
                return self.send_error(400)
            fields = dict(parse_qsl(self.rfile.read(size).decode(), max_num_fields=2))
            username, password = fields['username'], fields['password']
        except (ValueError, KeyError):
            return self.send_error(400)
        status, token = SESSIONS.login(username,password)
        if not token:
            return self.signin(status)
        SESSIONS.discard(self.session())
        self.redirect('/',token)

    def redirect(self, target, token=None):
        self.send_response(303)
        self.send_header('Location', target)
        if token is not None:
            age = access.TTL if token else 0
            secure = '; Secure' if self.public_request() else ''
            self.send_header('Set-Cookie', f'{COOKIE}={token}; Path=/; Max-Age={age}; HttpOnly; SameSite=Lax{secure}')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.end_headers()

    def send(self, body, mime='application/json', status=200):
        self.send_response(status)
        self.send_header('Content-Type', mime + '; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def public_request(self):
        return bool(PUBLIC_ORIGIN) and self.headers.get('Host') == PUBLIC_ORIGIN.removeprefix('https://')

    def request_origin(self):
        if len(self.headers.get_all('Host', [])) != 1:
            return None
        if self.public_request():
            return PUBLIC_ORIGIN
        host = self.headers['Host']
        if host in (f'localhost:{PORT}', f'127.0.0.1:{PORT}'):
            return 'http://' + host
        return None

    def do_GET(self):
        if not self.request_origin():
            return self.send_error(403)
        if self.path not in ('/healthz','/style.css','/hills.svg','/logo.svg') and not SESSIONS.valid(self.session()):
            if self.path == '/':
                return self.signin()
            return self.send(b'{"error":"Sign in required"}', status=401)
        if urlsplit(self.path).path == '/auth/callback':
            if self.public_request():
                return self.send_error(403)
            try:
                chatgpt.finish(dict(parse_qsl(urlsplit(self.path).query)))
                result = 'connected'
            except Exception:
                result = 'failed'
            return self.redirect('/#' + result)
        if self.path in ('/progress', '/analyses'):
            return self.study_request()
        if self.path == '/session':
            return self.send(b'{}')
        if self.path == '/healthz':
            return self.send(b'{"ok":true}')
        if self.path in ASSETS:
            name, mime = ASSETS[self.path]
            return self.send((ROOT / 'public' / name).read_bytes(), mime)
        if self.path in ('/deck','/exercises'):
            state = CACHE_STATE
            rows = vocabulary()
            library = {kind:notes.read(PRIVATE,kind) for kind in SOURCES}
            cache = dict(state=state, **exercises.snapshot(PRIVATE,rows,library))
            if self.path == '/exercises':
                return self.send(json.dumps(cache).encode())
            enabled = bool(TOKEN and (SOURCE or any(SOURCES.values())))
            return self.send(json.dumps(dict(rows=rows, cache=cache, connected=enabled,
                library=library,ai=bool(chatgpt.account().get('access')))).encode())
        self.send_error(404)

    def study_request(self):
        try:
            change = None
            if self.command == 'POST':
                size = int(self.headers.get('Content-Length', 0))
                if not 0 < size <= 1048576 or self.headers.get_content_type() != 'application/json':
                    return self.send_error(400)
                change = json.loads(self.rfile.read(size))
                if not isinstance(change, dict):
                    return self.send_error(400)
            result = study.access(PRIVATE, self.path[1:], change)
        except study.Conflict:
            return self.send(b'{"error":"Changed in another browser. Reload to continue."}', status=409)
        except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
            return self.send(b'{"error":"Invalid study data"}', status=400)
        except OSError:
            return self.send(b'{"error":"Study storage unavailable"}', status=503)
        self.send(json.dumps(result).encode())

    def ai_request(self):
        try:
            if self.path == '/logout':
                result = chatgpt.signout()
            elif self.path == '/models':
                result = chatgpt.models()
            else:
                size = int(self.headers.get('Content-Length',0))
                limit = 80000 if self.path == '/follow-up' else 32768
                if not 0 < size <= limit or self.headers.get_content_type() != 'application/json':
                    return self.send_error(400)
                data = json.loads(self.rfile.read(size))
                actions = {'/conversation':lambda data: generate_round(data, conversation=True),
                           '/grade':tutor.grade, '/generate':generate_round,
                           '/analyze':tutor.analyze, '/follow-up':tutor.follow_up}
                result = actions[self.path](data)
        except chatgpt.Problem as error:
            message = str(error)
        except HTTPError as error:
            message = {429:'ChatGPT usage limit reached. Check Manage usage.',
                       401:'Sign in again to renew ChatGPT access.',
                       403:'Check ChatGPT plan permissions.',
                       400:'ChatGPT rejected the request. Check sign-in or try another model.'}.get(
                       error.code, 'ChatGPT is unavailable. Try again later.')
        except (ValueError, KeyError, TypeError, AttributeError):
            message = 'Unexpected response format. Try again.'
        except (OSError, HTTPException):
            message = 'Could not reach ChatGPT. Check your connection.'
        else:
            return self.send(json.dumps(result).encode())
        self.send(json.dumps(dict(error=message)).encode(), status=502)

    def do_POST(self):
        origin = self.request_origin()
        if not origin or self.headers.get_all('Origin') != [origin]:
            return self.send_error(403)
        if self.path == '/session':
            return self.authenticate()
        if self.path == '/session/end':
            SESSIONS.discard(self.session())
            return self.redirect('/', '')
        if not SESSIONS.valid(self.session()):
            return self.send(b'{"error":"Sign in required"}', status=401)
        if self.path in ('/progress', '/analyses'):
            return self.study_request()
        if self.path == '/login':
            if self.public_request():
                return self.send_error(403)
            return self.redirect(chatgpt.begin(PORT))
        if self.path in ('/models','/grade','/conversation','/generate','/logout','/analyze','/follow-up'):
            return self.ai_request()
        if self.path != '/refresh' or not (TOKEN and (SOURCE or any(SOURCES.values()))):
            return self.send_error(403)
        if not SYNC_LOCK.acquire(blocking=False):
            return self.send(b'{"error":"Already refreshing"}',status=409)
        failed = sync_library(self.headers.get('X-Exercise-Model'))
        self.send(json.dumps({'failed':failed}).encode())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--notion', action='store_true', help='Prompt privately for a Notion token')
    args = parser.parse_args()
    with ThreadingHTTPServer((BIND, PORT), Handler) as server:
        if args.notion:
            TOKEN = getpass.getpass('Notion token: ').strip()
            if not TOKEN:
                parser.error('A token is required with --notion')
        if TOKEN and not (SOURCE or any(SOURCES.values())):
            parser.error('Set a Notion vocabulary, grammar or lessons source ID.')
        print(f'Open http://127.0.0.1:{PORT}')
        server.serve_forever()
