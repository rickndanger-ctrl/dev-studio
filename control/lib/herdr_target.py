"""Resolve a target only through the project's verified Studio roster."""
import glob
import json
import os
import shlex
import sys


def rosters(project):
    root = os.path.realpath(os.path.expanduser(project))
    studio = os.path.join(root, '.studio')
    files = [os.path.join(studio, 'peers.json')] + glob.glob(os.path.join(studio, 'teams', '*', 'peers.json'))
    matches = []
    for path in files:
        if not os.path.realpath(path).startswith(os.path.realpath(studio) + os.sep):
            continue
        try:
            with open(path, encoding='utf-8') as f:
                peers = json.load(f)
            if isinstance(peers, dict):
                matches.append((os.path.dirname(path), peers))
        except (OSError, ValueError):
            continue
    return matches


def roster(project, want):
    matches = [(directory, peers) for directory, peers in rosters(project) if want in peers]
    return matches[0] if len(matches) == 1 else None


def architect(project):
    candidates = [name for _, peers in rosters(project) for name, peer in peers.items()
                  if isinstance(name, str) and name.endswith('-architect') and isinstance(peer, dict)]
    return candidates[0] if len(candidates) == 1 else None


def resolve(want, command, project, helper):
    found = roster(project, want)
    if not found:
        return None
    studio_dir, peers = found
    namespace = {'__name__': 'team_heal_dispatch'}
    exec(compile(helper, 'team_heal.py', 'exec'), namespace)
    table = namespace['recover'](command, peers, studio_dir=studio_dir)
    return table.get(want, {}).get('pane') if table is not None else None


def main(argv):
    try:
        if len(argv) == 3 and argv[1] == '--architect':
            target = architect(argv[2])
            if target:
                print(target)
                return 0
            return 1
        session, want, project, helper = argv[1:5]
        command = 'herdr --session ' + shlex.quote(session)
        target = resolve(want, command, project, helper)
        if not target:
            print('missing or ambiguous roster-bound agent', file=sys.stderr)
            return 1
        print(target)
        return 0
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv))
