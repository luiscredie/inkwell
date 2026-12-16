"""Revoke the Apple Development certificates that earlier CI runs created.

Each TestFlight run signs the archive on a fresh macOS runner with automatic signing, and Xcode makes a new
"Apple Development" certificate there ("Created via API"). The private key dies with the runner, so the
certificate is useless afterwards, but it still counts against the account's limit. Once the limit is
reached the archive fails with "Your account has reached the maximum number of certificates" (run 49922439126).
Only development certificates made through the API are touched: distribution certificates and the ones made
on a person's Mac (named after them) stay.

Env: ASC_KEY_ID, ASC_ISSUER_ID, KEY_PATH (the .p8). Prints ids and names only, never the key.
"""
import json, os, sys, time, urllib.request
import jwt  # PyJWT[crypto]

key = open(os.environ["KEY_PATH"]).read()
token = jwt.encode({"iss": os.environ["ASC_ISSUER_ID"], "iat": int(time.time()), "exp": int(time.time()) + 600,
                    "aud": "appstoreconnect-v1"}, key, algorithm="ES256", headers={"kid": os.environ["ASC_KEY_ID"]})
API = "https://api.appstoreconnect.apple.com/v1/certificates"

def call(method, url):
    req = urllib.request.Request(url, method=method, headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read() or b"{}")

certs, url = [], f"{API}?limit=200&fields[certificates]=name,displayName,certificateType,expirationDate"
while url:
    page = call("GET", url); certs += page.get("data", []); url = page.get("links", {}).get("next")
print(f"{len(certs)} certificates on the account")
for c in certs:
    a = c["attributes"]; print(f"  {a.get('certificateType')}  {a.get('name')!r}  {a.get('displayName')!r}  until {a.get('expirationDate')}")

ci = [c for c in certs if c["attributes"].get("certificateType") in ("DEVELOPMENT", "IOS_DEVELOPMENT")
      and "created via api" in f"{c['attributes'].get('name')} {c['attributes'].get('displayName')}".lower()]
for c in ci:
    try:
        call("DELETE", f"{API}/{c['id']}"); print(f"revoked {c['id']} {c['attributes'].get('name')!r}")
    except Exception as e:  # keep going: the archive step will say if the limit is still reached
        print(f"::warning::could not revoke {c['id']}: {e}")
print(f"{len(ci)} CI development certificates revoked")
