"""Tests for mqtt_setup.py. Run on any computer with paho-mqtt installed:  python -m unittest edge-servers/test_mqtt_setup.py"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from mqtt_setup import build_client, mqtt_options  # noqa: E402


class Options(unittest.TestCase):
    def test_nothing_set_means_the_old_behaviour(self):
        o = mqtt_options({}, env={})
        self.assertEqual((o["transport"], o["tls"], o["username"], o["password"], o["keepalive"]), ("tcp", False, "", "", 120))

    def test_websockets_over_tls_with_a_login(self):
        o = mqtt_options(
            {"transport": "websockets", "ws_path": "mqtt", "tls": True, "username": "pi-01", "keepalive": 30},
            env={"IOTWX_MQTT_PASSWORD": "from-the-environment"},
        )
        self.assertEqual(o["transport"], "websockets")
        self.assertEqual(o["ws_path"], "/mqtt", "a missing leading slash is added")
        self.assertTrue(o["tls"])
        self.assertEqual((o["username"], o["password"], o["keepalive"]), ("pi-01", "from-the-environment", 30))

    def test_the_environment_wins_over_the_file_for_the_login(self):
        o = mqtt_options({"username": "file-user", "password": "file-pw"}, env={"IOTWX_MQTT_USERNAME": "env-user", "IOTWX_MQTT_PASSWORD": "env-pw"})
        self.assertEqual((o["username"], o["password"]), ("env-user", "env-pw"))
        o = mqtt_options({"username": "file-user", "password": "file-pw"}, env={})
        self.assertEqual((o["username"], o["password"]), ("file-user", "file-pw"), "a password in the file still works")

    def test_bad_settings_are_refused_with_a_clear_message(self):
        for bad in ({"transport": "carrier-pigeon"}, {"keepalive": "soon"}, {"keepalive": 1}):
            with self.assertRaises(ValueError):
                mqtt_options(bad, env={})


class Client(unittest.TestCase):
    def test_the_client_is_built_for_the_chosen_transport(self):
        c = build_client("pi_test", mqtt_options({"transport": "websockets", "tls": True, "username": "u"}, env={"IOTWX_MQTT_PASSWORD": "p"}))
        self.assertEqual(c._transport, "websockets")
        self.assertEqual(c._username, b"u")
        plain = build_client("pi_test", mqtt_options({}, env={}))
        self.assertEqual(plain._transport, "tcp")
        self.assertIsNone(plain._username, "no login is sent unless one is set")


if __name__ == "__main__":
    unittest.main()
