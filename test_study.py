import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import access
import server
import study


class StudyTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def test_import_and_round(self):
        def progress(change=None):
            return study.access(self.folder, 'progress', change)

        legacy = dict(action='import', source='A', schedule={'old':dict(level=1, due=1)},
                      scores=['old'], settings={'cacheOnSync':False})
        progress(legacy)
        progress(legacy)
        first = progress()
        checkpoint = dict(deck=[dict(key='one'),dict(key='two')], index=1, misses=[])
        review = dict(action='review', version=first['version'], mode={'phrase':True},
                      key='one', correct=True, round=checkpoint)
        progress(review)
        progress(dict(action='settings', values={'voice':'auto'}))
        with self.assertRaises(study.Conflict):
            progress(review)
        resumed = progress()
        self.assertEqual(resumed['round'], checkpoint)
        self.assertEqual(resumed['settings'], dict(phrase=True, voice='auto', cacheOnSync=False))
        self.assertEqual(resumed['schedule']['one']['level'], 1)
        progress(dict(review, version=resumed['version'], key='two', correct=False,
                      round=None, score='1/2', day='2026-12-30'))
        self.assertEqual(progress()['days'], ['2026-12-30'])
        self.assertEqual(progress()['scores'], ['1/2','old'])
        self.assertIsNone(progress()['round'])
        self.assertEqual(progress()['schedule']['two']['level'], 0)
        self.assertEqual((self.folder/'progress.json').stat().st_mode & 0o777, 0o600)

    def test_conversation_preserves_round_and_dates(self):
        checkpoint = dict(deck=[dict(key='one')], index=0, misses=[])
        study.access(self.folder,'progress',dict(action='round',mode={},version=0,round=checkpoint))
        event = dict(action='conversation',day='2026-12-30',score='1/1',legacyDays=['2026-12-29'])
        for _ in range(31):
            data = study.access(self.folder,'progress',event)
        self.assertEqual(data['days'], ['2026-12-29','2026-12-30'])
        self.assertEqual(len(data['scores']),30)
        self.assertEqual(data['round'],checkpoint)
        self.assertEqual(data['version'],1)
        with self.assertRaises(ValueError):
            study.access(self.folder,'progress',dict(event,day='2026-02-31'))

    def test_history(self):
        def history(change=None):
            return study.access(self.folder, 'analyses', change)

        entry = dict(input='茶', date=123, result=dict(vocabulary=[], grammar=[]), turns=[])
        add = dict(action='add', id='abc', entry=entry)
        history(add)
        append = dict(action='append', id='abc', turn=dict(question='茶?', answer='tea'))
        history(append)
        history(add)
        history(append)
        self.assertEqual(len(history()), 1)
        self.assertEqual(len(history()[0]['turns']), 2)
        history(dict(action='clear'))
        self.assertEqual(history(), [])
        with self.assertRaises(study.Conflict):
            history(append)

    def test_two_sessions(self):
        # Exercise the actual HTTP parser and session validation without a listener.
        with patch.object(server, 'PRIVATE', self.folder), patch.object(server, 'SESSIONS', access.Sessions()), \
                patch.object(access, 'FILE', self.folder/'owner.json'), patch.object(server.Handler,'log_message'):
            password = 'example for testing only'
            access.set_owner('test', password)
            a, b = [server.SESSIONS.login('test', password)[1] for _ in range(2)]
            self.assertNotEqual(a,b)
            for route in ['progress','analyses']:
                self.assertEqual(self.visit(route,'')[0],401)
                self.assertEqual(self.visit(route,'',{})[0],401)
                self.assertEqual(self.visit(route,a,{},'https://example.com')[0],403)
                self.assertEqual(self.visit(route,a,{})[0],400)
            change = dict(action='settings', values={'evaluate':False})
            self.assertEqual(self.visit('progress',a,change)[0],200)
            self.assertFalse(self.visit('progress',b)[1]['settings']['evaluate'])

    def visit(self, route, token, change=None, origin=None):
        host = f'127.0.0.1:{server.PORT}'
        body = json.dumps(change) if change is not None else ''
        raw = (f'{"POST" if body else "GET"} /{route} HTTP/1.0\r\nHost: {host}\r\n'
               f'Origin: {origin or "http://"+host}\r\nCookie: {server.COOKIE}={token}\r\n'
               f'Content-Type: application/json\r\nContent-Length: {len(body)}\r\n\r\n{body}')
        output = bytearray()

        class Connection:
            def makefile(self, *args):
                return io.BytesIO(raw.encode())

            def sendall(self, data):
                output.extend(data)

        server.Handler(Connection(), ('127.0.0.1',1), None)
        status = int(output.split()[1])
        return status, json.loads(output.split(b'\r\n\r\n')[1]) if status == 200 else None
