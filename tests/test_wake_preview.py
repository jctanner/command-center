import unittest
from src.wake_preview import cc_wake_preview


class PreviewTests(unittest.TestCase):
    def preview(self, text):
        return cc_wake_preview(dict(role='assistant', text=text))

    def test_progress_never_masks_risk_or_requests(self):
        for text, signal in [('Now building the export.', 'progress'),
                             ('Now building the pipeline.', 'risk_or_dependency'),
                             ('Let me check with CC-210.', 'risk_or_dependency'),
                             ('Now testing. Can you confirm?', 'escalation'),
                             ('Tests passed.', 'completion')]:
            self.assertEqual(self.preview(text)['signal'], signal)

    def test_only_bounded_prose(self):
        for text in ['PASSWORD: example', 'Bearer abc', 'ghp_example', 'foo://user:pass@example', 'api_key=short', 'a'*48]:
            self.assertEqual(self.preview(text), dict(signal='sensitive'))
        for msg in [dict(role='assistant',kind='command_output',text='output'),dict(role='user',text='input')]:
            self.assertIsNone(cc_wake_preview(msg))
        self.assertEqual(len(self.preview('hello '*300)['untrusted_excerpt']),280)
        self.assertNotIn('untrusted_excerpt',self.preview('hidden\x1b[1m'))
