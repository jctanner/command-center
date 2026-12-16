"""Provider-specific mode-switch guards; no live providers or transport."""
import importlib.util
import unittest
import os
import tempfile
from unittest.mock import patch
from pathlib import Path

spec = importlib.util.spec_from_file_location('agent_mode', Path(__file__).parents[1] / 'src/agent_mode_remote.py')
mode = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mode)


class NativeIdleGuards(unittest.TestCase):
    def check(self, tasks=None, state='ready', dialog=False, kind='claude'):
        helpers = {'provider_activity': lambda _: {'state': state},
                   'native_input_dialog': lambda _: dialog,
                   'conversations': lambda _: [{'linked': True}],
                   'observed_background_tasks': lambda *_: tasks}
        mode.idle_native(helpers, {'kind': kind, 'identity': 'verified', 'in_mode': False})

    def test_claude_idle_and_bounded_completed_tasks_allowed(self):
        self.check()
        self.check({'limited': True, 'tasks': [{'state': 'completed'}]})

    def test_claude_active_or_unverified_background_tasks_block(self):
        for state in ('running', 'waiting', 'unverified'):
            with self.subTest(state=state), self.assertRaisesRegex(ValueError, 'background tasks'):
                self.check({'tasks': [{'state': state}]})
        with self.assertRaisesRegex(ValueError, 'background tasks'):
            self.check({'unavailable': True})

    def test_working_dialogs_and_unsupported_provider_block(self):
        with self.assertRaises(ValueError): self.check(state='working')
        with self.assertRaises(ValueError): self.check(dialog=True)
        with self.assertRaises(ValueError): self.check(kind='pi')

    def test_codex_does_not_use_claude_background_evidence(self):
        self.check(kind='codex', tasks={'unavailable': True})


class ClaudeBrokerMapping(unittest.TestCase):
    def run_observation(self, candidates=None, continuation='continued-thread', tools=None, receipts=None, command_running=False, state='ready', target_mode='acp_restart', permissions=None, queue_blocked=False, harness_command_running=False, failed_restart_supported=True):
        request = dict(identity='source', broker_instance='instance', session='$1', window='@1', pane='%1', mode=target_mode)
        snapshot = dict(provider='claude', handoff_supported=True, failed_restart_supported=failed_restart_supported, state=state, queue_blocked=queue_blocked,
                        command_running=command_running, harness_command_running=harness_command_running, permissions=permissions or [], tools=tools or [], receipts=receipts or [], session_id='original-thread', path='/project')
        a = {'provider_home': lambda _: '/private/claude',
             'claude_current_session': lambda *args: continuation,
             'conversations': lambda _: candidates or [],
             'restart_plan': lambda req, observed: {'provider': observed['kind'], 'session': continuation}}
        b = {'target_root': lambda _: '/broker',
             'verified_live': lambda _: dict(instance='instance', pid=123, start='1', boot='boot', agent_pid=124),
             'verify_target': lambda *args: None,
             'read_json': lambda _: request,
             'call': lambda _: snapshot, 'canonical_uuid': lambda _: None}
        with patch.object(Path, 'read_bytes', return_value=b'CLAUDE_CONFIG_DIR=/private/claude\0'):
            return mode.broker_observation(request, a, b)

    def test_old_rate_limit_does_not_block_a_recovered_coordinator(self):
        candidates = [{'linked': True, 'session': 'continued-thread'}]
        receipts = [dict(kind='prompt', state='completed'), dict(kind='prompt', state='rate_limited')]
        for mode_name in ('acp_restart', 'native'):
            result = self.run_observation(candidates, receipts=receipts, target_mode=mode_name)
            self.assertEqual(result['session'], 'continued-thread')
        for kwargs in ({'state': 'rate_limited'}, {'queue_blocked': True}):
            with self.assertRaises(ValueError):
                self.run_observation(candidates, receipts=receipts, **kwargs)
        for phase in ('submitted','queued','blocked','uncertain','claimed','failed'):
            with self.assertRaisesRegex(ValueError, 'receipts'):
                self.run_observation(candidates, receipts=receipts+[dict(kind='prompt',state=phase)])

    def test_only_verified_continuation_is_accepted(self):
        result = self.run_observation([{'linked': True, 'session': 'continued-thread'}])
        self.assertEqual(result['session'], 'continued-thread')
        self.assertEqual(result['acp_session'], 'original-thread')

    def test_failed_broker_can_restart_only_when_the_original_conversation_is_verified(self):
        candidates = [{'linked': True, 'session': 'continued-thread'}]
        result = self.run_observation(candidates, state='failed')
        self.assertEqual(result['session'], 'continued-thread')
        self.assertEqual(result['acp_session'], 'original-thread')
        self.assertTrue(self.run_observation(candidates,state='failed',failed_restart_supported=False,receipts=[dict(kind='prompt',state='failed')])['legacy_failed_recovery'])
        with self.assertRaisesRegex(ValueError,'receipts'):
            self.run_observation(candidates,receipts=[dict(kind='prompt',state='failed')])
        with self.assertRaisesRegex(ValueError, 'persisted native conversation'):
            self.run_observation(state='failed')
        for kwargs, reason in [
            ({'target_mode':'native'}, 'ACP Ready'),
            ({'permissions':[{'expired':False}]}, 'pending permission'),
            ({'queue_blocked':True}, 'queued or blocked'),
            ({'receipts':[{'kind':'prompt','state':'uncertain'}]}, 'unresolved ACP receipts'),
            ({'harness_command_running':True}, 'harness command'),
            ({'tools':[{'status':'in_progress'}]}, 'tools to finish'),
        ]:
            with self.subTest(kwargs=kwargs), self.assertRaisesRegex(ValueError,reason):
                self.run_observation(candidates, state='failed', **kwargs)

    def test_missing_unlinked_or_wrong_native_conversation_rejected(self):
        for candidates in ([], [{'linked': False, 'session': 'continued-thread'}],
                           [{'linked': True, 'session': 'different-thread'}]):
            with self.subTest(candidates=candidates), self.assertRaisesRegex(ValueError, 'persisted native conversation'):
                self.run_observation(candidates)
        with self.assertRaisesRegex(ValueError, 'continuation chain'):
            self.run_observation(continuation=None)

    def test_withdrawn_prompts_do_not_block_handoff_but_queued_or_uncertain_do(self):
        for state in ('completed','cancelled','expired'):
            self.run_observation([{'linked':True,'session':'continued-thread'}],receipts=[dict(kind='prompt',state=state)])
        for kind in ('prompt','harness_command'):
            for state in ('queued','claimed','uncertain','blocked'):
                with self.subTest(kind=kind,state=state),self.assertRaisesRegex(ValueError,'receipts'):
                    self.run_observation(receipts=[dict(kind=kind,state=state)])

    def test_local_command_and_queued_shell_receipts_block_handoff(self):
        with self.assertRaisesRegex(ValueError,'local command'):
            self.run_observation(command_running=True)
        for state in ('queued','submitted','blocked','uncertain'):
            with self.subTest(state=state), self.assertRaisesRegex(ValueError,'receipts'):
                self.run_observation(receipts=[dict(kind='local_command',state=state)])

    def test_in_progress_tools_block_before_mapping_or_handoff(self):
        with self.assertRaisesRegex(ValueError, 'tools to finish'):
            self.run_observation(tools=[{'status': 'in_progress'}])


class LegacyFailedStop(unittest.TestCase):
    def test_stop_requires_exact_failed_session_and_clean_durable_queue(self):
        import json, sqlite3, tempfile
        with tempfile.TemporaryDirectory() as path:
            dbpath=Path(path)/'receipts.sqlite3'
            with sqlite3.connect(dbpath) as db:
                db.executescript('CREATE TABLE receipts(data TEXT); CREATE TABLE prompt_queue(id TEXT);')
            live={'instance':'instance'}
            snapshot={'state':'failed','provider':'claude','session_id':'session','instance':'instance'}
            b={'call':lambda _: snapshot, 'regular':lambda _: None}
            with patch.object(mode,'signal_original_broker') as stop:
                with self.assertRaisesRegex(ValueError,'changed'):
                    mode.stop_legacy_failed({},b,path,live,'wrong')
                with sqlite3.connect(dbpath) as db:
                    db.execute('INSERT INTO receipts VALUES(?)',(json.dumps({'kind':'prompt','state':'uncertain'}),))
                with self.assertRaisesRegex(ValueError,'pending broker receipts'):
                    mode.stop_legacy_failed({},b,path,live,'session')
                with sqlite3.connect(dbpath) as db:
                    db.execute('DELETE FROM receipts')
                    db.execute("INSERT INTO prompt_queue VALUES('queued')")
                with self.assertRaisesRegex(ValueError,'queued messages'):
                    mode.stop_legacy_failed({},b,path,live,'session')
                stop.assert_not_called()
                with sqlite3.connect(dbpath) as db:
                    db.execute('DELETE FROM prompt_queue')
                    db.execute('INSERT INTO receipts VALUES(?)',(json.dumps({'kind':'prompt','state':'failed'}),))
                def assert_writer_reserved(*_):
                    with sqlite3.connect(dbpath,timeout=0) as db:
                        with self.assertRaisesRegex(sqlite3.OperationalError,'locked'):
                            db.execute('BEGIN IMMEDIATE')
                stop.side_effect=assert_writer_reserved
                mode.stop_legacy_failed({},b,path,live,'session')
                stop.assert_called_once()


class RecoveryGuards(unittest.TestCase):
    def check(self, live_pid=2147483647, child_pid=2147483646, linked_session='thread', identity='new', changed=False):
        expected=dict(identity='old',provider='claude',project='/project',session='thread')
        request=dict(mode='acp',broker=None,id='original',identity='new',session='$1',window='@1',pane='%1',plan=expected)
        observation=dict(identity=identity,kind='claude',cwd='/project')
        observations=iter([observation,dict(observation,identity='changed')if changed else observation])
        a={'observe':lambda _:next(observations),'provider_home':lambda _:Path('/home'),
           'claude_current_session':lambda *_:'thread',
           'conversations':lambda _:[dict(linked=True,session=linked_session,id='conversation')]}
        def read(path):
            if path.endswith('target.json'):return request
            if path.endswith('intent.json'):return dict(resume_session='thread')
            return dict(boot=Path('/proc/sys/kernel/random/boot_id').read_text().strip(),pid=live_pid,agent_pid=child_pid)
        b={'target_root':lambda _:'/private/original','read_json':read}
        return mode.recover(request,a,b)

    def test_resolve_only_proven_native_recovery_without_mutation(self):
        self.assertEqual(self.check()['state'],'recovered')

    def test_running_original_broker_or_adapter_blocks_resolution(self):
        for kwargs in ({'live_pid':os.getpid()},{'child_pid':os.getpid()}):
            with self.subTest(kwargs=kwargs),self.assertRaisesRegex(ValueError,'still running'):
                self.check(**kwargs)

    def test_wrong_or_replaced_native_process_and_conversation_rejected(self):
        for kwargs in ({'identity':'old'},{'identity':'stale'},{'linked_session':'unrelated'},{'changed':True}):
            with self.subTest(kwargs=kwargs),self.assertRaises(ValueError):self.check(**kwargs)


if __name__ == '__main__': unittest.main()


class BrokerRestartPlan(unittest.TestCase):
    def plan(self, code='reviewed source', prepared=None, probe=False):
        request=dict(mode='acp_restart',broker='old',pane='%1',_broker_code=code)
        a={'tmux':lambda *args:'123','proc':lambda pid:(None,'start')}
        b={'target_root':lambda req:'/broker','read_json':lambda path:{'prepared':prepared or {}},
           'options':lambda req:dict(executable='/adapter',provider='claude',path='/project')}
        with patch.object(mode,'broker_observation',return_value={'project':'/project','provider':'claude','session':'same'}):
            return mode.plan(request,a,b,probe)

    def test_restart_binds_exact_broker_source_and_session(self):
        first=self.plan();second=self.plan('changed source')
        self.assertEqual('same',first['session']);self.assertEqual('acp_restart',first['mode'])
        self.assertNotEqual(first['broker_digest'],second['broker_digest'])
        self.assertEqual('/adapter',first['adapter']['executable'])

    def test_container_profile_restart_cannot_escape_to_host(self):
        for key in ('profile','container','container_profile'):
            with self.subTest(key=key),self.assertRaisesRegex(ValueError,'no host fallback'):
                self.plan(prepared={key:'managed'})

    def test_changed_plan_rejects_before_any_terminal_mutation(self):
        request={'plan':{'broker_digest':'old'},'mode':'acp_restart'}
        with patch.object(mode,'plan',return_value={'broker_digest':'new'}),self.assertRaisesRegex(ValueError,'changed'):
            mode.perform_start(request,{}, {},{'mutating':False})


class GooseContainerRestart(unittest.TestCase):
    def observe(self,destination='acp_restart',available=True,queued=0,host=False):
        request=dict(identity='source',broker_instance='instance',session='$1',window='@1',pane='%1',mode=destination)
        snapshot=dict(provider='goose',handoff_supported=True,state='ready',permissions=[],tools=[],receipts=[],session_id='20261118_1',path='/scratch',queued_prompts=queued)
        original={'id':'broker','prepared':{'provider':'goose',**({}if host else{'container_profile':'reviewed'})}};record={'id':'container'}
        def read(path):return original if path.endswith('intent.json')else record if path.endswith('container.json')else request
        b={'target_root':lambda _:'/broker','verified_live':lambda _:dict(instance='instance',pid=1,start='start',boot='boot',agent_pid=2),'verify_target':lambda *args:None,'read_json':read,'call':lambda _:snapshot,'container_helpers':lambda _:{'verify':lambda *args:record if available else None}}
        return mode.broker_observation(request,{},b)
    def test_host_goose_restart_rejects_changed_state_home(self):
        request=dict(mode='acp_restart',broker='old',pane='%1')
        b={'target_root':lambda _:'/broker','read_json':lambda _:{'prepared':{'goose_environment':{'GOOSE_PATH_ROOT':'/original'}}},'options':lambda _:{'goose_environment':{'GOOSE_PATH_ROOT':'/different'}}}
        with patch.object(mode,'broker_observation',return_value={'provider':'goose','project':'/project'}):
            with self.assertRaisesRegex(ValueError,'state directory environment changed'):mode.plan(request,{},b)
    def test_host_goose_restart_does_not_read_or_verify_container(self):
        result=self.observe(host=True,available=False)
        self.assertEqual(result['session'],'20261118_1');self.assertNotIn('container',result)
        with self.assertRaisesRegex(ValueError,'restart only'):self.observe(host=True,destination='native')
    def test_exact_goose_database_session_and_state_are_preserved(self):
        value=self.observe();self.assertEqual(value['session'],'20261118_1');self.assertEqual(value['container_state'],'broker');self.assertEqual(value['environment'],{})
    def test_native_fallback_replaced_container_and_queued_messages_reject(self):
        for kwargs in ({'destination':'native'},{'available':False},{'queued':1}):
            with self.assertRaises(ValueError):self.observe(**kwargs)


class PendingBrokerStartup(unittest.TestCase):
    def test_same_durable_session_and_target_wait_without_input(self):
        request={'id':'new','session':'$1','window':'@2','pane':'%3'};intent={'id':'new','resume_session':'saved','at':mode.time.time()};target={k:request[k]for k in ('session','window','pane')}
        b={'target_root':lambda _:'/pending','read_json':lambda p:intent if p.endswith('intent.json')else target,'regular':lambda _:None}
        a={'tmux':lambda *args:'$1\t@2\t%3\t0'}
        with patch.object(mode.os.path,'lexists',return_value=False):
            self.assertTrue(mode.broker_start_pending(request,a,b,{'session':'saved'}));intent['resume_session']='wrong'
            with self.assertRaises(ValueError):mode.broker_start_pending(request,a,b,{'session':'saved'})
            intent['resume_session']='saved';intent['at']-=100;self.assertFalse(mode.broker_start_pending(request,a,b,{'session':'saved'}))
