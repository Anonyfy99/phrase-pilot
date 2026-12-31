"""Your Claude API key, kept in the Mac's Keychain. It is never written to a file or put on a command line."""
import os
import re
import subprocess

SERVICE = os.environ.get("PHRASE_PILOT_KEYCHAIN", "Phrase Pilot Claude key")  # another name for testing
WHERE = ("-s", SERVICE, "-a", "claude")


def load():
    r = subprocess.run(["security", "find-generic-password", *WHERE, "-w"], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else None


def save(key):
    """Checks the key with Anthropic (a free request) and then keeps it."""
    key = key.strip()
    if not re.fullmatch(r"sk-ant-[A-Za-z0-9_-]{8,300}", key):
        raise ValueError("That doesn’t look like a Claude API key. It should start with sk-ant-.")
    from . import claude_set
    with claude_set.plain_errors():
        claude_set.client(key).models.retrieve(claude_set.MODEL)
    # through stdin, because other programs can read command lines
    r = subprocess.run(["security", "-i"], text=True, capture_output=True,
                       input=f'add-generic-password -U -s "{SERVICE}" -a claude -w "{key}"\n')
    if r.returncode or load() != key:
        raise ValueError("The key works, but the Mac’s Keychain didn’t save it.")


def remove():
    subprocess.run(["security", "delete-generic-password", *WHERE], capture_output=True)
    if load():
        raise ValueError("The Mac’s Keychain didn’t remove the key.")
