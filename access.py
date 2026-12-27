"""One owner per data volume. Set or rotate credentials from a trusted terminal."""
import argparse
import getpass
import hashlib
import json
import os
import secrets
import sys
import tempfile
import threading
import time
from http.cookies import SimpleCookie, CookieError
from pathlib import Path

FILE = Path(os.getenv('BYECHINESE_DATA', Path(__file__).resolve().parent)) / '.private' / 'owner.json'
TTL = 12 * 60 * 60


def derive(password, salt):
    return hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**15, r=8,
                          p=3, maxmem=64 * 1024 * 1024).hex()


def set_owner(username, password):
    if not username.strip() or len(username)>80 or not username.isprintable():
        raise ValueError('Enter a username of 1–80 printable characters.')
    if len(password)<15 or len(password)>256 or not password.strip():
        raise ValueError('Use a password of 15–256 characters.')
    salt = secrets.token_hex(16)
    record = dict(username=username.strip(),salt=salt,digest=derive(password,salt))
    FILE.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile('w',dir=FILE.parent,delete=False) as out:
        json.dump(record,out)
    os.replace(out.name,FILE)


def cookie_token(header, name):
    jar = SimpleCookie()
    try:
        jar.load(header)
    except CookieError:
        return ''
    return jar[name].value if name in jar else ''


class Sessions:
    def __init__(self):
        self.lock = threading.Lock()
        self.tokens = {}
        self.failures = []

    def login(self, username, password):
        with self.lock:
            now = time.monotonic()
            self.failures = [t for t in self.failures if now-t < 60]
            if len(self.failures) >= 5:
                return 429, ''
            if not FILE.is_file():
                return 403, ''
            owner = json.loads(FILE.read_text())
            digest = derive(password,owner['salt'])
            if not (secrets.compare_digest(digest,owner['digest']) and
                    secrets.compare_digest(username.encode(),owner['username'].encode())):
                self.failures.append(now)
                return 401, ''
            self.failures.clear()
            token = secrets.token_urlsafe(32)
            if len(self.tokens) >= 32:
                self.tokens.pop(next(iter(self.tokens)))
            self.tokens[token] = (now + TTL, owner['salt'])
            return 303, token

    def valid(self, token):
        with self.lock:
            expiry, salt = self.tokens.get(token,(0,None))
            if expiry > time.monotonic() and FILE.is_file():
                if json.loads(FILE.read_text())['salt'] == salt:
                    return True
            self.tokens.pop(token,None)
            return False

    def discard(self, token):
        with self.lock:
            self.tokens.pop(token,None)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('username')
    parser.add_argument('--stdin',action='store_true',help='Read a single password line for automation')
    args = parser.parse_args()
    if args.stdin:
        password = sys.stdin.readline().rstrip('\r\n')
    else:
        if not sys.stdin.isatty():
            parser.error('Run in an interactive terminal or use --stdin.')
        password = getpass.getpass('New ByeChinese password: ')
        if password != getpass.getpass('Confirm password: '):
            parser.error('Passwords do not match.')
    try:
        set_owner(args.username,password)
    except ValueError as exc:
        parser.error(str(exc))
    print('Owner saved. Sign in to ByeChinese with your new credentials.')
