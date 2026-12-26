import sqlite3
import unittest
from pathlib import Path

class RetentionDraft(unittest.TestCase):
    def test_redaction_preserves_identifiers_and_holds(self):
        db=sqlite3.connect(':memory:')
        db.executescript("""
        CREATE TABLE supplier_messages(id TEXT PRIMARY KEY, conversation_id TEXT, body TEXT, created_at TEXT);
        INSERT INTO supplier_messages VALUES('old','a','old',datetime('now','-91 days')),('held','b','held',datetime('now','-91 days')),('recent','a','recent',datetime('now','-89 days'));
        """)
        sql=(Path(__file__).resolve().parents[1]/'scripts/whatsapp_retention_redaction_draft.sql').read_text()
        with self.assertRaises(sqlite3.OperationalError):
            db.execute(sql)
        db.executescript("CREATE TABLE whatsapp_retention_holds(conversation_id TEXT PRIMARY KEY); INSERT INTO whatsapp_retention_holds VALUES('b');")
        db.execute(sql)
        self.assertEqual(db.execute('SELECT id,body FROM supplier_messages ORDER BY id').fetchall(), [('held','held'),('old',None),('recent','recent')])
        self.assertEqual(db.execute(sql).rowcount,0)
