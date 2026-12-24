"""What the quizmaster types stays while the desk reloads its state (every second or so): a team's new name in its
open row on the Teams page, and the quiz name in Settings, which shows a saved value."""
import os
import sys
import time
import unittest
from pathlib import Path

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')
os.environ.setdefault('BEERMAT_MUTE', '1')
sys.path.insert(0, str(Path(__file__).resolve().parent))
from PySide6.QtCore import QObject, Qt          # noqa: E402
from PySide6.QtTest import QTest                # noqa: E402
from test_desk import DeskCase, app, http, wait     # noqa: E402


def type_in(window, text):
    for ch in text:
        QTest.keyClick(window, ch)


def pump(seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        app.processEvents()
        time.sleep(0.02)


def items(item):
    yield item
    try:
        children = item.childItems()
    except (TypeError, AttributeError):      # PySide now and then hands back a stale wrapper for an item
        return
    for child in children:
        yield from items(child)


def shown(root, test):
    out = []
    for i in items(root):
        try:
            if i.property('visible') and test(i):
                out.append(i)
        except (TypeError, AttributeError, RuntimeError):
            pass
    return out


class TypingKeptTest(DeskCase):
    def setUp(self):
        super().setUp()
        self.desk.start()
        wait(lambda: self.desk.connected and self.desk.view.get('phase'), what='the server')
        self.port, self.session = self.desk.server.info['port'], self.desk.api.session
        http(self.port, 'host/settings', {'waitingRoom': False}, self.session)

    def page(self, name):
        self.window.setProperty('workspace', [w['name'] for w in self.window.property('workspaces').toVariant()].index(name))
        pump(0.3)

    def test_a_new_team_name_stays_while_the_teams_reload(self):
        # Simulated teams (a desk without Pro rehearses): their state changes as they play, and the desk reloads.
        self.desk.startRehearsal(2)
        wait(lambda: len(self.desk.view.get('allTeams', [])) == 2, timeout=20, what='two simulated teams', log=self.toasts)
        self.page('Teams & marking')
        rows = shown(self.window.contentItem(), lambda i: i.objectName() == '' and i.property('teamId') == self.desk.view['allTeams'][0]['id'])
        self.assertTrue(rows, 'the team\'s row')
        rows[0].parentItem().parentItem().setProperty('chosen', self.desk.view['allTeams'][0]['id'])
        pump(0.3)
        box = shown(self.window.contentItem(), lambda i: i.property('placeholderText') == 'New name')[0]
        box.forceActiveFocus()
        type_in(self.window, 'Grizzlies')
        pump(0.2)
        self.assertEqual(box.property('text'), 'Grizzlies')
        # A few reloads (and a score corrected for the other team, so the teams' list surely changes).
        other = self.desk.view['allTeams'][1]['id']
        self.desk.adjust(other, 3, 'Bonus')
        wait(lambda: self.desk.view['allTeams'][1]['score'] == 3, what='the correction', log=self.toasts)
        pump(2.5)
        now = shown(self.window.contentItem(), lambda i: i.property('placeholderText') == 'New name')
        self.assertEqual([b.property('text') for b in now], ['Grizzlies'], 'what was typed is still there')
        type_in(self.window, ' 2')
        pump(0.2)
        self.assertEqual(now[0].property('text'), 'Grizzlies 2', 'and the typing carries on in it')

    def test_the_quiz_name_keeps_what_is_typed_while_settings_reload(self):
        self.page('Settings')
        box = self.window.findChild(QObject, 'quizName')
        wait(lambda: box.property('text') == self.desk.view['settings'].get('title', box.property('text')), what='the saved name')
        box.forceActiveFocus()
        box.setProperty('cursorPosition', len(box.property('text')))
        QTest.keyClick(self.window, Qt.Key_A, Qt.ControlModifier)
        type_in(self.window, 'Friday Fun')
        # The settings change from elsewhere (another desk, say) while the name is being typed.
        http(self.port, 'host/settings', {'showScores': False}, self.session)
        wait(lambda: self.desk.view['settings'].get('showScores') is False, what='the settings to reload')
        pump(2)
        self.assertEqual(box.property('text'), 'Friday Fun')
        # Left, the box saves the name; changed elsewhere after that, the new saved name shows.
        QTest.keyClick(self.window, Qt.Key_Tab)
        wait(lambda: not box.property('activeFocus'), what='the box left')
        wait(lambda: self.desk.view['settings'].get('title') == 'Friday Fun', what='the typed name saved', log=self.toasts)
        http(self.port, 'host/settings', {'title': 'Saved elsewhere'}, self.session)
        wait(lambda: box.property('text') == 'Saved elsewhere', what='the saved name once the box is left')


if __name__ == '__main__':
    unittest.main()
