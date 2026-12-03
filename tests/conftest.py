from pathlib import Path

import pytest

from watchforge.service import WatchForge


@pytest.fixture
def data(tmp_path):
    return Path(tmp_path / "data")


@pytest.fixture
def service(data):
    with WatchForge(data) as opened:
        yield opened
