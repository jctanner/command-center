"""Guard the final remote boundary without sending any real tmux commands."""
import importlib.util
import json
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('remote', Path(__file__).parents[1]/'src/agent_remote.py')
remote = importlib.util.module_from_spec(spec)
spec.loader.exec_module(remote)


class ScheduledClose(unittest.TestCase):
    def setUp(self):
        self.request = dict(action='close_agent', session='$1', window='@2', pane='%3', identity='original',
                            scheduled=dict(launch='run', conversation='chat', cursor='final'))
        self.obs = dict(identity='original', env={'CC_LAUNCH_ID':'run'}, kind='pi', cwd='/tmp', in_mode=False,
                        visible='────────────\n\n────────────\n~/project')
        self.row = '$1\t@2\t%3\t0\tcc-agent-run\t'+json.dumps(dict(
            session='$1',window='@2',pane='%3',destination='session',launch_id='run'))
        mocks = patch.multiple(remote, **{k:unittest.mock.DEFAULT for k in (
            'observe','conversations','provider_activity','history','reply_observation','transcript_version','tmux')})
        mocks.start()
        self.addCleanup(mocks.stop)
        remote.observe.return_value = self.obs
        remote.conversations.return_value = [dict(linked=True,id='chat',path='fixture')]
        remote.provider_activity.return_value = dict(state='ready')
        remote.transcript_version.return_value = (None,'same')
        remote.history.return_value = dict(messages=[dict(role='assistant')])
        remote.reply_observation.return_value = dict(cursor='final')
        remote.tmux.return_value = self.row

    def held(self):
        with self.assertRaises(remote.Failure):
            remote.execute(self.request)
        self.assertFalse(any(call.args[1]=='kill-window' for call in remote.tmux.call_args_list))

    def test_report_is_read_only_bounded_and_bound_to_the_exact_reply(self):
        req=dict(self.request,action='schedule_report')
        remote.history.return_value=dict(messages=[dict(role='assistant',text='a'*16001)])
        report=remote.execute(req)
        self.assertEqual((report['text'],report['truncated']),('a'*16000,True))
        self.assertEqual((report['conversation'],report['cursor']),('chat','final'))
        remote.reply_observation.return_value=dict(cursor='other')
        with self.assertRaises(remote.Failure):remote.execute(req)
        remote.tmux.assert_not_called()

    def test_ready_preview_then_exact_close(self):
        remote.execute(dict(self.request, action='check_schedule_close'))
        self.assertEqual(remote.tmux.call_count,1)
        self.assertTrue(remote.execute(self.request)['closed'])
        remote.tmux.assert_called_with(self.request,'kill-window','-t','$1:@2')

    def test_prompt_or_work_arrives_during_verification(self):
        for state in ['approval','working','awaiting_trust','unknown','rate_limited']:
            remote.provider_activity.side_effect=[dict(state='ready'),dict(state=state)]
            self.held()

    def test_collateral_or_attached(self):
        for rows in [self.row+'\n'+self.row.replace('%3','%4'),self.row.replace('\t0\t','\t1\t'),self.row.replace('cc-agent-run','work')]:
            remote.tmux.return_value=rows
            self.held()

    def test_new_reply_new_user_turn_or_draft(self):
        remote.reply_observation.return_value=dict(cursor='later')
        self.held()
        remote.reply_observation.return_value=dict(cursor='final')
        remote.history.return_value=dict(messages=[dict(role='user')])
        self.held()
        remote.history.return_value=dict(messages=[dict(role='assistant')])
        self.obs['visible']=self.obs['visible'].replace('\n\n','\ndraft\n')
        self.held()

    def test_replacement_or_changed_log(self):
        remote.observe.side_effect=[self.obs,dict(self.obs,identity='replacement')]
        self.held()
        remote.observe.side_effect=None
        remote.transcript_version.side_effect=[(None,'one'),(None,'two')]
        self.held()
        self.obs['env']['CC_RESTART_ID']='restart'
        self.held()

if __name__=='__main__':
    unittest.main()
