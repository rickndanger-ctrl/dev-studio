#!/usr/bin/env python3
"""Recover names only when current inventory agrees with the recorded roster."""
import argparse
import json
import os
import re
import shlex
import subprocess
import sys


def _query(command, *args):
    try:
        p = subprocess.run(shlex.split(command) + list(args), capture_output=True, text=True, timeout=10)
        return json.loads(p.stdout)['result'] if p.returncode == 0 else None
    except (ValueError, KeyError, TypeError, OSError, subprocess.TimeoutExpired):
        return None


def legacy_bindings(command, peers, studio_dir):
    """Derive transient bindings only inside one exact, uniquely named workspace."""
    if not studio_dir or not peers:
        return peers
    try:
        with open(os.path.join(studio_dir, 'team.json'), encoding='utf-8') as f:
            team = json.load(f)
        roles = {name: re.fullmatch(r'(.+)-(architect|main|reviewer|worker-[1-9][0-9]*)', name) for name in peers}
        if not all(roles.values()) or len({m.group(1) for m in roles.values()}) != 1:
            return peers
        prefix = next(iter(roles.values())).group(1)
        kinds = {p.get('kind') for p in peers.values() if isinstance(p, dict)}
        if not kinds or not kinds <= {'claude', 'codex'}:
            return peers
        suffix = next(iter(kinds)) if len(kinds) == 1 else 'mixed'
        recorded_kinds = team.get('kinds', {})
        if not isinstance(recorded_kinds, dict) or any(recorded_kinds.get(m.group(2), peers[n].get('kind')) != peers[n].get('kind') for n, m in roles.items()):
            return peers
        label = ('Dev Studio · ' + suffix.capitalize()) if prefix == 'studio' else prefix + '-' + suffix
        workspaces = (_query(command, 'workspace', 'list') or {}).get('workspaces', [])
        hits = [w for w in workspaces if isinstance(w, dict) and w.get('label') == label and w.get('workspace_id')]
        if len(hits) != 1:
            return peers
        ws = hits[0]['workspace_id']
        if team.get('workspace_id') and team['workspace_id'] != ws:
            return peers
        panes = (_query(command, 'pane', 'list') or {}).get('panes', [])
        out = {n: dict(p) for n, p in peers.items()}
        for name, match in roles.items():
            if out[name].get('pane_id'):
                continue
            role, kind = match.group(2), out[name].get('kind')
            hits = [p for p in panes if isinstance(p, dict) and p.get('workspace_id') == ws and
                    isinstance(p.get('label'), str) and p['label'].split(' · ')[0] == role and
                    p['label'].split(' · ')[-1] == kind and p.get('pane_id')]
            if len(hits) == 1:
                out[name]['pane_id'] = hits[0]['pane_id']
                out[name]['workspace_id'] = ws
        return out
    except (OSError, ValueError, TypeError, AttributeError):
        return peers


def inventory(command):
    try:
        p = subprocess.run(shlex.split(command) + ['agent', 'list'], capture_output=True, text=True, timeout=10)
        if p.returncode:
            return None
        rows = json.loads(p.stdout)['result']['agents']
        return rows if isinstance(rows, list) and all(isinstance(x, dict) for x in rows) else None
    except (ValueError, KeyError, TypeError, OSError, subprocess.TimeoutExpired):
        return None


def scoped(rows, peers):
    """Return verified named members and safe candidates; ambiguity always fails closed."""
    if not isinstance(peers, dict):
        return {}, []
    panes = [p.get('pane_id') for p in peers.values() if isinstance(p, dict)]
    names = [a.get('name') for a in rows if a.get('name')]
    agent_panes = [a.get('pane_id') for a in rows if a.get('pane_id')]
    table, candidates = {}, []
    for name, peer in peers.items():
        if not isinstance(name, str) or not isinstance(peer, dict):
            continue
        pane, kind = peer.get('pane_id'), peer.get('kind')
        if not isinstance(pane, str) or not pane or panes.count(pane) != 1 or kind not in ('codex', 'claude'):
            continue
        matches = [a for a in rows if a.get('pane_id') == pane]
        if len(matches) != 1 or agent_panes.count(pane) != 1 or names.count(name) > 1:
            continue
        agent = matches[0]
        if peer.get('workspace_id') and agent.get('workspace_id') != peer['workspace_id']:
            continue
        if agent.get('agent') != kind:
            continue
        current = agent.get('name')
        if current == name and names.count(name) == 1:
            table[name] = {'status': agent.get('agent_status', 'unknown'), 'pane': pane}
        elif not current and name not in names:
            title = agent.get('terminal_title_stripped')
            if kind == 'claude' and title and title != name:
                continue
            candidates.append((pane, name))
    return table, candidates


def confirmed_candidates(herdr, peers, rows, candidates):
    """Check current pane identity before mutating an unnamed agent."""
    result = _query(herdr, 'pane', 'list')
    panes = result.get('panes') if isinstance(result, dict) else None
    if not isinstance(panes, list):
        return []
    confirmed = []
    for pane, name in candidates:
        peer = peers[name]
        matches = [p for p in panes if isinstance(p, dict) and p.get('pane_id') == pane]
        agents = [a for a in rows if a.get('pane_id') == pane]
        if len(matches) != 1 or len(agents) != 1:
            continue
        current, agent = matches[0], agents[0]
        ws, label = current.get('workspace_id'), current.get('label')
        if not ws or agent.get('workspace_id') != ws or (peer.get('workspace_id') and peer['workspace_id'] != ws):
            continue
        recorded = peer.get('pane_label')
        if recorded:
            if not isinstance(recorded, str) or label != recorded:
                continue
        else:
            role = re.fullmatch(r'.+-(architect|main|reviewer|worker-[1-9][0-9]*)', name)
            if not role or not isinstance(label, str):
                continue
            pieces = label.split(' · ')
            if len(pieces) < 3 or pieces[0] != role.group(1) or pieces[-1] != peer.get('kind'):
                continue
        confirmed.append((pane, name))
    return confirmed


def recover(herdr, peers, rename=True, studio_dir=None):
    if not isinstance(peers, dict) or any(not isinstance(n, str) or not isinstance(p, dict) for n, p in peers.items()):
        return None
    if any(not p.get("pane_id") for p in peers.values() if isinstance(p, dict)):
        peers = legacy_bindings(herdr, peers, studio_dir)
    rows = inventory(herdr)
    if rows is None:
        return None
    table, candidates = scoped(rows, peers)
    if rename and candidates:
        for pane, name in confirmed_candidates(herdr, peers, rows, candidates):
            try:
                subprocess.run(shlex.split(herdr) + ['agent', 'rename', pane, name], capture_output=True, text=True, timeout=10)
            except (OSError, ValueError, subprocess.TimeoutExpired):
                continue
        rows = inventory(herdr)
        if rows is None:
            return None
        table, _ = scoped(rows, peers)
    return table


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--herdr', required=True)
    parser.add_argument('--studio', required=True)
    args = parser.parse_args()
    try:
        with open(os.path.join(args.studio, 'peers.json'), encoding='utf-8') as f:
            peers = json.load(f)
        result = recover(args.herdr, peers, studio_dir=args.studio)
        if result is None or not isinstance(peers, dict) or not peers or len(result) != len(peers):
            return 1
        print(json.dumps(result))
        return 0
    except (OSError, ValueError, TypeError):
        return 1


if __name__ == '__main__':
    sys.exit(main())
