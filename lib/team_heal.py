#!/usr/bin/env python3
"""Public-package entry point for the shared standalone control recovery core."""
from pathlib import Path

_core_path = Path(__file__).resolve().parent.parent / 'control' / 'lib' / 'team_heal.py'
_original_name = __name__
__name__ = '_studio_recovery_core'
try:
    exec(compile(_core_path.read_text(encoding='utf-8'), str(_core_path), 'exec'), globals())
finally:
    __name__ = _original_name


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--herdr', required=True)
    parser.add_argument('--studio', required=True)
    args = parser.parse_args()
    try:
        with open(os.path.join(args.studio, 'peers.json'), encoding='utf-8') as f:
            peers = json.load(f)
        result = recover(args.herdr, peers, studio_dir=args.studio)
        from agent_recovery import recover_failed_codex
        if result is not None:
            recover_failed_codex(args.herdr, args.studio)
        if result is None or not isinstance(peers, dict) or not peers or len(result) != len(peers):
            return 1
        print(json.dumps(result))
        return 0
    except (OSError, ValueError, TypeError):
        return 1


if __name__ == '__main__':
    sys.exit(main())
