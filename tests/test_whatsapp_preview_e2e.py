import unittest
import hashlib
import hmac
from scripts import whatsapp_preview_e2e as e2e

class PreviewSmokeTests(unittest.TestCase):
    def test_payloads(self):
        mid, inbound, status = e2e.build("a"*32,"123")
        for payload in (inbound,status):
            entry = payload["entry"][0]
            self.assertEqual(entry["id"],e2e.ACCOUNT)
            self.assertEqual(entry["changes"][0]["value"]["metadata"]["phone_number_id"],e2e.PHONE)
        self.assertEqual(inbound["entry"][0]["changes"][0]["value"]["messages"][0]["id"],mid)
        self.assertEqual(status["entry"][0]["changes"][0]["value"]["statuses"][0]["status"],"delivered")
        self.assertIn(mid,e2e.verification_sql(mid,inbound,status))
        self.assertIn(hashlib.sha256(e2e.encode(inbound)).hexdigest(),e2e.verification_sql(mid,inbound,status))

    def test_signature(self):
        self.assertEqual(e2e.signature(b"key",b"data"),"sha256="+hmac.new(b"key",b"data",hashlib.sha256).hexdigest())
        self.assertNotEqual(e2e.signature(b"key",b"data"),e2e.signature(b"key",b"changed"))

if __name__=="__main__":
    unittest.main()
