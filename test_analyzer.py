import unittest
from unittest.mock import patch

import tutor


@patch.object(tutor.chatgpt,'ask')
class AnalyzerTests(unittest.TestCase):
    def setUp(self):
        self.result = dict(language='en',zh='我喝茶。',py='Wǒ hē chá.',en='I drink tea.',
            vocabulary=[dict(term='喝茶',explanation='Drink tea')],
            grammar=[dict(term='Subject + verb + object',explanation='我 comes before 喝.')])

    def test_translation(self,ask):
        ask.return_value = self.result
        self.assertEqual(tutor.analyze(dict(model='test',phrase='I drink tea.')),self.result)
        self.assertEqual(ask.call_args.args[2],{'phrase':'I drink tea.'})

    def test_diagram_annotations(self,ask):
        self.result['vocabulary'] = [
            dict(term='我',py='wǒ',gloss='I',explanation='The subject.'),
            dict(term='喝茶',py='hē chá',gloss='drink tea',explanation='The action.')]
        self.result['grammar'][0]['example'] = '我喝茶'
        ask.return_value = self.result
        data = dict(model='test',phrase='I drink tea.')
        self.assertEqual(tutor.analyze(data),self.result)
        self.result['vocabulary'][0]['gloss'] = []
        self.assertNotIn('gloss',tutor.analyze(data)['vocabulary'][0])

    def test_mandarin_correction_requires_reason(self,ask):
        self.result['language'] = 'zh'
        ask.return_value = self.result
        self.assertEqual(tutor.analyze(dict(model='test',phrase='我喝茶。')),self.result)
        data = dict(model='test',phrase='我茶喝。')
        with self.assertRaises(KeyError):
            tutor.analyze(data)
        self.result['reason'] = 'Place the verb before the object.'
        self.assertEqual(tutor.analyze(data),self.result)

    def test_invalid_input_and_incomplete_output(self,ask):
        with self.assertRaises(ValueError):
            tutor.analyze(dict(model='test',phrase=' '))
        ask.assert_not_called()
        ask.return_value = {'invalid':True}
        with self.assertRaises(tutor.chatgpt.Problem):
            tutor.analyze(dict(model='test',phrase='123'))
        ask.return_value = dict(self.result,grammar=[])
        with self.assertRaises(ValueError):
            tutor.analyze(dict(model='test',phrase='I drink tea.'))

    def test_context_for_successive_questions(self,ask):
        ask.return_value = dict(answer='喝 means drink.')
        data = dict(model='test',analysis='我喝茶。',question='What does 喝 mean?',recent='Why is 茶 last?')
        self.assertEqual(tutor.follow_up(data),ask.return_value)
        self.assertEqual(ask.call_args.args[2],{k:v for k,v in data.items() if k != 'model'})
