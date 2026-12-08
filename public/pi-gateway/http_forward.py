"""
Sends the gateway's readings to OpenIoTwx over HTTPS, the way the Atom Lite does: one web request per reading, signed with a
station's API key (the key the site makes when a station is registered). No broker account is needed.

Kept free of any radio or board imports so it can be tested on any computer (test_http_forward.py). Only the standard library.

Turned on by an "http" section in pi_config.json:

    "http": {"url": "https://openiotwx.k8s.ucar.edu/api/ingest/gateway"}

The keys are NOT meant to live in pi_config.json. They are in the environment of the service (/etc/lora-gateway.env, readable by
root only):

    IOTWX_API_KEY=iotwx_...                      the station that every radio station this Pi hears belongs to
    IOTWX_API_KEY_<radio station id>=iotwx_...   (optional) a different station for one particular radio station
"""
import json
import os
import urllib.error
import urllib.request

KEY_PREFIX = "iotwx_"


def http_options(http_cfg, env=None):
    """Read the settings. Raises ValueError for a bad one."""
    env = os.environ if env is None else env
    http_cfg = http_cfg or {}
    url = str(http_cfg.get("url", "")).strip()
    if not url.startswith(("https://", "http://")):
        raise ValueError("http.url must start with https:// (or http:// for a test copy of the site)")
    try:
        timeout = float(http_cfg.get("timeout", 15))
    except (TypeError, ValueError):
        raise ValueError("http.timeout must be a number of seconds")
    return {
        "url": url,
        "health_url": url.split("/api/", 1)[0] + "/api/health",
        "timeout": timeout,
        "default_key": str(env.get("IOTWX_API_KEY", "")).strip(),
        "keys": {k[len("IOTWX_API_KEY_"):]: str(v).strip() for k, v in env.items() if k.startswith("IOTWX_API_KEY_") and v},
    }


def key_for(opts, station_id):
    """The API key for a radio station: its own if one is set, otherwise the Pi's default. Empty if there is none."""
    return opts["keys"].get(station_id) or opts["default_key"]


def post_message(opts, station_id, message, opener=urllib.request.urlopen):
    """Send one gateway message. Returns (ok, text): text says what happened, in words the person can act on."""
    key = key_for(opts, station_id)
    if not key:
        return False, f"no API key for {station_id}: set IOTWX_API_KEY in /etc/lora-gateway.env"
    if not key.startswith(KEY_PREFIX):
        return False, "the API key does not look right (it starts with iotwx_)"
    req = urllib.request.Request(
        opts["url"],
        data=json.dumps(message).encode("utf-8"),
        headers={"content-type": "application/json", "x-api-key": key},
        method="POST",
    )
    try:
        with opener(req, timeout=opts["timeout"]) as res:
            return 200 <= res.status < 300, f"HTTP {res.status}"
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            return False, "the site does not accept this API key (wrong, or the station was deleted or switched off)"
        if e.code == 429:
            return False, "the site says slow down (too many readings); this one was dropped"
        return False, f"the site answered HTTP {e.code}"
    except Exception as e:  # no network, DNS, TLS, timeout
        return False, f"could not reach the site: {e}"


def site_reachable(opts, opener=urllib.request.urlopen):
    """True when the site answers its health page."""
    try:
        with opener(opts["health_url"], timeout=opts["timeout"]) as res:
            return 200 <= res.status < 300
    except Exception:
        return False
