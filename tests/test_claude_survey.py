import unittest
from unittest.mock import patch

from src import agent_remote as agent


class Survey(unittest.TestCase):
    def setUp(self):
        rule = '─' * 60
        self.screen = ('● How is Claude doing this session? (optional)\n'
                       '  1: Bad    2: Fine   3: Good   0: Dismiss\n'
                       '   ✔ Update installed · /restart to apply\n'
                       f'{rule}\n❯\xa0\n{rule}\n  ⏵⏵ auto mode on (shift+tab to cycle)')
        self.obs = dict(kind='claude', identity='process', screen='screen', cursor=[2, 4],
                        visible=self.screen, in_mode=False, target='%1')

    def test_dim_suggestion_only(self):
        draft = self.screen.replace('❯\xa0', '❯\xa0suggestion')
        styled = draft.replace('suggestion', '\x1b[2msuggestion\x1b[0m')
        self.assertTrue(agent.claude_survey(dict(self.obs, visible=draft, styled=styled)))
        for change in (dict(visible=draft), dict(visible=draft, styled=draft),
                       dict(visible=self.screen+'\nAgent moved on'), dict(cursor=[3,4]),
                       dict(visible=self.screen.replace('0:', '9:')), dict(in_mode=True),
                       dict(kind='codex'), dict(identity=None)):
            self.assertIsNone(agent.claude_survey(dict(self.obs, **change)))

    def test_recheck_before_input(self):
        request = dict(action='approval', choice='dismiss', identity='process', screen='screen',
                       approval_id=agent.claude_survey(self.obs)['id'])
        for change in (dict(visible=''), dict(identity='new'), dict(screen='new'), dict(cursor=[0,0])):
            with patch.object(agent, 'observe', side_effect=[self.obs,dict(self.obs, **change)]), patch.object(agent,'tmux') as send:
                with self.assertRaises(agent.Failure) as caught:
                    agent.execute(request)
                self.assertEqual(caught.exception.status, 409)
                send.assert_not_called()
