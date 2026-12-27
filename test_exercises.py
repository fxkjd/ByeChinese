import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import exercises
import notes
import server
import tutor


class CacheTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.rows = [dict(Mandarin='茶'+str(i),Meaning='tea') for i in range(11)]
        self.library = dict(grammar=[dict(id='g',title='Aspect',body='喝了茶')],lessons=[])

    @patch.object(tutor.chatgpt,'ask')
    def test_batch_resume_and_invalidation(self, ask):
        def generate(model, prompt, data):
            return dict(sentences=[dict(zh=t.get('word','喝了茶'),py='chá',en='Tea',
                                        focus='Aspect',evidence='喝了茶') for t in data['targets']])
        ask.side_effect = generate
        def fill():
            return exercises.fill(self.folder,self.rows,self.library,'model')
        self.assertTrue(fill())
        self.assertEqual([len(c.args[2]['targets']) for c in ask.call_args_list],[10,2])
        self.assertTrue(fill())
        self.assertEqual(ask.call_count,2)
        self.rows.pop()
        self.library['grammar'][0]['body'] += '。'
        cards = exercises.snapshot(self.folder,self.rows,self.library)['cards']
        self.assertEqual(len(cards),10)
        self.assertTrue(fill())
        self.assertEqual(len(ask.call_args.args[2]['targets']),1)
        self.assertEqual(ask.call_count,3)

    @patch.object(tutor,'generate')
    def test_failure_retains_completed_batches(self, generate):
        generate.side_effect = [[dict(zh='茶'+str(i),py='chá',en='Tea') for i in range(10)],OSError()]
        with self.assertRaises(OSError):
            exercises.fill(self.folder,self.rows,{},'model')
        self.assertEqual(len(exercises.snapshot(self.folder,self.rows,{})['cards']),10)
        generate.side_effect = [[dict(zh='茶10',py='chá',en='Tea')]]
        self.assertTrue(exercises.fill(self.folder,self.rows,{},'model'))
        self.assertEqual(len(generate.call_args.args[0]['words']),1)

    @patch.object(server,'CACHE_STATE','idle')
    @patch.object(server,'refresh_all',return_value=[])
    @patch.object(server.chatgpt,'account',return_value={'access':'test'})
    @patch.object(tutor.chatgpt,'ask')
    def test_refresh_background_and_opt_out(self,ask,account,refresh):
        notes.write(self.folder,'grammar',self.library['grammar'])
        ask.return_value = dict(sentences=[dict(zh='我喝了茶',py='Wǒ hē le chá',en='I drank tea',
                                               focus='Aspect',evidence='喝了茶')])
        with patch.object(server,'PRIVATE',self.folder), patch.object(server,'vocabulary',return_value=[]):
            def sync(model):
                self.assertTrue(server.SYNC_LOCK.acquire(timeout=2))
                server.sync_library(model)
                self.assertTrue(server.SYNC_LOCK.acquire(timeout=2))
                server.SYNC_LOCK.release()
            sync(None)
            ask.assert_not_called()
            sync('model')
            self.assertEqual(server.CACHE_STATE,'ready')
            sync('model')
            ask.assert_called_once()
            self.assertEqual(exercises.snapshot(self.folder,[],self.library)['cards'][0]['sentence']['zh'],'我喝了茶')
