import importlib.util
import json
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch


def load(name):
    spec = importlib.util.spec_from_file_location("studio3d_" + name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


launcher = load("launch")
installer = load("install")
verifier = load("verify")


class LauncherTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.config = {"launch_agents": str(self.root), "url": "http://127.0.0.1:8791/",
                       "expected_commands": {label: ["/installed/" + label] for label in launcher.LABELS}}
        self.calls = []
        room = patch.object(launcher, "SHARED_ROOM_URL", "http://100.64.0.2:8791/")
        room.start()
        self.addCleanup(room.stop)

    def tearDown(self):
        self.temp.cleanup()

    def runner(self, status, output=""):
        def call(argv):
            self.calls.append(argv)
            return subprocess.CompletedProcess(argv, status if argv[1] == "print" else 0,
                                               stdout=output if argv[1] == "print" else "", stderr="")
        return call

    def write_job(self, label, **override):
        job = {"Label": label, "ProgramArguments": self.config["expected_commands"][label], "KeepAlive": True}
        job.update(override)
        (self.root / (label + ".plist")).write_bytes(plistlib.dumps(job))

    def test_running_jobs_are_untouched_on_repeated_clicks(self):
        service = launcher.Services(self.config, self.runner(0, "\tstate = running\n"))
        for _ in range(2):
            for label in launcher.LABELS:
                self.assertEqual(service.ensure(label), "already running")
        self.assertTrue(all(call[1] == "print" for call in self.calls))

    def test_loaded_stopped_job_is_started_without_forcing_a_restart(self):
        service = launcher.Services(self.config, self.runner(0, "state = not running\n"))
        self.assertEqual(service.ensure(launcher.LABELS[0]), "started existing job")
        self.assertEqual(self.calls[-1][1], "kickstart")
        self.assertNotIn("-k", self.calls[-1])

    def test_unloaded_existing_job_is_bootstrapped(self):
        self.write_job(launcher.LABELS[0])
        service = launcher.Services(self.config, self.runner(113))
        self.assertEqual(service.ensure(launcher.LABELS[0]), "loaded installed job")
        self.assertEqual(self.calls[-1][1], "bootstrap")

    def test_missing_original_service_does_not_create_a_team(self):
        service = launcher.Services(self.config, self.runner(113))
        with self.assertRaisesRegex(RuntimeError, "Installed service is missing"):
            service.ensure(launcher.LABELS[0])
        self.assertEqual(len(self.calls), 1)

    def test_mismatched_definition_is_never_started(self):
        self.write_job(launcher.LABELS[0], ProgramArguments=["/something/else"])
        service = launcher.Services(self.config, self.runner(113))
        with self.assertRaisesRegex(RuntimeError, "configuration differs"):
            service.ensure(launcher.LABELS[0])
        self.assertEqual(len(self.calls), 1)

    def test_unrelated_service_is_rejected(self):
        service = launcher.Services(self.config, self.runner(113))
        with self.assertRaises(ValueError):
            service.ensure("some.other.agent")
        self.assertEqual(self.calls, [])

    def test_launch_only_checks_herdr_and_opens_viewer(self):
        self.config["expected_commands"][launcher.LABELS[0]] = ["/installed/herdr", "--session", "dev-studio", "server"]
        commands = []

        def fake_run(argv, timeout=15):
            commands.append(argv)
            return subprocess.CompletedProcess(argv, 0, stdout="{}", stderr="")

        with patch.object(launcher.Services, "ensure", return_value="already running") as ensure, \
                patch.object(launcher, "wait_for"), patch.object(launcher, "run", side_effect=fake_run):
            launcher.launch(self.config)
        self.assertEqual([call.args[0] for call in ensure.call_args_list], list(launcher.LABELS))
        self.assertEqual(commands, [["/installed/herdr", "--session", "dev-studio", "workspace", "list"],
                                    ["/usr/bin/open", "http://127.0.0.1:8791/"]])

    def test_prepare_is_self_contained_and_supervised(self):
        repo = self.root / "checkout"
        studio = self.root / "installed-studio"
        home = self.root / "user"
        for path in (repo / "visualization/server.py", repo / "visualization/dist/index.html", studio / "bin/studio"):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("fixture")
        stage = self.root / "stage"
        installer.prepare(stage, repo, studio, home, Path("/usr/bin/python3"), "0.0.0.0")
        job = plistlib.loads((stage / "dev.studio.3d.plist").read_bytes())
        self.assertTrue(job["KeepAlive"])
        self.assertTrue(job["RunAtLoad"])
        self.assertIn("8791", job["ProgramArguments"])
        self.assertFalse(home.exists())
        app = stage / installer.APP_NAME
        shell = app / "Contents/MacOS/launch"
        subprocess.run(["/bin/bash", "-n", str(shell)], check=True)
        config = json.loads((app / "Contents/Resources/config.json").read_text())
        self.assertEqual(config["expected_commands"]["dev.studio.web"], [str(studio / "bin/studio"), "web", "serve"])
        self.assertEqual(config["url"], "http://127.0.0.1:8791/")
        with self.assertRaisesRegex(ValueError, "never overwrites"):
            installer.prepare(stage, repo, studio, home, Path("/usr/bin/python3"), "0.0.0.0")

    def test_launchctl_nested_coalition_state_does_not_replace_service_state(self):
        read = subprocess.CompletedProcess([], 0, stdout="\tstate = running\n\tpid = 1234\n\tresource coalition = {\n\t\tstate = active\n\t}\n")
        self.assertEqual(verifier.job_summary(read), {"loaded": True, "state": "running", "pid": "1234"})

    def test_shared_launch_wakes_only_local_herdr_and_board_then_opens_alpha(self):
        self.config.update(mode="shared", url=launcher.SHARED_ROOM_URL)
        self.config["expected_commands"][launcher.LABELS[0]] = ["/installed/herdr", "--session", "dev-studio", "server"]
        del self.config["expected_commands"][launcher.LABELS[2]]
        commands = []

        def fake_run(argv, timeout=15):
            commands.append(argv)
            return subprocess.CompletedProcess(argv, 0, stdout="{}", stderr="")

        with patch.object(launcher.Services, "ensure", return_value="already running") as ensure, \
                patch.object(launcher, "wait_for") as wait_for, patch.object(launcher, "run", side_effect=fake_run):
            launcher.launch(self.config)
        self.assertEqual([call.args[0] for call in ensure.call_args_list], list(launcher.LABELS[:2]))
        self.assertEqual([call.args[0] for call in wait_for.call_args_list],
                         ["http://127.0.0.1:8790/api/state", launcher.SHARED_ROOM_URL + "health"])
        self.assertTrue(wait_for.call_args_list[1].args[1]({"ok": True}))
        self.assertFalse(wait_for.call_args_list[1].args[1]({"ok": False}))
        self.assertEqual(commands, [["/installed/herdr", "--session", "dev-studio", "workspace", "list"],
                                    ["/usr/bin/open", launcher.SHARED_ROOM_URL]])

    def test_invalid_viewer_mode_or_destination_fails_before_any_operation(self):
        for mode, url in [("unknown", launcher.SHARED_ROOM_URL),
                          ("shared", "http://127.0.0.1:8791/"),
                          ("local", launcher.SHARED_ROOM_URL),
                          ("shared", "http://evil.test/"),
                          ("shared", launcher.SHARED_ROOM_URL.rstrip("/")),
                          ("shared", None)]:
            with self.subTest(mode=mode, url=url):
                config = dict(self.config, mode=mode, url=url)
                with patch.object(launcher, "Services") as services, \
                        patch.object(launcher, "run") as run, patch.object(launcher, "wait_for") as wait_for:
                    with self.assertRaisesRegex(ValueError, "mode or destination"):
                        launcher.launch(config)
                services.assert_not_called()
                run.assert_not_called()
                wait_for.assert_not_called()

    def shared_stage(self):
        repo, studio, home = self.root / "checkout", self.root / "installed-studio", self.root / "user"
        (studio / "bin").mkdir(parents=True)
        (studio / "bin/studio").write_text("fixture")
        python = self.root / "fixture-python"
        python.write_text("fixture")
        stage = self.root / "shared-stage"
        with patch.dict(os.environ, {"STUDIO_3D_ROOM_URL": "http://100.64.0.2:8791"}):
            manifest = installer.prepare(stage, repo, studio, home, python, "0.0.0.0", shared_viewer=True)
        return stage, repo, studio, home, manifest

    def test_shared_prepare_and_install_need_no_viewer_build_or_launchagent(self):
        stage, repo, studio, home, manifest = self.shared_stage()
        self.assertFalse(repo.exists(), "Shared preparation must not require or create a local viewer checkout/build")
        self.assertFalse(home.exists(), "Preparation must leave installed destinations untouched")
        self.assertIsNone(manifest["plist"])
        self.assertFalse((stage / (installer.LABEL + ".plist")).exists())
        app = stage / installer.APP_NAME
        config = json.loads((app / "Contents/Resources/config.json").read_text())
        self.assertEqual(config["mode"], "shared")
        self.assertEqual(config["url"], launcher.SHARED_ROOM_URL)
        self.assertEqual(set(config["expected_commands"]), set(launcher.LABELS[:2]))
        self.assertEqual(config["expected_commands"]["dev.studio.web"], [str(studio / "bin/studio"), "web", "serve"])
        subprocess.run(["/bin/bash", "-n", str(app / "Contents/MacOS/launch")], check=True)
        with patch.object(installer.Path, "home", return_value=home), \
                patch.object(installer.subprocess, "run", return_value=subprocess.CompletedProcess([], 113)) as run, \
                patch("builtins.print"):
            installer.install(stage)
        installed = home / "Applications" / installer.APP_NAME
        self.assertEqual(json.loads((installed / "Contents/Resources/config.json").read_text()), config)
        self.assertFalse((home / "Library/LaunchAgents").exists())
        self.assertFalse((repo / "visualization/dist").exists())
        self.assertEqual(len(run.call_args_list), 1)
        self.assertEqual(run.call_args.args[0][:2], ["/bin/launchctl", "print"])

    def test_shared_install_preserves_existing_local_viewer_plist_and_app(self):
        stage, _, _, home, _ = self.shared_stage()
        plist = home / "Library/LaunchAgents" / (installer.LABEL + ".plist")
        plist.parent.mkdir(parents=True)
        original = plistlib.dumps({"Label": installer.LABEL, "ProgramArguments": ["/existing/local-viewer"]})
        plist.write_bytes(original)
        marker = home / "Applications" / installer.APP_NAME / "existing-local-app"
        marker.parent.mkdir(parents=True)
        marker.write_text("preserve this app")
        with patch.object(installer.Path, "home", return_value=home), patch.object(installer.subprocess, "run") as run:
            with self.assertRaisesRegex(ValueError, "local viewer service is already installed"):
                installer.install(stage)
        run.assert_not_called()
        self.assertEqual(plist.read_bytes(), original)
        self.assertEqual(marker.read_text(), "preserve this app")
        self.assertEqual(list(marker.parent.iterdir()), [marker])
        self.assertFalse((home / ".dev-studio-3d").exists())

    def test_shared_install_refuses_a_loaded_local_viewer_even_when_plist_is_missing(self):
        stage, _, _, home, _ = self.shared_stage()
        with patch.object(installer.Path, "home", return_value=home), \
                patch.object(installer.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)):
            with self.assertRaisesRegex(ValueError, "already loaded"):
                installer.install(stage)
        self.assertFalse(home.exists())


if __name__ == "__main__":
    unittest.main()
