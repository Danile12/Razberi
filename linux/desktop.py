"""Optional desktop integrations. Wayland shortcuts use the launcher actions."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from PyQt6.QtCore import QSocketNotifier


class Shortcuts:
    def __init__(self, callback):
        self.callback = callback
        self.display = self.notifier = None

    def set_enabled(self, enabled):
        if self.notifier:
            self.notifier.setEnabled(False)
            self.notifier.deleteLater()
            self.notifier = None
        if self.display:
            self.display.close()
            self.display = None
        if not enabled or os.getenv('WAYLAND_DISPLAY') or not os.getenv('DISPLAY'):
            return True
        try:
            from Xlib import X, XK, display
            self.display = display.Display()
            root = self.display.screen().root
            self.keys = {self.display.keysym_to_keycode(XK.string_to_keysym(k)): action
                         for k, action in [('space', 'quick'), ('s', 'capture')]}
            conflicts = []
            def error(err, request):
                conflicts.append(err)
                return True
            for key in self.keys:
                if not key:
                    continue
                for lock in (0, X.LockMask, X.Mod2Mask, X.LockMask | X.Mod2Mask):
                    root.grab_key(key, X.ControlMask | X.Mod1Mask | lock, False,
                                  X.GrabModeAsync, X.GrabModeAsync, onerror=error)
            self.display.sync()
            self.notifier = QSocketNotifier(self.display.fileno(), QSocketNotifier.Type.Read)
            self.notifier.activated.connect(self.events)
            return not conflicts
        except Exception:
            self.set_enabled(False)
            return False

    def events(self, *args):
        from Xlib import X
        while self.display and self.display.pending_events():
            event = self.display.next_event()
            if event.type == X.KeyPress and event.detail in self.keys:
                self.callback(self.keys[event.detail])


def capture():
    """Use a desktop-owned interactive selector; never fall back to a full screenshot."""
    with tempfile.TemporaryDirectory() as temp:
        dest = Path(temp) / 'region.png'
        if os.getenv('WAYLAND_DISPLAY') and shutil.which('slurp') and shutil.which('grim'):
            area = subprocess.run(['slurp'], capture_output=True, timeout=120)
            if area.returncode or not area.stdout.strip():
                return None
            cmd = ['grim', '-g', area.stdout.decode().strip(), str(dest)]
        elif shutil.which('spectacle') and ('KDE' in os.getenv('XDG_CURRENT_DESKTOP', '') or
                                           not shutil.which('gnome-screenshot')):
            cmd = ['spectacle', '-b', '-r', '-n', '-o', str(dest)]
        elif shutil.which('gnome-screenshot'):
            cmd = ['gnome-screenshot', '-a', '-f', str(dest)]
        elif shutil.which('flameshot'):
            cmd = ['flameshot', 'gui', '--raw']
        else:
            raise FileNotFoundError('Screenshot tool unavailable')
        result = subprocess.run(cmd, capture_output=True, timeout=120)
        if result.returncode:
            return None
        data = result.stdout if cmd[0] == 'flameshot' else dest.read_bytes() if dest.exists() else b''
        return data if data.startswith(b'\x89PNG\r\n\x1a\n') else None


def autostart(path, launcher):
    if path.exists():
        path.unlink()
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    if any(c in launcher for c in '\r\n"\\$`%'):
        raise ValueError('Unexpected launcher path')
    path.write_text('[Desktop Entry]\nType=Application\nName=Разбери потом\n'
                    f'Exec="{launcher}" --tray\nIcon=razberi\nTerminal=false\n', encoding='utf-8')
