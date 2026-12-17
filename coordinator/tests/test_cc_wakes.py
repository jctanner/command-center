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
