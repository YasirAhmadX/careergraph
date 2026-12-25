"""The gate every text passes before it is stored, embedded or sent to a model.

A text with a secret is refused whole. Findings carry the rule and line number,
never the value, so they are safe to log.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

_SECRET_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("private-key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("google-api-key", re.compile(r"\bAIza[0-9A-Za-z_\-]{35}")),
    ("google-auth-key", re.compile(r"\bAQ\.[0-9A-Za-z_\-]{35,}")),
    ("groq-key", re.compile(r"\bgsk_[0-9A-Za-z]{20,}")),
    ("openai-style-key", re.compile(r"\bsk-(?!(?:container|estimator|text|toggleable|parallel|label|dashed|hidden|top)[-_])[0-9A-Za-z_\-]{20,}")),
    ("github-token", re.compile(r"\b(?:gh[pousr]_[0-9A-Za-z]{30,}|github_pat_\w{20,})")),
    ("huggingface-token", re.compile(r"\bhf_[0-9A-Za-z]{30,}")),
    ("aws-access-key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("url-password", re.compile(r"\b[a-z][a-z0-9+.\-]*://[^\s/:@]+:[^\s/@]+@", re.I)),
)

# A quoted value assigned to a name such as password, WIFI_PASS or api_key.
_ASSIGNED_SECRET = re.compile(
    r"""(?ix)
    \b [\w.\-]* (?: password | passwd | passphrase | wifi_?pass | user_?pass | _pass
                  | secret | api_?key | auth_?token | access_?token ) [\w\-]*
    ["']? \s* (?: \] \s* )? (?: := | [=:] | \s ) \s*
    ["'] (?P<value> [^"'\s]{6,} ) ["']
    """
)
_PLACEHOLDER = re.compile(
    r"(?i)^(?:<.*>|\$\{?.*|%.*%|\{.*\}|x{4,}|\*{4,}|\.{3,}"
    r"|.*(?:your|example|placeholder|changeme|change_me|dummy|redacted|_here).*|api[_ -]?key)$"
)

_EMAIL = re.compile(r"[\w.+\-]+@[\w\-]+(?:\.[\w\-]+)+")
# Ten or more digits with a leading + or phone-like separators, or a bare
# ten-digit Indian mobile number. Digits inside URLs and identifiers are left.
_PHONE = re.compile(
    r"(?<![\w/=.\-])(?:\+\d{1,3}[\s\-]?(?:\(?\d{2,5}\)?[\s\-]?){2,4}\d{0,4}|[6-9]\d{9})(?![\w/])"
)


@dataclass(frozen=True)
class Finding:
    """Where a secret was found. The value is left out on purpose."""

    rule: str
    line: int


def find_secrets(text: str) -> list[Finding]:
    """Return one finding per suspicious line and rule."""
    found: list[Finding] = []
    for number, line in enumerate(text.splitlines(), start=1):
        found.extend(Finding(rule, number) for rule, rx in _SECRET_RULES if rx.search(line))
        match = _ASSIGNED_SECRET.search(line)
        if match and not _PLACEHOLDER.match(match["value"]):
            found.append(Finding("assigned-secret", number))
    return found


def redact_contacts(text: str) -> tuple[str, int]:
    """Replace email addresses and phone numbers, and count the replacements."""
    text, emails = _EMAIL.subn("[email removed]", text)
    text, phones = _PHONE.subn("[phone removed]", text)
    return text, emails + phones
