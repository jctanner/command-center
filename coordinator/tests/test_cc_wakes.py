from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).parents[1] / 'tools'))
from cc_wakes import run, ReadError


class WakeTests(unittest.TestCase):
    def test_review_and_ack_only_the_requested_batch(self):
        client = Mock()
        policy = {'owner': {'key': 'bound'}, 'paused': False}
        client.get.return_value = {'policy': policy, 'pending': [{'batch': 'one'}, {'batch': None}]}
        self.assertEqual(run(client, 'one')['events'], [{'batch': 'one'}])
        with self.assertRaises(ReadError):
            run(client, 'one', 'replacement')
        with self.assertRaises(ReadError):
            run(client, 'other', 'bound')
        policy['paused'] = True
        with self.assertRaises(ReadError):
            run(client, 'one', 'bound')
        client.mutate.assert_not_called()
        policy['paused'] = False
        run(client, 'one', 'bound')
        client.mutate.assert_called_once_with('POST', 'command/wakes', {'action': 'ack', 'batch': 'one', 'owner': 'bound'})

    def test_routing_review_only_on_due_batch_and_no_new_authority(self):
        client = Mock()
        inbox = {'policy': {'owner': {'key': 'bound'}, 'paused': False},
                 'pending': [{'batch': 'ordinary'}, {'batch': 'due'}], 'routing_review_batch': 'due'}
        client.get.side_effect = [inbox, inbox, {'since': 1, 'review_at': 259201, 'events': [
            {'seq': 1, 'batch': 'old', 'origin': 'human', 'signal': 'other',
             'would_route': 'direct_chat', 'nearby_actions': ['coordinator_send']},
            {'would_route': 'exception'}]}]
        self.assertNotIn('routing_review', run(client, 'ordinary'))
        review = run(client, 'due')['routing_review']
        self.assertEqual(review['would_defer'], 1)
        self.assertEqual(review['flagged'], 1)
        self.assertEqual(review['examples'][0]['batch'], 'old')
        client.mutate.assert_not_called()

    def test_cli_entry_point_dispatches_all_subcommands(self):
        import contextlib
        import io
        import json
        import runpy
        import uuid
        from unittest.mock import patch

        script = str(Path(__file__).parents[1] / 'tools/cc_wakes.py')
        batch = str(uuid.uuid4())
        client = Mock()
        client.get.side_effect = [
            {'events': [], 'since': None, 'review_at': None},
            *[{'policy': {'owner': {'key': 'bound'}, 'paused': False},
               'pending': [{'batch': batch}]} for _ in range(2)]]
        with patch('cc_board.BoardClient', return_value=client):
            for args, field in [(['comparison'], 'mode'), (['review', batch], 'events'),
                                (['ack', batch, '--owner', 'bound'], 'acknowledged')]:
                stream = io.StringIO()
                with patch.object(sys, 'argv', [script, *args]), contextlib.redirect_stdout(stream):
                    runpy.run_path(script, run_name='__main__')
                self.assertIn(field, json.loads(stream.getvalue()))
        client.mutate.assert_called_once_with('POST', 'command/wakes',
                                              {'action':'ack','batch':batch,'owner':'bound'})

    def test_packet_ack_checks_current_owner_and_exact_batch(self):
        import hashlib
        client = Mock()
        client.get.return_value = {'policy': {'owner': {'key': 'owner'}, 'paused': False},
                                   'pending': [{'batch': 'live'}]}
        digest = hashlib.sha256(b'owner').hexdigest()
        for batch, key in [('stale', digest), ('live', 'wrong')]:
            with self.assertRaises(ReadError):
                run(client, batch, owner_hash=key)
        client.mutate.assert_not_called()
        run(client, 'live', owner_hash=digest)
        client.mutate.assert_called_once_with('POST', 'command/wakes',
                                              {'action': 'ack', 'batch': 'live', 'owner': 'owner'})

    def test_observation_keeps_mixed_batches_visible(self):
        from cc_wakes import observations
        client = Mock()
        client.get.return_value = {'mode': 'observe_only', 'rule_version': 1, 'observations': [
            {'would_suppress': True, 'reason': 'already_applied', 'batch': 'same'},
            {'would_suppress': False, 'reason': 'protected', 'batch': 'same'}]}
        result = observations(client)
        self.assertEqual(result['mixed_batches'], 1)
        self.assertEqual(len(result['events']), 1)
        self.assertEqual(len(observations(client, True)['events']), 2)
        client.mutate.assert_not_called()
