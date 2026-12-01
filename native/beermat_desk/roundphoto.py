"""A team's photo cut to a circle for the TV's spotlight, made here (image://roundphoto/<url-encoded photo URL>).

The spotlight used to cut the photo with a Canvas, painted once both its Image and the Canvas's own copy had loaded: on
the venue's Windows laptop (Direct3D) a fastest team's photo stayed an empty disc. A plain Image of a picture made here
draws the same with every graphics driver, and the TV shows the team's initial until (or unless) it arrives.

install(engine) adds it to a QML engine; TvStage.qml's spotlight uses it."""
from urllib.parse import unquote
from urllib.request import urlopen

from PySide6.QtCore import QRectF, QSize, Qt, QUrl
from PySide6.QtGui import QBrush, QImage, QPainter, QTransform
from PySide6.QtQuick import QQuickImageProvider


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


class RoundPhotoProvider(QQuickImageProvider):
    def __init__(self):
        # The fetch can wait on the network: QML loads it off the main thread (Image.asynchronous).
        super().__init__(QQuickImageProvider.ImageType.Image, QQuickImageProvider.Flag.ForceAsynchronousImageLoading)
        self._photos = {}

    def requestImage(self, id, size, requested):
        url = unquote(id)
        if url not in self._photos:
            data = fetch(url)
            if len(self._photos) > 24:
                self._photos.clear()
            image = QImage.fromData(data) if data else QImage()
            if image.isNull():
                # Nothing to cut: no picture at all, so the Image reports an error and the TV keeps the initial.
                return QImage()
            self._photos[url] = image
        side = max(requested.width(), requested.height()) if requested and requested.isValid() else 600
        image = round_photo(self._photos[url], max(1, min(side, 2000)))
        if size is not None:
            size.setWidth(image.width()); size.setHeight(image.height())
        return image


def install(engine):
    engine.addImageProvider('roundphoto', RoundPhotoProvider())
