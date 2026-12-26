import sqlite3
import unittest
from pathlib import Path
import re

SOURCE = Path('functions/lib/whatsapp-outbound.js').read_text()

class SafetyTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.execute('PRAGMA foreign_keys=ON')
        for path in ['schema.sql','migrations/001_whatsapp.sql','migrations/002_whatsapp_outbound.sql','migrations/003_whatsapp_safety.sql']:
            self.db.executescript(Path(path).read_text())
        self.db.execute("INSERT INTO suppliers(id,company_name) VALUES('s','Fixture')")
        self.db.execute("INSERT INTO supplier_contacts(id,supplier_id,phone_e164,whatsapp) VALUES('c','s','+12025550123',1)")
        self.db.execute("INSERT INTO contact_consents(id,contact_id,channel,state,evidence) VALUES('g','c','whatsapp','granted','fixture')")
        self.db.execute("INSERT INTO whatsapp_consent_audit(id,actor_id,contact_id,peer_id,state) VALUES('g','a','c','12025550123','granted')")
        opt = re.search(r'const optOutGuard=`([^`]+)`', SOURCE)[1]
        guard = re.search(r'const authorizationGuard=`([^`]+)`', SOURCE)[1].replace('${optOutGuard}',opt)
        self.reserve_sql = re.search(r'const reserved=await stmt\(`([^`]+)`', SOURCE)[1].replace('${authorizationGuard}',guard)
        self.delivery_sql = re.search(r'"whatsapp/dispatches":\[`([^`]+)`', SOURCE)[1]

    def reserve(self, dispatch):
        return self.db.execute(self.reserve_sql,(dispatch,'a','c','123','12025550123','hash','c','+12025550123','c','12025550123','123','12025550123','123','12025550123','a','123')).rowcount

    def test_recipient_limit_and_revocation(self):
        self.assertEqual(self.reserve('d1'),1)
        self.assertEqual(self.reserve('d2'),0)
        self.db.execute("UPDATE whatsapp_dispatches SET created_at=datetime('now','-61 seconds')")
        self.assertEqual(self.reserve('d2'),1)
        self.db.execute("UPDATE whatsapp_dispatches SET created_at=datetime('now','-61 seconds')")
        self.db.execute("INSERT INTO contact_consents(id,contact_id,channel,state,evidence) VALUES('r','c','whatsapp','revoked','fixture')")
        self.assertEqual(self.reserve('d3'),0)

    def test_durable_suppression(self):
        self.db.execute("INSERT INTO whatsapp_suppressions(phone_number_id,peer_id,source_message_id) VALUES('123','12025550123','stop')")
        self.assertEqual(self.reserve('d1'),0)

    def test_delivery_and_cancellation(self):
        self.assertEqual(self.reserve('d1'),1)
        self.db.execute("UPDATE whatsapp_dispatches SET state='accepted',provider_message_id='p' WHERE id='d1'")
        for i,status in enumerate(['read','sent','failed','delivered']):
            self.db.execute("INSERT INTO message_status_events(id,phone_number_id,provider_message_id,status,provider_timestamp) VALUES(?,?,?,?,?)",(str(i),'123','p',status,str(i)))
        self.assertEqual(self.db.execute(self.delivery_sql,('123','c','12025550123')).fetchone()[-1],'read')
        self.db.execute("UPDATE whatsapp_dispatches SET created_at=datetime('now','-61 seconds')")
        self.assertEqual(self.reserve('d2'),1)
        self.db.execute("INSERT INTO whatsapp_dispatch_cancellations(dispatch_id,reason) VALUES('d2','authorization_changed')")
        states={row[0]:row[-1] for row in self.db.execute(self.delivery_sql,('123','c','12025550123'))}
        self.assertEqual(states['d2'],'cancelled')
        self.assertEqual(states['d1'],'read')
