#!/usr/bin/env python3
"""Preview-only signed webhook smoke test. No outbound WhatsApp calls."""
import argparse
import getpass
import hashlib
import hmac
import json
import time
import uuid
import urllib.request
import urllib.error

URL = "https://feature-supplier-management.solvanta-logistics.pages.dev/api/whatsapp/webhook"
ACCOUNT = "1594850742308570"
PHONE = "1269125489627089"
PEER = "12025550123"

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def build(run, timestamp):
    mid = "wamid.solvanta-e2e-" + run
    def envelope(value):
        return {"object":"whatsapp_business_account","entry":[{"id":ACCOUNT,"changes":[{"field":"messages","value":{"metadata":{"phone_number_id":PHONE},**value}}]}]}
    inbound = envelope({"messages":[{"id":mid,"from":PEER,"timestamp":timestamp,"type":"text","text":{"body":"Synthetic preview E2E "+run}}]})
    status = envelope({"statuses":[{"id":mid+"-outbound-fixture","status":"delivered","timestamp":timestamp,"recipient_id":PEER}]})
    return mid, inbound, status

def encode(payload):
    return json.dumps(payload,separators=(",",":")).encode()

def signature(secret, raw):
    return "sha256="+hmac.new(secret,raw,hashlib.sha256).hexdigest()

def send(raw, sig, expected):
    req = urllib.request.Request(URL,data=raw,headers={"Content-Type":"application/json","X-Hub-Signature-256":sig},method="POST")
    try:
        with urllib.request.build_opener(NoRedirect()).open(req,timeout=20) as res:
            code, body = res.status,res.read(1024)
    except urllib.error.HTTPError as exc:
        code, body = exc.code,exc.read(1024)
    if code != expected or body != (b"OK" if expected==200 else b"Forbidden"):
        raise RuntimeError(f"Unexpected webhook response: HTTP {code}; inspect preview logs")
    print(f"HTTP {code} as expected")

def verification_sql(mid, inbound, status):
    hashes = [hashlib.sha256(encode(p)).hexdigest() for p in (inbound,status)]
    return f"""SELECT
 (SELECT COUNT(*) FROM webhook_events WHERE id IN ('{hashes[0]}','{hashes[1]}')) AS webhook_events,
 (SELECT COUNT(*) FROM supplier_conversations WHERE phone_number_id='{PHONE}' AND peer_id='{PEER}') AS conversations,
 (SELECT COUNT(*) FROM supplier_messages m JOIN supplier_conversations c ON c.id=m.conversation_id WHERE m.provider_message_id='{mid}' AND m.direction='inbound' AND m.message_type='text' AND m.body='Synthetic preview E2E {mid.removeprefix("wamid.solvanta-e2e-")}' AND c.phone_number_id='{PHONE}' AND c.peer_id='{PEER}') AS messages,
 (SELECT COUNT(*) FROM message_status_events WHERE provider_message_id='{mid}-outbound-fixture' AND phone_number_id='{PHONE}' AND status='delivered') AS status_events;"""

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--send",action="store_true",help="Explicitly authorize synthetic Preview database writes")
    args=parser.parse_args()
    if not args.send:
        parser.print_help()
        return
    run=uuid.uuid4().hex
    mid,inbound,status=build(run,str(int(time.time())))
    print("Preview only. No real messages sent. Run:",run)
    print("Verification SQL (save before sending):\n"+verification_sql(mid,inbound,status),flush=True)
    secret=getpass.getpass("Meta App Secret (hidden): ").encode()
    if not secret:
        raise SystemExit("Secret required")
    a,b=encode(inbound),encode(status)
    send(a,"sha256="+"0"*64,403)
    for raw in (a,b,a,b):
        send(raw,signature(secret,raw),200)
    print("HTTP checks passed. Run the SQL above in Preview D1; expected 2,1,1,1.")
    print("HTTP success alone does not establish persistence. Inspect logs and SQL results.")

if __name__=="__main__":
    main()
