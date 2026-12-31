# PyInstaller: packs bridge.py, dj_app and Python itself into dist/phrase-pilot-backend, which the release app carries.
from PyInstaller.utils.hooks import collect_data_files

a = Analysis(
    ["bridge.py"],
    datas=[("dj_app/cue_model.json", "dj_app"), *collect_data_files("anthropic")],
    hiddenimports=["serato_tools.crate", "serato_tools.track_cues_v2", "serato_tools.track_beatgrid"],
    excludes=["tkinter", "matplotlib", "PIL", "sklearn", "IPython", "pytest", "setuptools", "pip"],
)
exe = EXE(PYZ(a.pure), a.scripts, exclude_binaries=True, name="phrase-pilot-backend", console=True)
COLLECT(exe, a.binaries, a.datas, name="phrase-pilot-backend")
