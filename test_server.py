import json
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
import server


class SyncTests(unittest.TestCase):
    def test_pagination(self):
        def page(word, more):
            props = {}
            for name, value in [('Mandarin', word), ('Pinyin', ''), ('Meaning', 'hello'),
                                ('Example sentence', '')]:
                kind = 'title' if name == 'Mandarin' else 'rich_text'
                props[name] = {'type': kind, kind: [{'plain_text': value}]}
            return BytesIO(json.dumps(dict(results=[dict(object='page', properties=props)],
                                           has_more=more, next_cursor='second')).encode())
        with patch.object(server, 'urlopen', side_effect=[page('你好', True), page('您好', False)]) as request:
            self.assertEqual([r['Mandarin'] for r in server.read_notion()], ['你好', '您好'])
            for call in request.call_args_list:
                query = parse_qs(urlsplit(call.args[0].full_url).query)
                self.assertCountEqual(query['filter_properties'],
                                      ['title', 'Meaning', 'Pinyin', 'Example sentence'])
            self.assertEqual(json.loads(request.call_args.args[0].data)['start_cursor'], 'second')

    def test_empty_refresh_preserves_cache(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(server, 'read_notion', return_value=[]):
            with patch.object(server, 'CACHE', Path(folder) / 'cache') as cache:
                cache.write_text('previous')
                with self.assertRaises(ValueError):
                    server.refresh()
                self.assertEqual(cache.read_text(), 'previous')


class TokenTests(unittest.TestCase):
    def test_environment_is_optional(self):
        with patch.dict('os.environ', {}, clear=True):
            self.assertFalse(server.notion_token())
        with patch.dict('os.environ', {'NOTION_TOKEN':'  example  '}, clear=True):
            self.assertEqual(server.notion_token(), 'example')

    def test_file_takes_precedence_and_rejects_bad_mounts(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'token'
            with patch.dict('os.environ', {'NOTION_TOKEN':'fallback', 'NOTION_TOKEN_FILE':str(path)}):
                with self.assertRaisesRegex(SystemExit, 'Cannot read'):
                    server.notion_token()
                for bad in ('  ', 'first\nsecond'):
                    path.write_text(bad)
                    with self.assertRaisesRegex(SystemExit, 'single non-empty'):
                        server.notion_token()
                path.write_text('from-file\n')
                self.assertEqual(server.notion_token(), 'from-file')
