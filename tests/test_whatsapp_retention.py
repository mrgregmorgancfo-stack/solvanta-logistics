import sqlite3
import unittest
from pathlib import Path

class RetentionPreview(unittest.TestCase):
    def test_read_only_and_age_boundary(self):
        db = sqlite3.connect(':memory:')
        for path in ['schema.sql','migrations/001_whatsapp.sql','migrations/002_whatsapp_outbound.sql','migrations/003_whatsapp_safety.sql']:
            db.executescript(Path(path).read_text())
        db.execute("INSERT INTO supplier_conversations(id,phone_number_id,peer_id,created_at) VALUES('c','1','2',datetime('now','-100 days'))")
        for key, age in [('old',91),('recent',89)]:
            db.execute("INSERT INTO supplier_messages(id,conversation_id,provider_message_id,direction,message_type,body,created_at) VALUES(?,'c',?,'inbound','text','fixture',datetime('now',?))",(key,key,f'-{age} days'))
        db.execute("INSERT INTO whatsapp_suppressions(phone_number_id,peer_id,source_message_id) VALUES('1','2','old')")
        before = list(db.iterdump())
        db.execute('PRAGMA query_only=ON')
        counts = dict(db.execute(Path('scripts/whatsapp_retention_preview.sql').read_text()))
        self.assertEqual(counts['message_content'],1)
        self.assertEqual(counts['empty_or_expired_conversations'],0)
        self.assertEqual(counts['protected_suppressions'],1)
        self.assertEqual(before,list(db.iterdump()))

if __name__ == '__main__':
    unittest.main()
