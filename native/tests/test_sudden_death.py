"""Round-End Sudden Death on the Qt desk, against the real server (offscreen): simulated teams finish a round level, only
they can answer the tie-breaker, the desk shows how close each was and who won, the TV has its own view, and the editor
adds, edits, reorders, checks and saves the tie-breakers."""
import json
import os
import sys
import unittest
from pathlib import Path

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')
os.environ.setdefault('BEERMAT_MUTE', '1')
sys.path.insert(0, str(Path(__file__).resolve().parent))
from PySide6.QtCore import QObject                    # noqa: E402
from test_desk import DeskCase, http, wait            # noqa: E402
from test_settings_layout import pump                 # noqa: E402

TEXT = {'type': 'text', 'seconds': 60, 'points': 2, 'answer': 'yes'}
QUIZ = {'title': 'Sudden quiz', 'rounds': [{'id': 'r1', 'title': 'Round 1', 'questions': [{'id': 'a', 'text': 'First?', **TEXT}]},
                                           {'id': 'r2', 'title': 'Round 2', 'questions': [{'id': 'b', 'text': 'Second?', **TEXT}]}],
        'suddenDeath': {'enabled': True, 'questions': [{'id': 's1', 'text': 'How tall is the Eiffel Tower?', 'answer': '330', 'unit': 'metres'},
                                                       {'id': 's2', 'text': 'How many steps has the Monument?', 'answer': '311'}]}}


class SuddenDeathTest(DeskCase):
    def load(self):
        desk = self.desk
        desk.start()
        wait(lambda: desk.connected and desk.view.get('phase'), what='the desk')
        self.quiz_file.write_text(json.dumps(QUIZ), encoding='utf-8')
        desk.loadQuizConfirmed(str(self.quiz_file))
        wait(lambda: desk.view.get('title') == 'Sudden quiz' and desk.view.get('suddenDeath'), timeout=30, what='the quiz to load', log=self.toasts)

    def sim(self, name, action):
        return http(self.desk.server.info['port'], 'host/rehearsal/team', {'name': name, 'action': action}, self.desk.api.session)['result']

    def sudden(self):
        return self.desk.view.get('suddenDeath') or {}

    def test_a_tie_is_played_from_the_desk(self):
        desk = self.desk
        self.load()
        self.assertIsNone(self.sudden()['status'])
        desk.startRehearsalWith({'teams': 3, 'auto': False})
        wait(lambda: len(desk.view.get('sims', [])) == 3 and all(t['connected'] for t in desk.view['sims']), timeout=20, what='three teams', log=self.toasts)
        one, two, three = [t['name'] for t in desk.view['sims']]
        wait(lambda: not desk.busy, what='the desk to be free')
        desk.next()
        wait(lambda: desk.view['raw'].get('live'), what='the question', log=self.toasts)
        for name, action in ((one, 'right'), (two, 'right'), (three, 'wrong')):
            self.assertTrue(self.sim(name, action)['ok'])
        wait(lambda: not desk.busy, what='the desk to be free')
        desk.closeAnswers()
        wait(lambda: self.sudden().get('status') == 'ready' and not desk.busy, what='the tie', log=self.toasts)
        self.assertEqual({t['name'] for t in self.sudden()['teams']}, {one, two})
        self.assertEqual(desk.view['next']['label'], 'Sudden Death: ask the tie-breaker')
        pump(10)
        self.assertTrue(self.window.findChild(QObject, 'suddenStart').property('visible'))
        self.shot('sudden-ready')
        desk.live.suddenDeath('replace')
        wait(lambda: self.sudden()['next']['id'] == 's2' and not desk.busy, what='another tie-breaker', log=self.toasts)
        desk.live.suddenDeath('replace')
        wait(lambda: self.sudden()['next']['id'] == 's1' and not desk.busy, what='the first again', log=self.toasts)

        desk.next()
        wait(lambda: self.sudden().get('status') == 'answering' and not desk.busy, what='the tie-breaker', log=self.toasts)
        self.assertEqual((desk.view['question']['answer'], desk.view['question']['seconds']), ('330 metres', 30))
        self.assertFalse(self.sim(three, 'right')['ok'], 'a team that isn’t level is refused')
        self.assertTrue(self.sim(one, 'right')['ok'])
        wait(lambda: sum(t['answered'] for t in self.sudden()['eligible']) == 1, what='one answer')
        desk.closeAnswers()
        wait(lambda: self.sudden().get('status') == 'won' and not desk.busy, what='the winner', log=self.toasts)
        self.assertEqual(self.sudden()['winner']['name'], one)
        self.assertEqual([a['name'] for a in self.sudden()['answers']], [one])   # the other sent nothing: not a zero
        self.assertEqual(self.sudden()['answers'][0]['distance'], abs(float(self.sudden()['answers'][0]['value']) - 330))
        self.assertEqual(sorted(t['score'] for t in desk.view['teams']), [0, 2, 3])
        self.assertEqual(desk.view['next']['step'], 'show')
        pump(10)
        self.shot('sudden-won')
        # Corrected with the usual marking: the point moves.
        desk.markLive(next(t['id'] for t in desk.view['teams'] if t['name'] == two), 1)
        wait(lambda: self.sudden()['winner'] and self.sudden()['winner']['name'] == two and not desk.busy, what='the correction', log=self.toasts)
        desk.reveal()
        wait(lambda: (desk.tv.get('suddenDeath') or {}).get('status') == 'won', timeout=20, what='the TV', log=self.toasts)
        self.assertEqual(desk.tv['suddenDeath']['winner']['name'], two)

    def test_the_editor_changes_and_saves_the_pool(self):
        desk, w = self.desk, self.window
        self.load()
        for width in (1500, 1100):
            w.setProperty('width', width)
        w.setProperty('height', 900)
        w.setProperty('workspace', 2)
        w.findChild(QObject, 'quizzes').setProperty('editing', True)
        lib = desk.quizzes
        self.assertEqual(lib.property('outline')[-1]['kind'], 'sudden')
        lib.openSudden()
        pump(15)
        self.assertTrue(w.findChild(QObject, 'suddenEditor').property('visible'))
        self.assertTrue(w.findChild(QObject, 'suddenWarning').property('visible'), '2 of the 4 recommended')
        lib.addTieBreaker()
        lib.setTieBreaker(2, 'text', 'How long is the Thames?')
        lib.setTieBreaker(2, 'answer', '346 km')
        pump(10)
        self.assertFalse(lib.property('sudden')['questions'][2]['valid'])
        self.shot('sudden-editor')
        lib.save()
        wait(lambda: any(error and 'plain number' in message for message, error in self.toasts), what='the server to refuse it', log=self.toasts)
        lib.setTieBreaker(2, 'answer', '346')
        lib.setTieBreaker(2, 'unit', 'km')
        lib.moveTieBreaker(2, -2)
        lib.deleteTieBreaker(2)
        lib.setSuddenSeconds(45)
        lib.save()
        wait(lambda: not lib.property('dirty'), what='the save', log=self.toasts)
        saved = http(desk.server.info['port'], 'host/library', {}, desk.api.session)['suddenDeath']
        self.assertEqual((saved['enabled'], saved['seconds'], [(q['answer'], q.get('unit')) for q in saved['questions']]), (True, 45, [('346', 'km'), ('330', 'metres')]))
        # Saved as a file, it has them too; switched off and emptied, the quiz has no Sudden Death at all.
        out = Path(self.dir.name) / 'out.json'
        lib.export(str(out), True)
        self.assertEqual(json.loads(out.read_text(encoding='utf-8'))['suddenDeath'], saved)
        lib.deleteTieBreaker(0)
        lib.deleteTieBreaker(0)
        lib.setSuddenEnabled(False)
        lib.save()
        wait(lambda: not lib.property('dirty'), what='the save', log=self.toasts)
        self.assertNotIn('suddenDeath', http(desk.server.info['port'], 'host/library', {}, desk.api.session))


if __name__ == '__main__':
    unittest.main()
