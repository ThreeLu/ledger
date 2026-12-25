#!/usr/bin/env python3
"""Scan the Git index without logging matched values."""
import re
import subprocess
import sys
from pathlib import PurePosixPath

secret = re.compile(rb'github_pat_[A-Za-z0-9_]{40,}|gh[pousr]_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9_-]{25,}|-----BEGIN (?:OPENSSH |RSA |EC )?PRIVATE KEY|AGE-SECRET-KEY-1[A-Z0-9]{40,}')
private = re.compile(r'(^|/)(?:\.env(?:\..*)?|env\.backup|(?:inventory|life|finance|story|profile|ai)\.json|(?:photos|thumbs|backup-tmp)/.*)$|\.(?:local\.md|pdf|sqlite3?|db|pem|key|age|xlsx|csv|heic|jpe?g|zip|tar)$', re.I)


def git(*args):
    return subprocess.check_output(['git', *args])


def scan():
    entries = git('ls-files', '-s', '-z').split(b'\0')
    bad = []
    for item in entries:
        if not item:
            continue
        meta, raw = item.split(b'\t', 1)
        name = raw.decode(errors='replace')
        mode, oid, stage = meta.split()
        if mode == b'160000' or stage != b'0':
            bad.append(name)
            continue
        if private.search(name) and PurePosixPath(name).name != '.env.example':
            bad.append(name)
        elif secret.search(git('cat-file', 'blob', oid.decode())):
            bad.append(name)
    if bad:
        print('检查未通过，请核实敏感文件或密钥。命中数量', len(bad), file=sys.stderr)
        return 1
    print('Git 索引隐私检查通过')
    return 0


if __name__ == '__main__':
    sys.exit(scan())
