"""Prepare the next App Store version in App Store Connect after a TestFlight upload.

Makes sure the App Store version MARKETING_VERSION exists for the app, sets the app name (APP_NAME) and the
"What's New" text (WHATS_NEW) in every localization, then waits for the uploaded build (BUILD_NUMBER) to finish
processing and attaches it to that version. It never submits for review: that stays with a person.

Env: ASC_KEY_ID, ASC_ISSUER_ID, KEY_PATH (the .p8), APP_ID, MARKETING_VERSION, BUILD_NUMBER, APP_NAME, WHATS_NEW.
Prints ids, states and names only, never the key.
"""
import json, os, sys, time, urllib.error, urllib.parse, urllib.request
import jwt  # PyJWT[crypto]

KEY = open(os.environ["KEY_PATH"]).read()
APP = os.environ["APP_ID"]
VERSION = os.environ["MARKETING_VERSION"]
BUILD = os.environ["BUILD_NUMBER"]
NAME = os.environ.get("APP_NAME", "").strip()
WHATS_NEW = os.environ.get("WHATS_NEW", "").strip()
API = "https://api.appstoreconnect.apple.com/v1"


def token():
    now = int(time.time())
    return jwt.encode({"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 900, "aud": "appstoreconnect-v1"},
                      KEY, algorithm="ES256", headers={"kid": os.environ["ASC_KEY_ID"]})


def call(method, path, body=None):
    url = path if path.startswith("http") else API + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method,
                                 headers={"Authorization": f"Bearer {token()}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:800]
        raise RuntimeError(f"{method} {path} -> {e.code}: {detail}") from None


# 1. the App Store version
q = urllib.parse.urlencode({"filter[versionString]": VERSION, "filter[platform]": "IOS"})
found = call("GET", f"/apps/{APP}/appStoreVersions?{q}").get("data", [])
if found:
    ver = found[0]
    print(f"version {VERSION} exists: {ver['id']} ({ver['attributes'].get('appStoreState')})")
else:
    ver = call("POST", "/appStoreVersions", {"data": {
        "type": "appStoreVersions",
        "attributes": {"platform": "IOS", "versionString": VERSION, "releaseType": "MANUAL"},
        "relationships": {"app": {"data": {"type": "apps", "id": APP}}}}})["data"]
    print(f"version {VERSION} created: {ver['id']}")
VID = ver["id"]

# 2. the app name, on the app info that is still editable
if NAME:
    infos = call("GET", f"/apps/{APP}/appInfos").get("data", [])
    done_states = {"READY_FOR_DISTRIBUTION", "READY_FOR_SALE", "REPLACED_WITH_NEW_INFO"}
    editable = [i for i in infos
                if (i["attributes"].get("state") or i["attributes"].get("appStoreState")) not in done_states]
    if not editable:
        print("::warning::no editable app info yet, so the name was not changed")
    for info in editable:
        for loc in call("GET", f"/appInfos/{info['id']}/appInfoLocalizations").get("data", []):
            old = loc["attributes"].get("name")
            if old == NAME:
                print(f"name already {NAME!r} ({loc['attributes'].get('locale')})")
                continue
            call("PATCH", f"/appInfoLocalizations/{loc['id']}",
                 {"data": {"type": "appInfoLocalizations", "id": loc["id"], "attributes": {"name": NAME}}})
            print(f"name {old!r} -> {NAME!r} ({loc['attributes'].get('locale')})")

# 3. What's New
if WHATS_NEW:
    for loc in call("GET", f"/appStoreVersions/{VID}/appStoreVersionLocalizations").get("data", []):
        call("PATCH", f"/appStoreVersionLocalizations/{loc['id']}", {"data": {
            "type": "appStoreVersionLocalizations", "id": loc["id"], "attributes": {"whatsNew": WHATS_NEW}}})
        print(f"what's new set ({loc['attributes'].get('locale')})")

# 4. the build, once Apple has processed it
q = urllib.parse.urlencode({"filter[app]": APP, "filter[version]": BUILD, "filter[preReleaseVersion.version]": VERSION})
deadline = time.time() + 45 * 60
while True:
    builds = call("GET", f"/builds?{q}").get("data", [])
    state = builds[0]["attributes"].get("processingState") if builds else "NOT_FOUND"
    print(f"build {BUILD}: {state}")
    if state == "VALID":
        break
    if state in ("FAILED", "INVALID"):
        sys.exit(f"::error::build {BUILD} is {state}")
    if time.time() > deadline:
        print(f"::warning::build {BUILD} still {state}; attach it by hand in App Store Connect")
        sys.exit(0)
    time.sleep(60)

call("PATCH", f"/appStoreVersions/{VID}/relationships/build", {"data": {"type": "builds", "id": builds[0]["id"]}})
print(f"build {BUILD} attached to version {VERSION}")
summary = os.environ.get("GITHUB_STEP_SUMMARY")
if summary:
    with open(summary, "a") as f:
        f.write(f"### Versão {VERSION} pronta para revisão\n"
                f"Build {BUILD} anexado{', nome ' + NAME if NAME else ''}. Falta só Add for Review.\n")
