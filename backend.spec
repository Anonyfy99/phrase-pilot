# PyInstaller: packs bridge.py, dj_app and Python itself into dist/phrase-pilot-backend, which the release app carries.
from PyInstaller.utils.hooks import collect_data_files

a = Analysis(
    ["bridge.py"],
    datas=[("dj_app/cue_model.json", "dj_app"), *collect_data_files("anthropic")],
    hiddenimports=["serato_tools.crate", "serato_tools.track_cues_v2", "serato_tools.track_beatgrid"],
    # not needed, but packed if they happen to be installed, for example by requirements-dev.txt. tools/third_party.py checks
    excludes=["tkinter", "matplotlib", "PIL", "sklearn", "joblib", "threadpoolctl", "IPython", "pytest", "setuptools", "pip", "rich",
              "markdown_it", "mdurl", "pygments", "requests", "urllib3", "certifi", "charset_normalizer", "tomli"],
)
exe = EXE(PYZ(a.pure), a.scripts, exclude_binaries=True, name="phrase-pilot-backend", console=True)
COLLECT(exe, a.binaries, a.datas, name="phrase-pilot-backend")
