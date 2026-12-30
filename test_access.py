import json
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlencode

import access
import server


class AccessTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        for obj, attr, value in [(access,'FILE',Path(folder.name)/'owner.json'),
                                 (server,'SESSIONS',access.Sessions()),
                                 (server,'CACHE',Path(folder.name)/'deck.json'),
                                 (server,'PRIVATE',Path(folder.name)),
                                 (server.Handler,'log_message',lambda *args:None)]:
            mock = patch.object(obj,attr,value)
            mock.start()
            self.addCleanup(mock.stop)
        http = server.ThreadingHTTPServer(('127.0.0.1',0),server.Handler)
        self.port = http.server_port
        self.addCleanup(http.server_close)
        threading.Thread(target=http.serve_forever,args=(.01,),daemon=True).start()
        self.addCleanup(http.shutdown)

    def visit(self, path, cookie='', data=None, origin=None, host=None):
        client = HTTPConnection('127.0.0.1',self.port,timeout=5)
        host = host or f'127.0.0.1:{server.PORT}'
        headers = {'Host':host,'Cookie':cookie,'Origin':origin or 'http://'+host,
                   'Content-Type':'application/x-www-form-urlencoded'}
        client.request('GET' if data is None else 'POST',path,data,headers)
        response = client.getresponse()
        payload = response.read()
        client.close()
        return response.status,response.getheader('Set-Cookie',''),payload

    def test_locked(self):
        self.assertIn(b'Locked',self.visit('/')[2])
        self.assertEqual(self.visit('/healthz')[0],200)
        self.assertIn(b'<svg',self.visit('/logo.svg')[2])
        for path in ['/deck','/activity.js','/analyzer.js','/exercises','/app.js','/practice.js','/auth/callback?state=test']:
            self.assertEqual(self.visit(path)[0],401)
        for path in ['/login','/logout','/refresh','/grade','/conversation','/generate','/models','/analyze','/follow-up']:
            self.assertEqual(self.visit(path,data='')[0],401)
        self.assertEqual(self.visit('/session',data='username=x&password=y')[0],403)

    def test_login_logout_and_rotation(self):
        password = 'example for testing only'
        access.set_owner('owner',password)
        self.assertNotIn(password,access.FILE.read_text())
        self.assertEqual(access.FILE.stat().st_mode & 0o777,0o600)
        data = urlencode(dict(username='owner',password=password))
        self.assertEqual(self.visit('/session',data=data,origin='https://example.org')[0],403)
        status,header,_ = self.visit('/session',data=data)
        self.assertEqual(status,303)
        self.assertIn('HttpOnly',header)
        self.assertIn('SameSite=Lax',header)
        cookie = header.split(';')[0]
        deck = json.loads(self.visit('/deck',cookie)[2])
        self.assertEqual(deck['rows'], [])
        self.assertEqual(deck['library'], {'grammar': [], 'lessons': []})
        self.assertEqual(self.visit('/session/end',cookie,data='')[0],303)
        self.assertEqual(self.visit('/deck',cookie)[0],401)
        cookie = self.visit('/session',data=data)[1].split(';')[0]
        access.set_owner('owner','a different passphrase')
        self.assertEqual(self.visit('/deck',cookie)[0],401)

    def test_public_login(self):
        host = 'byechinese.app'
        origin = 'https://' + host
        with patch.object(server, 'PUBLIC_ORIGIN', ''):
            self.assertEqual(self.visit('/healthz', host=host)[0], 403)
        with patch.object(server, 'PUBLIC_ORIGIN', origin):
            access.set_owner('owner', 'testing password here')
            data = urlencode(dict(username='owner', password='testing password here'))
            self.assertEqual(self.visit('/healthz', host='other.example')[0], 403)
            for wrong in ['http://' + host, 'https://other.example', 'http://127.0.0.1:8765']:
                self.assertEqual(self.visit('/session', data=data, host=host, origin=wrong)[0], 403)
            status, header, _ = self.visit('/session', data=data, host=host, origin=origin)
            self.assertEqual(status, 303)
            self.assertIn('; Secure', header)
            cookie = header.split(';')[0]
            self.assertEqual(self.visit('/deck', cookie, host=host)[0], 200)
            self.assertEqual(self.visit('/login', cookie, '', origin, host)[0], 403)
            self.assertEqual(self.visit('/auth/callback', cookie, host=host)[0], 403)
            self.assertIn('; Secure', self.visit('/session/end', cookie, '', origin, host)[1])
            self.assertNotIn('; Secure', self.visit('/session', data=data)[1])

    def test_expiry_and_throttling(self):
        access.set_owner('owner','testing password here')
        with patch.object(access,'TTL',0):
            _,token = server.SESSIONS.login('owner','testing password here')
            self.assertFalse(server.SESSIONS.valid(token))
        with patch.object(access,'derive',return_value='no match'):
            for _ in range(5):
                self.assertEqual(server.SESSIONS.login('owner','wrong')[0],401)
            self.assertEqual(server.SESSIONS.login('owner','wrong')[0],429)
