"""Offer the images copied in Windows to WSLg apps as PNG.

WSLg only passes images along as image/bmp, which Chromium apps can't paste.
"""

import base64
import os
import selectors
import signal
import subprocess
import sys

from pywayland.client import Display
from pywayland.protocol.wayland import WlCompositor, WlDataDeviceManager, WlSeat
from pywayland.protocol.xdg_shell import XdgWmBase

MIME = "image/png"


class Clipboard:
    def __init__(self):
        self.display = Display()
        self.display.connect()
        self.globals = {}
        self.sources = {}

        wanted = {
            i.name: i for i in (WlCompositor, WlDataDeviceManager, WlSeat, XdgWmBase)
        }

        def on_global(registry, name, interface, version):
            if interface in wanted and interface not in self.globals:
                cls = wanted[interface]
                self.globals[interface] = registry.bind(
                    name, cls, min(version, cls.version, 3)
                )

        registry = self.display.get_registry()
        registry.dispatcher["global"] = on_global
        self.display.roundtrip()

        missing = wanted.keys() - self.globals.keys()
        if missing:
            sys.exit(f"compositor lacks {', '.join(sorted(missing))}")

        wm_base = self.globals["xdg_wm_base"]
        wm_base.dispatcher["ping"] = lambda base, serial: base.pong(serial)
        self.device = self.globals["wl_data_device_manager"].get_data_device(
            self.globals["wl_seat"]
        )

    def new_serial(self):
        """Get a serial newer than the current selection's.

        Weston ignores a selection whose serial isn't newer. Serials normally come
        from input events, which need a focused window, but configuring a surface
        also makes one and the surface is never shown without a buffer.
        """
        serials = []
        surface = self.globals["wl_compositor"].create_surface()
        xdg_surface = self.globals["xdg_wm_base"].get_xdg_surface(surface)
        xdg_surface.dispatcher["configure"] = lambda _, serial: serials.append(serial)
        toplevel = xdg_surface.get_toplevel()
        surface.commit()

        for _ in range(10):
            self.display.roundtrip()
            if serials:
                break

        toplevel.destroy()
        xdg_surface.destroy()
        surface.destroy()

        if not serials:
            sys.exit("compositor sent no configure event")
        return serials[-1]

    def offer(self, png):
        def on_send(_source, _mime, fd):
            # A forked writer keeps a slow or stuck reader from blocking the loop.
            if os.fork() == 0:
                signal.signal(signal.SIGPIPE, signal.SIG_DFL)
                os.set_blocking(fd, True)
                with os.fdopen(fd, "wb") as out:
                    out.write(png)
                os._exit(0)
            os.close(fd)

        def on_cancelled(source):
            self.sources.pop(id(source), None)
            source.destroy()

        source = self.globals["wl_data_device_manager"].create_data_source()
        source.dispatcher["send"] = on_send
        source.dispatcher["cancelled"] = on_cancelled
        source.offer(MIME)
        self.sources[id(source)] = source
        self.device.set_selection(source, self.new_serial())
        self.display.roundtrip()


def main():
    powershell, script = sys.argv[1:]
    signal.signal(signal.SIGCHLD, signal.SIG_IGN)

    with open(script, encoding="utf-8") as f:
        command = base64.b64encode(f.read().encode("utf-16-le")).decode()

    clipboard = Clipboard()
    watcher = subprocess.Popen(
        [powershell, "-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", command],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        cwd="/mnt/c",
    )
    pipe = watcher.stdout.fileno()
    pending = b""

    selector = selectors.DefaultSelector()
    selector.register(pipe, selectors.EVENT_READ)
    selector.register(clipboard.display.get_fd(), selectors.EVENT_READ)

    while True:
        clipboard.display.flush()
        for key, _ in selector.select():
            if key.fd != pipe:
                if clipboard.display.dispatch(block=True) < 0:
                    sys.exit("lost the connection to the compositor")
                continue

            chunk = os.read(pipe, 1 << 20)
            if not chunk:
                sys.exit("the Windows clipboard watcher stopped")
            *lines, pending = (pending + chunk).split(b"\n")
            images = [line for line in map(bytes.strip, lines) if line]
            if images:
                png = base64.b64decode(images[-1])
                clipboard.offer(png)
                print(f"offered a {len(png)} byte image", flush=True)


main()
