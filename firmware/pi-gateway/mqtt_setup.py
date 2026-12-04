"""
How the gateway's MQTT client is set up from the "mqtt" section of pi_config.json.

Kept free of any radio or board imports so it can be tested on any computer (test_mqtt_setup.py).

With no new settings nothing changes: a plain TCP connection with no login, as before. To publish to a broker that is
reached over the internet, such as OpenIoTwx's (wss://openiotwx.k8s.ucar.edu/mqtt), add to the "mqtt" section:

    "broker_ip": "openiotwx.k8s.ucar.edu",
    "broker_port": 443,
    "transport": "websockets",      # MQTT inside an HTTPS connection; "tcp" (the default) is the plain protocol
    "ws_path": "/mqtt",             # the web path of the broker (websockets only)
    "tls": true,                    # encrypt, and check the server's certificate
    "username": "pi-01",
    "keepalive": 30                 # seconds; a shorter one suits connections that pass through a web proxy

The password is NOT meant to live in pi_config.json. Put it in the environment of the service instead
(IOTWX_MQTT_PASSWORD, for example with `Environment=` in lora-gateway.service, readable only by root), and the user name
can be given the same way (IOTWX_MQTT_USERNAME). A "password" in the file still works if you must.
"""
import os

import paho.mqtt.client as mqtt
from paho.mqtt.client import CallbackAPIVersion

TRANSPORTS = ("tcp", "websockets")


def mqtt_options(mqtt_cfg, env=None):
    """Read the connection options from the config (and the environment for the login). Raises ValueError for a bad one."""
    env = os.environ if env is None else env
    mqtt_cfg = mqtt_cfg or {}
    transport = str(mqtt_cfg.get("transport", "tcp")).strip().lower()
    if transport not in TRANSPORTS:
        raise ValueError(f"mqtt.transport must be one of {TRANSPORTS}, not {transport!r}")
    ws_path = str(mqtt_cfg.get("ws_path", "/mqtt"))
    if not ws_path.startswith("/"):
        ws_path = "/" + ws_path
    try:
        keepalive = int(mqtt_cfg.get("keepalive", 120))
    except (TypeError, ValueError):
        raise ValueError("mqtt.keepalive must be a number of seconds")
    if keepalive < 5:
        raise ValueError("mqtt.keepalive must be at least 5 seconds")
    return {
        "transport": transport,
        "ws_path": ws_path,
        "tls": bool(mqtt_cfg.get("tls", False)),
        "username": str(env.get("IOTWX_MQTT_USERNAME") or mqtt_cfg.get("username") or ""),
        "password": str(env.get("IOTWX_MQTT_PASSWORD") or mqtt_cfg.get("password") or ""),
        "keepalive": keepalive,
    }


def build_client(client_id, opts):
    """A paho client configured with the options above. Callbacks are set by the caller."""
    client = mqtt.Client(CallbackAPIVersion.VERSION2, client_id=client_id, transport=opts["transport"])
    if opts["transport"] == "websockets":
        client.ws_set_options(path=opts["ws_path"])
    if opts["tls"]:
        # The system's certificate authorities, and the server's name is checked: a fake broker cannot pass for the real one.
        client.tls_set()
    if opts["username"]:
        client.username_pw_set(opts["username"], opts["password"])
    return client
