import unittest

from careergraph.ingest.gate import find_secrets, redact_contacts

# Built from parts so that secret scanners do not flag this file.
FAKE = {
    "google-api-key": "AIza" + "B" * 35,
    "groq-key": "gsk_" + "a1" * 20,
    "github-token": "ghp_" + "Z9" * 18,
    "private-key": "-----BEGIN " + "PRIVATE KEY-----",
    "url-password": "postgres://admin:" + "hunter22@db.example.com/app",
}


class SecretTests(unittest.TestCase):
    def test_known_formats_are_found_with_their_line(self) -> None:
        for rule, value in FAKE.items():
            with self.subTest(rule):
                found = find_secrets(f"first line\nvalue = {value}")
                self.assertIn((rule, 2), [(f.rule, f.line) for f in found])

    def test_firmware_passwords_are_found(self) -> None:
        for line in (
            '#define WIFI_PASSWORD "' + 'sunny-day-42"',
            'const char* password = "' + 'sunny-day-42";',
            'String USER_PASS = "' + 'sunny-day-42";',
            '"api_key": "' + 'q8w7e6r5t4"',
            'config["secret"] = "' + 'q8w7e6r5t4"',
        ):
            with self.subTest(line.split("=")[0]):
                self.assertTrue(find_secrets(line))

    def test_placeholders_and_lookups_are_not_secrets(self) -> None:
        for line in (
            'password = "your_password"',
            'API_KEY="<paste key>"',
            'api_key = os.environ["GROQ_API_KEY"]',
            "The password field is required.",
        ):
            with self.subTest(line):
                self.assertEqual(find_secrets(line), [])

    def test_new_style_google_keys_are_found(self) -> None:
        self.assertEqual([f.rule for f in find_secrets("key AQ." + "Ab1_" * 12)], ["google-auth-key"])

    def test_a_finding_never_contains_the_value(self) -> None:
        for value in FAKE.values():
            self.assertNotIn(value, repr(find_secrets(value)))


class ContactTests(unittest.TestCase):
    def test_email_and_phone_are_removed(self) -> None:
        text, count = redact_contacts("Call +91 9000000001 or 9000000001, mail a.b@example.co.in")
        self.assertEqual(count, 3)
        self.assertNotRegex(text, r"\d{5}|@")

    def test_ordinary_numbers_and_links_survive(self) -> None:
        text = "401,059 lesions, 2017 -- 2021, rank 1891, https://x.com/9876543210/a, 0.7481"
        self.assertEqual(redact_contacts(text), (text, 0))


if __name__ == "__main__":
    unittest.main()
