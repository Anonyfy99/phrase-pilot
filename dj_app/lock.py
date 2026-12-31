"""One change at a time to a shared file, even from two app commands running at once."""
import fcntl
from contextlib import contextmanager


@contextmanager
def locked(folder):
    folder.mkdir(parents=True, exist_ok=True)
    with open(folder / ".lock", "w") as f:
        fcntl.flock(f, fcntl.LOCK_EX)  # let go when the file closes, also after a crash
        yield
