import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
import chatgpt
import tutor


class AuthTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        mock = patch.object(chatgpt, 'FILE', Path(folder.name)/'auth.json')
        mock.start()
        self.addCleanup(mock.stop)
        self.params = parse_qs(urlsplit(chatgpt.begin(8765)).query)
        self.callback = dict(state=self.params['state'][0],code='example',client_id='test')

    def test_denial_and_replay(self):
        with patch.object(chatgpt,'exchange') as exchange:
            with self.assertRaises(chatgpt.Problem):
                chatgpt.finish(dict(self.callback,error='access_denied'))
            with self.assertRaises(chatgpt.Problem):
                chatgpt.finish(self.callback)
            exchange.assert_not_called()

    def test_grant(self):
        result = dict(id_token='test',scope='resource.invoke chatgpt.tokens.use.direct',
                      access_token='fake',refresh_token='refresh',expires_in=3600)
        claims = dict(nonce=self.params['nonce'][0],sub='user')
        with patch.object(chatgpt,'exchange',return_value=result), patch.object(chatgpt.jwt,'PyJWKClient'), \
                patch.object(chatgpt.jwt,'decode',return_value=claims):
            chatgpt.finish(self.callback)
        self.assertEqual(chatgpt.FILE.stat().st_mode & 0o777, 0o600)
        self.assertEqual(chatgpt.bearer()['Authorization'],'Bearer fake')
        self.assertIn('client_id=test',chatgpt.begin(8765))
        with patch.object(chatgpt,'urlopen'):
            chatgpt.signout()
        self.assertNotIn('refresh',chatgpt.account())

    def test_missing_permission(self):
        with self.assertRaises(chatgpt.Problem):
            chatgpt.store_tokens({},dict(scope='openid profile'))

    def test_stream(self):
        stream = [b'data: '+json.dumps(event).encode() for event in [
            dict(type='response.output_text.delta',delta='{"a":1}'),dict(type='response.completed')]]
        self.assertEqual(chatgpt.read_stream(stream),dict(a=1))
        with self.assertRaises(chatgpt.Problem):
            chatgpt.read_stream(stream[:1])


class TutorTests(unittest.TestCase):
    @patch.object(chatgpt,'ask')
    def test_grade(self,ask):
        data = dict(model='test',mode='word',prompt='偶尔',reference='occasionally',
                    target='English',answer='sometimes')
        ask.return_value = dict(verdict='alternative',explanation='Same meaning.')
        self.assertEqual(tutor.grade(data),ask.return_value)
        ask.return_value = dict(verdict='invalid',explanation='Wrong')
        with self.assertRaises(ValueError):
            tutor.grade(data)

    @patch.object(chatgpt,'ask')
    def test_sentence(self,ask):
        data = dict(model='test',words=[dict(Mandarin='茶',Meaning='tea',original='我喝茶。')])
        new = dict(zh='你喜欢茶吗？',py='Nǐ xǐhuan chá ma?',en='Do you like tea?')
        ask.return_value = dict(sentences=[new])
        self.assertEqual(tutor.generate(data),[new])
        new['zh'] = '你好吗？'
        with self.assertRaises(ValueError):
            tutor.generate(data)


class ConversationTests(unittest.TestCase):
    @patch.object(chatgpt,'ask')
    def test_conversation(self,ask):
        rows = [dict(Mandarin='茶',example='喝茶')]
        notes = dict(lessons=[dict(title='Ordering',body='我要一杯茶。')])
        lines = [dict(zh=zh,py='pinyin',en='English') for zh in ('你喝什么？','我要茶。','好的。')]
        sample = dict(lines=lines,question='What does B want?',answer='Tea',distractors=['Coffee','Milk'])
        ask.return_value = sample
        result = tutor.conversation('test',rows,notes)
        self.assertCountEqual(result['choices'],['Tea','Coffee','Milk'])
        self.assertEqual(result['answer'],'Tea')
        context = ask.call_args.args[2]
        self.assertEqual(context['vocabulary'],['茶'])
        self.assertEqual(context['material'][0]['excerpt'],'我要一杯茶。')
        for change in (dict(lines=lines[:2]),dict(lines=lines*2),dict(distractors=['tea','Milk'])):
            ask.return_value = dict(sample,**change)
            with self.assertRaises(ValueError):
                tutor.conversation('test',rows,notes)
