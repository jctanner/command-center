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
