#!/usr/bin/env python3
"""Print SQL that sets the Supabase administrator account. Run it in your own terminal:

    python3 -I scripts/set-admin.py > /tmp/tapin-admin.sql && supabase db query --remote -f /tmp/tapin-admin.sql
    rm /tmp/tapin-admin.sql

The password is typed at a hidden prompt and only its salted hash is printed.
"""
import getpass
import hashlib
import secrets
import sys


def admin_sql(username, password):
    if not username or not password:
        raise SystemExit("Username and password are required")
    salt = secrets.token_hex(16)
    # The same formula the API checks: sha256(salt + password).
    digest = hashlib.sha256((salt + password).encode()).hexdigest()
    quoted = username.replace("'", "''")
    return ("begin;\ndelete from app.sessions where admin_username is not null;\ndelete from app.admin_credential;\n"
            f"insert into app.admin_credential (username, salt, hash) values ('{quoted}', '{salt}', '{digest}');\ncommit;")


if __name__ == "__main__":
    print("Administrator username: ", end="", file=sys.stderr, flush=True)
    username = input().strip()
    password = getpass.getpass("Password (at least 8 characters): ")
    if len(password) < 8 or password != getpass.getpass("Password again: "):
        raise SystemExit("Passwords must match and have at least 8 characters")
    print(admin_sql(username, password))
