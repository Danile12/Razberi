"""Разбери потом — Linux desktop client."""
import base64
import itertools
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import time

from PyQt6.QtCore import (QFile, QIODevice, QLockFile, QObject, QStandardPaths,
                          Qt, QTimer, QUrl, pyqtSignal, pyqtSlot)
from PyQt6.QtGui import QDesktopServices, QIcon, QShortcut, QKeySequence
from PyQt6.QtNetwork import QLocalServer, QLocalSocket
from PyQt6.QtWebChannel import QWebChannel
from PyQt6.QtWebEngineCore import (QWebEnginePage, QWebEngineProfile, QWebEngineScript,
                                  QWebEngineSettings, QWebEngineUrlRequestJob,
                                  QWebEngineUrlScheme, QWebEngineUrlSchemeHandler)
from PyQt6.QtWebEngineWidgets import QWebEngineView
from PyQt6.QtWidgets import QApplication, QFileDialog, QMainWindow, QMenu, QMessageBox, QSystemTrayIcon

import desktop
from lan import PhoneServer, atomic_write
import services

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'
VERSION = (ROOT / 'VERSION').read_text().strip()
INDEX = 'razberi://app/index.html'
TITLE = 'Разбери потом'
MIMES = {'.js': b'text/javascript', '.css': b'text/css', '.svg': b'image/svg+xml',
         '.ttf': b'font/ttf', '.html': b'text/html'}


def register_scheme():
    scheme = QWebEngineUrlScheme(b'razberi')
    scheme.setSyntax(QWebEngineUrlScheme.Syntax.Host)
    flags = QWebEngineUrlScheme.Flag
    options = flags.SecureScheme | flags.CorsEnabled | flags.ServiceWorkersAllowed
    if hasattr(flags, 'FetchApiAllowed'):
        options |= flags.FetchApiAllowed
    scheme.setFlags(options)
    QWebEngineUrlScheme.registerScheme(scheme)


class Assets(QWebEngineUrlSchemeHandler):
    def __init__(self, parent):
        super().__init__(parent)
        self.files = {'/' + file.name: file for file in WEB.iterdir() if file.suffix in MIMES}

    def requestStarted(self, job):
        url = job.requestUrl()
        file = self.files.get(url.path())
        if url.host() != 'app' or not file or bytes(job.requestMethod()) != b'GET':
            return job.fail(QWebEngineUrlRequestJob.Error.UrlNotFound)
        device = QFile(str(file), job)
        if not device.open(QIODevice.OpenModeFlag.ReadOnly):
            return job.fail(QWebEngineUrlRequestJob.Error.RequestFailed)
        job.reply(MIMES[file.suffix], device)


class Page(QWebEnginePage):
    def acceptNavigationRequest(self, url, kind, main):
        return main and url.toString() == INDEX

    def external(self, request):
        url = request.requestedUrl()
        if request.isUserInitiated() and url.scheme() in ('https', 'http') and url.host():
            QDesktopServices.openUrl(url)

    def permission(self, origin, feature):
        allow = False
        if (origin.scheme() == 'razberi' and origin.host() == 'app' and
                feature == self.Feature.MediaAudioCapture and self.parent().isVisible()):
            allow = QMessageBox.question(self.parent(), TITLE, 'Разрешить запись голосовой заметки?') == \
                QMessageBox.StandardButton.Yes
        policy = self.PermissionPolicy
        self.setFeaturePermission(origin, feature, policy.PermissionGrantedByUser if allow
                                  else policy.PermissionDeniedByUser)


class Bridge(QObject):
    message = pyqtSignal(str)
    completed = pyqtSignal(object, object)

    def __init__(self, window):
        super().__init__(window)
        self.window = window
        self.completed.connect(self.finish)
        self.waiting = {}
        self.sequence = itertools.count(1)
        self.guard = threading.Lock()

    @pyqtSlot(str)
    def receive(self, message):
        try:
            if message.startswith('response:'):
                _, seq, result = message.split(':', 2)
                with self.guard:
                    pending = self.waiting.get(seq)
                    if pending:
                        pending[1] = result
                        pending[0].set()
            else:
                self.window.command(message)
        except Exception:
            self.message.emit('info:Не удалось выполнить действие. Проверьте настройки и права доступа.')

    def request(self, text):
        seq = str(next(self.sequence))
        pending = [threading.Event(), None]
        with self.guard:
            self.waiting[seq] = pending
        try:
            self.message.emit(f'request:{seq}:{text}')
            if not pending[0].wait(20):
                raise TimeoutError
            return pending[1]
        finally:
            with self.guard:
                self.waiting.pop(seq, None)

    @pyqtSlot(object, object)
    def finish(self, callback, result):
        callback(result)

    def run(self, work, callback):
        def thread():
            try:
                result = work()
            except Exception:
                result = False
            try:
                self.completed.emit(callback, result)
            except RuntimeError:
                pass  # The user closed the application.
        threading.Thread(target=thread, daemon=True).start()


class Window(QMainWindow):
    def __init__(self, home, profile, action='show', testing=False):
        super().__init__()
        self.home, self.testing, self.action = home, testing, action
        self.startup = Path(os.getenv('XDG_CONFIG_HOME') or Path.home() / '.config') / 'autostart/razberi.desktop'
        self.bridge = Bridge(self)
        self.send = self.bridge.message.emit
        self.phone = PhoneServer(home, self.bridge.request)
        self.shortcuts = desktop.Shortcuts(self.activate)
        self.ready = self.mini = self.history = self.capturing = self.busy = False
        self.available = self.notes = self.status = ''
        self.settings = self.read('settings.json')
        self.alarms = self.read('alarms.json')
        self.setWindowTitle(TITLE)
        self.resize(1160, 800)
        self.setMinimumSize(360, 460)
        self.tray = QSystemTrayIcon(QApplication.windowIcon(), self)
        menu = QMenu(self)
        menu.addAction('Открыть', lambda: self.activate('show'))
        menu.addAction('Новая запись', lambda: self.activate('quick'))
        menu.addAction('Снимок области', lambda: self.activate('capture'))
        menu.addSeparator()
        menu.addAction('Выйти', QApplication.quit)
        self.tray.setToolTip(TITLE)
        self.tray.setContextMenu(menu)
        self.tray.activated.connect(lambda reason: self.activate('show')
                                    if reason == QSystemTrayIcon.ActivationReason.Trigger else None)
        self.tray.messageClicked.connect(self.reminders)
        if not testing and QSystemTrayIcon.isSystemTrayAvailable():
            self.tray.show()
        QShortcut(QKeySequence('Ctrl+Q'), self, activated=QApplication.quit)
        self.view = QWebEngineView(self)
        self.setCentralWidget(self.view)
        self.page = Page(profile, self.view)
        self.view.setPage(self.page)
        self.view.setContextMenuPolicy(Qt.ContextMenuPolicy.NoContextMenu)
        self.assets = Assets(profile)
        profile.installUrlSchemeHandler(b'razberi', self.assets)
        profile.downloadRequested.connect(self.download)
        self.page.newWindowRequested.connect(self.page.external)
        self.page.featurePermissionRequested.connect(self.page.permission)
        attrs = QWebEngineSettings.WebAttribute
        for attr in [attrs.NavigateOnDropEnabled, attrs.LocalContentCanAccessFileUrls,
                     attrs.LocalContentCanAccessRemoteUrls, attrs.PdfViewerEnabled]:
            self.page.settings().setAttribute(attr, False)
        for attr in [attrs.JavascriptCanAccessClipboard, attrs.JavascriptCanPaste, attrs.LocalStorageEnabled]:
            self.page.settings().setAttribute(attr, True)
        self.channel = QWebChannel(self.page)
        self.channel.registerObject('host', self.bridge)
        self.page.setWebChannel(self.channel)
        library = QFile(':/qtwebchannel/qwebchannel.js')
        if not library.open(QIODevice.OpenModeFlag.ReadOnly):
            raise RuntimeError('Qt WebChannel недоступен')
        script = QWebEngineScript()
        script.setInjectionPoint(QWebEngineScript.InjectionPoint.DocumentCreation)
        script.setWorldId(0)
        script.setRunsOnSubFrames(False)
        script.setSourceCode(bytes(library.readAll()).decode() + '\n;' + (ROOT / 'bridge.js').read_text(encoding='utf-8'))
        self.page.scripts().insert(script)
        self.view.load(QUrl(INDEX))
        if action != 'tray' or not self.tray.isVisible():
            self.show()
        self.timer = QTimer(self)
        self.timer.timeout.connect(self.tick)
        self.timer.start(15000)
        QApplication.clipboard().dataChanged.connect(self.clipboard)
        QApplication.instance().aboutToQuit.connect(self.shutdown)

    def read(self, name):
        try:
            data = json.loads((self.home / name).read_text(encoding='utf-8'))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def shutdown(self):
        self.shortcuts.set_enabled(False)
        self.tray.hide()
        self.phone.stop()

    def closeEvent(self, event):
        if self.tray.isVisible():
            event.ignore()
            self.dismiss()
        elif self.mini:
            event.ignore()
            self.expand()
        else:
            event.accept()
            QApplication.quit()

    def changeEvent(self, event):
        super().changeEvent(event)
        if self.isMinimized() and getattr(self, 'ready', False):
            self.send('lock')

    def dismiss(self):
        self.send('lock')
        self.expand()
        if self.tray.isVisible():
            self.hide()
        else:
            self.showMinimized()

    def expand(self):
        if self.mini:
            self.mini = False
            self.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint, False)
            self.setMinimumSize(360, 460)
            self.restoreGeometry(self.original)
            self.show()
            self.send('expand')

    def activate(self, action):
        if not self.ready:
            self.action = action
            return
        if action == 'tray':
            return
        if action == 'capture':
            return self.capture()
        if action == 'quick':
            if not self.mini:
                self.original = self.saveGeometry()
                self.mini = True
                self.setMinimumSize(340, 210)
                self.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint)
                self.showNormal()
                self.resize(560, 225)
            self.send('mini')
        else:
            self.expand()
        if self.isMinimized():
            self.showNormal()
        self.show()
        self.raise_()
        self.activateWindow()
        self.view.setFocus()

    def download(self, item):
        name = Path(item.suggestedFileName()).name
        folder = QStandardPaths.writableLocation(QStandardPaths.StandardLocation.DownloadLocation)
        target, _ = QFileDialog.getSaveFileName(self, 'Сохранить файл', str(Path(folder) / name))
        if target:
            item.setDownloadDirectory(str(Path(target).parent))
            item.setDownloadFileName(Path(target).name)
            item.accept()

    def capture(self):
        if self.capturing:
            return
        self.capturing = True
        visible = self.isVisible() and not self.isMinimized()
        if visible:
            self.hide()
            self.send('lock')

        def finish(data):
            self.capturing = False
            if visible or data is False:
                self.activate('show')
            if data is False:
                self.send('info:Для снимка установите gnome-screenshot, Spectacle, Flameshot или grim и slurp.')
            elif data:
                self.send('shot:' + base64.b64encode(data).decode())
        QTimer.singleShot(260, lambda: self.bridge.run(desktop.capture, finish))

    def clipboard(self):
        if self.history:
            mime = QApplication.clipboard().mimeData()
            if mime and mime.hasText() and not any(mime.hasFormat(key) for key in
                    ['x-kde-passwordManagerHint', 'application/x-kde-passwordManagerHint', 'application/x-keepassxc']):
                text = mime.text()
                if 0 < len(text) <= 16000:
                    self.send('clip:' + text)

    def reminders(self):
        self.activate('show')
        self.send('reminders')

    def tick(self):
        if not self.ready:
            return
        now = time.time() * 1000
        due = [key for key, at in self.alarms.items() if at <= now]
        if due:
            for key in due:
                del self.alarms[key]
            self.save_alarms()
            text = f'Время напоминания. Записей: {len(due)}'
            if self.tray.isVisible() and QSystemTrayIcon.supportsMessages():
                self.tray.showMessage(TITLE, text)
            elif shutil.which('notify-send') and not self.testing:
                self.bridge.run(lambda: subprocess.run(['notify-send', TITLE, text], timeout=10), lambda _: None)
            self.send('due')
        if not self.testing and self.settings.get('auto', True) and time.time() >= self.settings.get('next', 0):
            self.update_action('check')

    def save_alarms(self):
        try:
            atomic_write(self.home / 'alarms.json', json.dumps(self.alarms))
        except OSError:
            self.send('alarm-error')

    def report(self):
        self.send('update:' + json.dumps(dict(current=VERSION, version=self.available, notes=self.notes,
                  auto=self.settings.get('auto', True), message=self.status, busy=self.busy)))

    def update_action(self, action):
        if self.busy:
            return
        if action == 'install' and self.available:
            QDesktopServices.openUrl(QUrl(services.RELEASES + '/tag/v' + self.available))
        elif action in ('on', 'off'):
            self.settings['auto'] = action == 'on'
            atomic_write(self.home / 'settings.json', json.dumps(self.settings))
        elif action == 'check':
            def finish(result):
                self.busy = False
                if result:
                    self.available, self.notes = result
                    self.status = '' if self.available else 'Установлена последняя версия.'
                else:
                    self.status = 'Не удалось проверить обновления на GitHub.'
                self.report()
            self.settings['next'] = time.time() + 43200
            try:
                atomic_write(self.home / 'settings.json', json.dumps(self.settings))
            except OSError:
                pass
            self.busy = True
            self.status = 'Проверяем GitHub…'
            self.bridge.run(lambda: services.latest(VERSION), finish)
        self.report()

    def command(self, message):
        if message == 'ready':
            self.ready = True
            self.send('startup:' + ('on' if self.startup.exists() else 'off'))
            self.report()
            self.activate(self.action)
            self.tick()
        elif message.startswith('hotkeys:') and not self.testing:
            if not self.shortcuts.set_enabled(message == 'hotkeys:on'):
                self.send('info:Проверьте доступность сочетаний и наличие python3-xlib.')
        elif message.startswith('sync:'):
            _, seq, action = message.split(':', 2)
            try:
                if action == 'status' and not self.testing:
                    self.phone.resume()
                answer = self.phone.command(action)
            except Exception:
                answer = {'error': 'Не удалось подключиться. Проверьте доступность TCP-порта 41736.'}
            self.send(f'reply:{seq}:' + json.dumps(answer))
        elif message.startswith('update:'):
            self.update_action(message[7:])
        elif message == 'desk:startup':
            launcher = str(ROOT / 'razberi') if (ROOT / 'razberi').is_file() else '/usr/bin/razberi'
            desktop.autostart(self.startup, launcher)
            self.send('startup:' + ('on' if self.startup.exists() else 'off'))
        elif message == 'desk:mini':
            self.activate('quick')
        elif message == 'desk:expand':
            self.expand()
        elif message == 'desk:dismiss':
            self.dismiss()
        elif message == 'desk:screen':
            self.capture()
        elif message.startswith('desk:clipboard:'):
            self.history = message.endswith(':on')
        elif message.startswith('desk:alarms:'):
            now = time.time() * 1000
            self.alarms = {a['id']: a['at'] for a in json.loads(message[12:])
                           if a['at'] > now or self.alarms.get(a['id']) == a['at']}
            self.save_alarms()
        elif message.startswith('desk:net:'):
            job = json.loads(message[9:])
            def reply(result):
                self.send('net:' + json.dumps(result or dict(id=job['id'], error='Проверьте HTTPS-адрес, сеть и размер файла.')))
            self.bridge.run(lambda: services.fetch(job), reply)


def create_profile(app, home):
    profile = QWebEngineProfile('razberi', app)
    profile.setPersistentStoragePath(str(home / 'profile'))
    profile.setHttpCacheType(QWebEngineProfile.HttpCacheType.MemoryHttpCache)
    return profile


def main():
    os.umask(0o077)
    register_scheme()
    app = QApplication(['razberi'])
    app.setApplicationName('razberi')
    app.setDesktopFileName('razberi')
    app.setWindowIcon(QIcon(str(WEB / 'pocket.svg')))
    app.setQuitOnLastWindowClosed(False)
    home = Path(QStandardPaths.writableLocation(QStandardPaths.StandardLocation.AppDataLocation))
    home.mkdir(mode=0o700, parents=True, exist_ok=True)
    action = next((name for name in ('quick', 'capture', 'tray') if '--' + name in sys.argv), 'show')
    endpoint = str(home / 'control')
    lock = QLockFile(str(home / 'instance.lock'))
    lock.setStaleLockTime(0)
    if not lock.tryLock(0):
        socket = QLocalSocket()
        socket.connectToServer(endpoint)
        if not socket.waitForConnected(2000):
            return 1
        socket.write((action + '\n').encode())
        socket.waitForBytesWritten(1000)
        return 0
    server = QLocalServer()
    server.setSocketOptions(QLocalServer.SocketOption.UserAccessOption)
    QLocalServer.removeServer(endpoint)
    if not server.listen(endpoint):
        raise RuntimeError(server.errorString())
    profile = create_profile(app, home)
    window = Window(home, profile, action)

    def connect():
        socket = server.nextPendingConnection()
        def command():
            if socket.canReadLine():
                name = bytes(socket.readLine(32)).strip().decode('ascii', 'ignore')
                if name in ('quick', 'show', 'capture'):
                    window.activate(name)
                socket.disconnectFromServer()
        socket.readyRead.connect(command)
        socket.disconnected.connect(socket.deleteLater)
        command()
    server.newConnection.connect(connect)
    return app.exec()


if __name__ == '__main__':
    sys.exit(main())
