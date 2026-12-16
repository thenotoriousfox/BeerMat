"""A team's photo cut to a circle for the TV's spotlight: made here, in a thread of its own, as a picture file.

The spotlight used to cut the photo with a Canvas, painted once both its Image and the Canvas's own copy had loaded: on
the venue's Windows laptop (Direct3D) a fastest team's photo stayed an empty disc. A plain Image of a picture made here
draws the same with every graphics driver, and the TV shows the team's initial until (or unless) it arrives.

It isn't a QML image provider: Qt's picture loader calls one while holding its own lock and then waits for Python, and
the main thread, in Python, could be waiting for that lock to change the same picture: the desk and the TV froze. Qt
only ever loads a finished file here.

install(engine) gives QML `roundPhotos`: want(url) has a photo made, files[url] is its file once it's there. TvStage.qml's
spotlight uses it."""
import tempfile
import threading
from pathlib import Path
from urllib.request import urlopen

from PySide6.QtCore import Property, QObject, QRectF, Qt, QUrl, Signal, Slot
from PySide6.QtGui import QBrush, QImage, QPainter, QTransform

SIDE = 1000      # pixels across: the biggest disc, sharp on a 4K TV too
KEEP = 64        # photos at a time


def fetch(url):
    """The photo's bytes: from the quiz server (http) or a file (tests, previews). None when it can't be had."""
    try:
        if url.startswith(('http://', 'https://')):
            with urlopen(url, timeout=8) as response:
                return response.read(4 * 1024 * 1024)
        with open(QUrl(url).toLocalFile() if url.startswith('file:') else url, 'rb') as f:
            return f.read(4 * 1024 * 1024)
    except (OSError, ValueError):
        return None


def round_photo(photo, side):
    """The photo filled into a circle `side` pixels across, from its middle, on a transparent square."""
    out = QImage(side, side, QImage.Format.Format_ARGB32_Premultiplied)
    out.fill(Qt.GlobalColor.transparent)
    if photo.isNull() or side < 1:
        return out
    crop = min(photo.width(), photo.height())
    square = photo.copy((photo.width() - crop) // 2, (photo.height() - crop) // 2, crop, crop)
    scaled = square.scaled(side, side, Qt.AspectRatioMode.IgnoreAspectRatio, Qt.TransformationMode.SmoothTransformation)
    painter = QPainter(out)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    painter.setPen(Qt.PenStyle.NoPen)
    brush = QBrush(scaled); brush.setTransform(QTransform())
    painter.setBrush(brush)
    painter.drawEllipse(QRectF(0, 0, side, side))
    painter.end()
    return out


class RoundPhotos(QObject):
    filesChanged = Signal()
    _made = Signal(str, str)

    def __init__(self, parent=None):
        super().__init__(parent)
        self._folder = tempfile.TemporaryDirectory(prefix='beermat-photos-', ignore_cleanup_errors=True)
        self._files, self._making, self._count = {}, set(), 0
        # From the photo's thread to this one: QML hears of it only on the main thread.
        self._made.connect(self._add, Qt.ConnectionType.QueuedConnection)

    @Property('QVariantMap', notify=filesChanged)
    def files(self):
        return self._files

    @Slot(str)
    def want(self, url):
        """Have the photo made, unless it is already (one that couldn't be had is tried again the next time)."""
        if not url or url in self._files or url in self._making:
            return
        self._making.add(url); self._count += 1
        threading.Thread(target=self._make, args=(url, Path(self._folder.name) / f'{self._count}.png'), daemon=True).start()

    def _make(self, url, file):
        made = ''
        try:
            data = fetch(url)
            photo = QImage.fromData(data) if data else QImage()
            if not photo.isNull() and round_photo(photo, SIDE).save(str(file)):
                made = QUrl.fromLocalFile(str(file)).toString()
        finally:
            try:
                self._made.emit(url, made)
            except RuntimeError:
                pass      # the desk closed meanwhile

    @Slot(str, str)
    def _add(self, url, file):
        self._making.discard(url)
        if not file:
            return
        files = {**self._files, url: file}
        for old in list(files)[:-KEEP]:
            Path(QUrl(files.pop(old)).toLocalFile()).unlink(missing_ok=True)
        self._files = files
        self.filesChanged.emit()


def install(engine):
    engine.rootContext().setContextProperty('roundPhotos', RoundPhotos(engine))
