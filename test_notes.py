import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import notes
import server
import tutor


class NotesTests(unittest.TestCase):
    def test_nested_pages_and_cycle(self):
        root, parent, child = [uuid4().hex for _ in range(3)]
        def link(uid, title):
            return f'<page url="https://notion.so/{uid}">{title}</page>'
        client = notes.Notion('test')
        with patch.object(client,'page',side_effect=[
                (link(parent,'Pattern'),False), (link(child,'Part'),False),
                ('<b>例</b>'+link(root,'Index'),False)]):
            result = client.grammar(root,[])
        self.assertEqual([x['title'] for x in result],['Pattern','Pattern › Part'])
        self.assertIn('例',result[1]['body'])

    def test_lesson_pagination_and_reuse(self):
        client = notes.Notion('test')
        def item(title):
            return dict(id=uuid4().hex,object='page',last_edited_time='now',
                        properties={'Lesson':{'title':[{'plain_text':title}]}})
        first, second = item('Lesson 9'),item('Lesson 10')
        cached = dict(id=first['id'],edited='now',title='Lesson 9',date='',body='saved')
        with patch.object(client,'request',side_effect=[
            dict(results=[first,item('Tutor lesson template')],has_more=True,next_cursor='next'),
            dict(markdown='example template',truncated=False),
            dict(results=[second],has_more=False),
            dict(markdown='例子',truncated=False)]) as request:
            rows = client.lessons(uuid4().hex,[cached])
        self.assertEqual([r['body'] for r in rows],['例子','saved'])
        self.assertEqual(request.call_args_list[2].args[1]['start_cursor'],'next')

    def test_independent_refreshes(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(server,'PRIVATE',Path(folder)), \
                patch.object(server,'SOURCE',''), patch.object(server,'TOKEN','test'), \
                patch.object(server,'SOURCES',dict(grammar='one',lessons='two')), \
                patch.object(notes.Notion,'grammar',side_effect=OSError()), \
                patch.object(notes.Notion,'lessons',return_value=[{'title':'new'}]):
            notes.write(Path(folder),'grammar',[{'title':'old'}])
            self.assertEqual(server.refresh_all(),['grammar'])
            self.assertEqual(notes.read(Path(folder),'grammar')[0]['title'],'old')
            self.assertEqual(notes.read(Path(folder),'lessons')[0]['title'],'new')

    @patch.object(tutor.chatgpt,'ask')
    def test_exercise_requires_evidence(self,ask):
        item = dict(zh='我喜欢茶。',py='Wǒ xǐhuan chá.',en='I like tea.',
                    focus='Express a preference.',evidence='喜欢')
        page = dict(id='one',title='Preferences',body='喜欢 + noun')
        data = dict(model='test',words=[dict(original='你喜欢什么？',source=dict(kind='grammar',id='one'))])
        ask.return_value = dict(sentences=[item])
        self.assertEqual(tutor.generate(data,{'grammar':[page]})[0]['sourceTitle'],'Preferences')
        item['evidence']='missing'
        with self.assertRaises(ValueError):
            tutor.generate(data,{'grammar':[page]})

    @patch.object(tutor.chatgpt,'ask')
    def test_mix_and_partial_failure(self,ask):
        material = dict(id='g',title='Preference',body='喜欢 + noun')
        lesson = dict(id='l',title='Lesson',body='喝茶')
        data = dict(model='test',words=[dict(Mandarin='茶',Meaning='tea',original='我要茶。'),
            dict(original='他喝茶。',source=dict(kind='lessons',id='l'))])
        ask.return_value = dict(sentences=[None,dict(zh='你喝茶吗？',py='Nǐ hē chá ma?',
            en='Do you drink tea?',focus='Tea',evidence='喝茶')])
        result = tutor.generate(data,dict(grammar=[material],lessons=[lesson]))
        self.assertIsNone(result[0])
        self.assertEqual(result[1]['sourceTitle'],'Lesson')
        targets = ask.call_args.args[2]['targets']
        self.assertEqual([t['material']['title'] for t in targets],['Preference','Lesson'])

    @patch.object(tutor.chatgpt,'ask')
    def test_empty_library_never_calls_model(self,ask):
        with tempfile.TemporaryDirectory() as folder, patch.object(server,'PRIVATE',Path(folder)), \
                patch.object(server,'CACHE',Path(folder)/'vocabulary.json'):
            with self.assertRaises(tutor.chatgpt.Problem):
                server.generate_round(dict(model='test',words=[]))
        ask.assert_not_called()

    @patch.object(tutor.chatgpt,'ask')
    def test_generation_from_untranslated_notes(self,ask):
        lesson = dict(id='one',title='Lesson',body='喝茶')
        data = dict(model='test',words=[dict(source=dict(kind='lessons',id='one'))])
        ask.return_value = dict(sentences=[dict(zh='你喝茶吗？',py='Nǐ hē chá ma?',
            en='Do you drink tea?',focus='Tea',evidence='喝茶')])
        self.assertEqual(tutor.generate(data,dict(lessons=[lesson]))[0]['sourceTitle'],'Lesson')
