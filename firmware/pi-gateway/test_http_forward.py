"""Tests for http_forward.py. Run on any computer:  python -m unittest firmware/pi-gateway/test_http_forward.py"""
import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from http_forward import http_options, key_for, post_message, site_reachable  # noqa: E402

KEY = "iotwx_" + "a" * 32
OTHER = "iotwx_" + "b" * 32


class Options(unittest.TestCase):
    def test_url_must_be_a_web_address(self):
        with self.assertRaises(ValueError):
            http_options({"url": "broker.example.org:1883"}, env={})
        with self.assertRaises(ValueError):
            http_options({}, env={})

    def test_the_keys_come_from_the_environment(self):
        o = http_options({"url": "https://x.org/api/ingest/gateway"}, env={"IOTWX_API_KEY": KEY, "IOTWX_API_KEY_DF65": OTHER, "PATH": "/bin"})
        self.assertEqual(o["health_url"], "https://x.org/api/health")
        self.assertEqual(key_for(o, "DF65"), OTHER, "a radio station with its own key uses it")
        self.assertEqual(key_for(o, "anything-else"), KEY, "any other radio station uses the Pi's default key")
        self.assertEqual(key_for(http_options({"url": "https://x.org/api/ingest/gateway"}, env={}), "s"), "", "no key at all")


class Server(BaseHTTPRequestHandler):
    seen = []

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("content-length", 0)))
        Server.seen.append((self.path, self.headers.get("x-api-key"), json.loads(body)))
        code = {KEY: 202, OTHER: 401}.get(self.headers.get("x-api-key"), 429)
        self.send_response(code)
        self.end_headers()

    def do_GET(self):
        self.send_response(200 if self.path == "/api/health" else 404)
        self.end_headers()

    def log_message(self, *a):
        pass


class Sending(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = HTTPServer(("127.0.0.1", 0), Server)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()

    def opts(self, env):
        return http_options({"url": self.base + "/api/ingest/gateway", "timeout": 3}, env=env)

    def test_a_reading_is_posted_with_the_key(self):
        Server.seen.clear()
        msg = {"station_id": "s1", "type": "sensor_data", "sensor": "bme680", "measurement": "temperature", "reading_value": 21.5}
        ok, text = post_message(self.opts({"IOTWX_API_KEY": KEY}), "s1", msg)
        self.assertTrue(ok, text)
        self.assertEqual(Server.seen, [("/api/ingest/gateway", KEY, msg)])

    def test_a_refused_key_says_so(self):
        ok, text = post_message(self.opts({"IOTWX_API_KEY": OTHER}), "s1", {})
        self.assertFalse(ok)
        self.assertIn("does not accept this API key", text)

    def test_slow_down_and_missing_key(self):
        ok, text = post_message(self.opts({"IOTWX_API_KEY": "iotwx_" + "c" * 32}), "s1", {})
        self.assertFalse(ok)
        self.assertIn("slow down", text)
        ok, text = post_message(self.opts({}), "s1", {})
        self.assertFalse(ok)
        self.assertIn("IOTWX_API_KEY", text)
        ok, text = post_message(self.opts({"IOTWX_API_KEY": "not-a-key"}), "s1", {})
        self.assertFalse(ok)

    def test_an_unreachable_site_is_reported_not_raised(self):
        o = http_options({"url": "http://127.0.0.1:9/api/ingest/gateway", "timeout": 2}, env={"IOTWX_API_KEY": KEY})
        ok, text = post_message(o, "s1", {})
        self.assertFalse(ok)
        self.assertTrue(text.startswith("could not reach"))
        self.assertFalse(site_reachable(o))

    def test_the_health_check(self):
        self.assertTrue(site_reachable(self.opts({})))


if __name__ == "__main__":
    unittest.main()
