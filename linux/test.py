"""Exercise the packaged client in an isolated profile, including the Android wire protocol."""
import ipaddress
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def run(root, home, phase):
    sys.path.insert(0, str(root))
    import main
    import lan
    from PyQt6.QtCore import QTimer
    from PyQt6.QtWidgets import QApplication

    main.register_scheme()
    app = QApplication(['razberi-test'])
    profile = main.create_profile(app, home)
    window = main.Window(home, profile, testing=True)
    window.phone = lan.PhoneServer(home, window.bridge.request,
                                   lambda: [ipaddress.ip_interface('127.0.0.1/8')])
    window.phone.resume()
    failures = []

    def fail(reason):
        failures.append(reason)
        print('FAIL:', reason, flush=True)
        app.quit()

    def launch():
        window.page.runJavaScript('window.online=' + ('true;' if os.getenv('RAZBERI_ONLINE') else 'false;') +
                                  Path(__file__).with_name('test.js').read_text(encoding='utf-8')
                                  .replace('PHASE', phase))

    def java(code):
        args = [os.getenv('JAVA', 'java'), '-cp', os.environ['CLASSES'], 'app.razberi.pocket.SyncCheck']
        result = subprocess.run(args + code.split(), cwd=home, capture_output=True, timeout=40)
        return (result.stdout + result.stderr).decode('utf-8', 'replace').strip()

    command = window.command
    def dispatch(text):
        if text == 'ready':
            command(text)
            QTimer.singleShot(100, launch)
        elif text.startswith('java:'):
            window.bridge.run(lambda: java(text[5:]), lambda result:
                              window.send('java:OK') if result == 'OK' else fail(result))
        elif text == 'pass':
            print(phase, 'OK', flush=True)
            app.quit()
        elif text.startswith('fail:'):
            fail(text)
        else:
            command(text)
    window.command = dispatch

    def timed_out():
        window.page.runJavaScript(
            "JSON.stringify([location.href,typeof desktopHost,!!window.razberiLinux,typeof qt,"
            "window.isSecureContext,typeof crypto.randomUUID,document.body?.innerText.slice(-200)])", fail)
        QTimer.singleShot(1000, lambda: fail('Qt timeout'))
    QTimer.singleShot(95000, timed_out)
    app.exec()
    return int(bool(failures))


if __name__ == '__main__':
    if len(sys.argv) > 2:
        sys.exit(run(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]))
    with tempfile.TemporaryDirectory() as temp:
        for phase in ('first', 'restart'):
            subprocess.run([sys.executable, '-B', __file__, str(Path(sys.argv[1]).resolve()), temp, phase],
                           check=True, timeout=110)
