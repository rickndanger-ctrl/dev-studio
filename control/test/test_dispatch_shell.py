"""Execute the generated remote script entirely against a fake Herdr fixture."""
import json
import os
import shutil
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

CONTROL = Path(__file__).resolve().parents[1]

FAKE_HERDR = '''#!{python}
import json, os, sys
path = os.environ['FAKE_HERDR_STATE']
with open(path) as f: state = json.load(f)
args = sys.argv[1:]
if args[:2] == ['--session', 'fixture']:
    args = args[2:]
if args == ['agent', 'list']:
    print(json.dumps({{'result': {{'agents': [state['agent']]}}}}))
elif args == ['pane', 'list']:
    print(json.dumps({{'result': {{'panes': [state['pane']]}}}}))
elif args[:2] == ['agent', 'rename']:
    assert args[2] == state['agent']['pane_id']
    state['agent']['name'] = args[3]
    with open(path, 'w') as f: json.dump(state, f)
elif args[:2] == ['agent', 'prompt']:
    state['target'] = args[2]
    state['brief'] = args[3]
    with open(path, 'w') as f: json.dump(state, f)
else:
    sys.exit(2)
'''


class DispatchShellTests(unittest.TestCase):
    def test_remote_script_heals_then_dispatches_without_base64_command(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            standalone = root / 'standalone-control'
            shutil.copytree(CONTROL, standalone)
            project = root / 'project'
            studio = project / '.studio'
            studio.mkdir(parents=True)
            name = 'fixture-architect'
            (studio / 'peers.json').write_text(json.dumps({name: {'pane_id': 'w1:p1', 'workspace_id': 'w1', 'kind': 'codex', 'pane_label': 'architect · test · codex'}}))
            machine = {'id': 'mini', 'role': 'studio', 'project': str(project), 'architect': name, 'ssh': ['unused.example']}
            config = root / 'machines.json'
            config.write_text(json.dumps({'herdr_session': 'fixture', 'machines': [machine], 'studio_dirs': [], 'remote_path': '$HOME/bin'}))
            brief = root / 'brief.txt'
            brief.write_text('Task: café\nSecond line\n', encoding='utf-8')
            state = root / 'fake-state.json'
            state.write_text(json.dumps({'agent': {'pane_id': 'w1:p1', 'workspace_id': 'w1', 'agent': 'codex', 'agent_status': 'idle'}, 'pane': {'pane_id': 'w1:p1', 'workspace_id': 'w1', 'label': 'architect · test · codex'}}))
            binary = root / 'bin'
            binary.mkdir()
            herdr = binary / 'herdr'
            herdr.write_text(FAKE_HERDR.format(python=sys.executable))
            herdr.chmod(0o755)
            forbidden = binary / 'base64'
            forbidden.write_text('#!/bin/sh\nexit 99\n')
            forbidden.chmod(0o755)
            env = dict(os.environ, HOME=str(root), RE_STUDIO_CONFIG=str(config), DISPATCH_SHOW='1', FAKE_HERDR_STATE=str(state), PATH=str(binary) + os.pathsep + os.environ['PATH'])
            shown = subprocess.run(['/bin/bash', str(standalone / 'bin' / 'dispatch'), 'mini', str(brief)], cwd=root, env=env, capture_output=True, text=True, timeout=20)
            self.assertEqual(shown.returncode, 0, shown.stderr)
            run = subprocess.run(['/bin/bash', '-c', shown.stdout], cwd=root, env=env, capture_output=True, text=True, timeout=20)
            self.assertEqual(run.returncode, 0, run.stderr)
            data = json.loads(state.read_text())
            self.assertEqual(data['agent']['name'], name)
            self.assertEqual(data['target'], 'w1:p1')
            self.assertEqual(data['brief'], 'Task: café\nSecond line')


if __name__ == '__main__':
    unittest.main()
